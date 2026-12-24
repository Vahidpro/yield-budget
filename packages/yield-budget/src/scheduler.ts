import { getDefaultBudget } from "./adaptive-budget.js";
import {
  isSupersededError,
  isYieldAbortError,
  SupersededError,
  toAbortError,
  YieldAbortError,
} from "./errors.js";
import type {
  AdaptiveBudgetLike,
  SchedulerOptions,
  SchedulerStats,
  ScheduleTaskOptions,
  ShouldYieldOptions,
  TaskContext,
  TaskPriority,
} from "./types.js";
import { now, shouldYield, yieldControl } from "./yield.js";

const PRIORITY_ORDER: readonly TaskPriority[] = [
  "user-blocking",
  "user-visible",
  "background",
];

interface InternalTask {
  readonly id: number;
  readonly priority: TaskPriority;
  readonly key: string | undefined;
  readonly controller: AbortController;
  readonly cleanupExternalSignal: () => void;
  readonly fn: (ctx: TaskContext) => unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason?: unknown) => void;
  state: "queued" | "running" | "settled";
}

export interface TaskScheduler {
  schedule<T>(
    fn: (ctx: TaskContext) => T | Promise<T>,
    options?: ScheduleTaskOptions
  ): Promise<T>;
  cancel(key: string): boolean;
  clear(): void;
  getStats(): SchedulerStats;
  destroy(): void;
}

/**
 * Creates a priority-aware main-thread task scheduler with concurrency control
 * and automatic key-based superseding (aborts stale work for the same key).
 */
export function createTaskScheduler(options?: SchedulerOptions): TaskScheduler {
  const concurrency = Math.max(1, Math.floor(options?.concurrency ?? 1));
  const budget: AdaptiveBudgetLike = options?.budget ?? getDefaultBudget();

  const queues: Record<TaskPriority, InternalTask[]> = {
    "user-blocking": [],
    "user-visible": [],
    background: [],
  };

  const keyedTasks = new Map<string, InternalTask>();
  let nextTaskId = 1;
  let activeCount = 0;
  let completedCount = 0;
  let abortedCount = 0;
  let supersededCount = 0;
  let destroyed = false;

  function removeQueuedTask(task: InternalTask): boolean {
    const lane = queues[task.priority];
    const index = lane.indexOf(task);
    if (index === -1) return false;
    lane.splice(index, 1);
    return true;
  }

  function abortTask(task: InternalTask, error: YieldAbortError): void {
    if (task.state === "settled") return;

    if (task.key !== undefined && keyedTasks.get(task.key) === task) {
      keyedTasks.delete(task.key);
    }

    if (task.state === "queued") {
      removeQueuedTask(task);
      task.state = "settled";
      task.cleanupExternalSignal();
      if (isSupersededError(error)) {
        supersededCount += 1;
      } else {
        abortedCount += 1;
      }
      task.controller.abort(error);
      task.reject(error);
      return;
    }

    // Running task: trigger AbortController so cooperative loops unwind cleanly.
    task.controller.abort(error);
  }

  function dequeueNext(): InternalTask | undefined {
    for (const priority of PRIORITY_ORDER) {
      const lane = queues[priority];
      const task = lane.shift();
      if (task) return task;
    }
    return undefined;
  }

  function pump(): void {
    if (destroyed) return;
    while (activeCount < concurrency) {
      const task = dequeueNext();
      if (!task) break;
      runTask(task);
    }
  }

  function runTask(task: InternalTask): void {
    task.state = "running";
    activeCount += 1;

    const ctx: TaskContext = {
      signal: task.controller.signal,
      budget,
      shouldYield: (sliceStartMs: number, opts?: ShouldYieldOptions) =>
        shouldYield(sliceStartMs, budget.getBudgetMs(), opts),
      yieldIfNeeded: async (sliceStartMs: number, opts?: ShouldYieldOptions) => {
        const currentBudget = budget.getBudgetMs();
        if (shouldYield(sliceStartMs, currentBudget, opts)) {
          budget.reportSliceDuration(now() - sliceStartMs);
          await yieldControl({ signal: task.controller.signal });
          return now();
        }
        if (task.controller.signal.aborted) {
          throw toAbortError(task.controller.signal.reason, "The task was aborted.");
        }
        return sliceStartMs;
      },
    };

    Promise.resolve()
      .then(() => {
        if (task.controller.signal.aborted) {
          throw toAbortError(task.controller.signal.reason, "The task was aborted.");
        }
        return task.fn(ctx);
      })
      .then(
        (value) => {
          task.state = "settled";
          if (task.controller.signal.aborted) {
            const err = toAbortError(task.controller.signal.reason, "The task was aborted.");
            if (isSupersededError(err)) {
              supersededCount += 1;
            } else {
              abortedCount += 1;
            }
            task.reject(err);
            return;
          }
          completedCount += 1;
          task.resolve(value);
        },
        (err) => {
          task.state = "settled";
          if (isSupersededError(err)) {
            supersededCount += 1;
          } else if (isYieldAbortError(err) || task.controller.signal.aborted) {
            const reason = task.controller.signal.reason;
            if (isSupersededError(reason)) {
              supersededCount += 1;
              task.reject(reason);
              return;
            }
            abortedCount += 1;
          }
          task.reject(err);
        }
      )
      .finally(() => {
        task.cleanupExternalSignal();
        if (task.key !== undefined && keyedTasks.get(task.key) === task) {
          keyedTasks.delete(task.key);
        }
        activeCount -= 1;
        pump();
      });
  }

  function schedule<T>(
    fn: (ctx: TaskContext) => T | Promise<T>,
    taskOptions?: ScheduleTaskOptions
  ): Promise<T> {
    if (destroyed) {
      return Promise.reject(new YieldAbortError("Scheduler has been destroyed."));
    }

    const priority: TaskPriority = taskOptions?.priority ?? "user-visible";
    const key = taskOptions?.key;
    const externalSignal = taskOptions?.signal;

    if (externalSignal?.aborted) {
      abortedCount += 1;
      return Promise.reject(toAbortError(externalSignal.reason, "The task was aborted."));
    }

    if (key !== undefined) {
      const existing = keyedTasks.get(key);
      if (existing) {
        abortTask(existing, new SupersededError(key));
      }
    }

    const controller = new AbortController();

    return new Promise<T>((resolve, reject) => {
      let cleanupExternalSignal = () => {};

      const task: InternalTask = {
        id: nextTaskId++,
        priority,
        key,
        controller,
        cleanupExternalSignal: () => cleanupExternalSignal(),
        fn,
        resolve: resolve as (value: unknown) => void,
        reject,
        state: "queued",
      };

      if (externalSignal) {
        const onExternalAbort = () => {
          abortTask(task, toAbortError(externalSignal.reason, "The task was aborted."));
        };
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        cleanupExternalSignal = () => {
          externalSignal.removeEventListener("abort", onExternalAbort);
        };
      }

      if (key !== undefined) {
        keyedTasks.set(key, task);
      }

      queues[priority].push(task);
      pump();
    });
  }

  function cancel(key: string): boolean {
    const existing = keyedTasks.get(key);
    if (!existing) return false;
    abortTask(existing, new YieldAbortError(`Task "${key}" was cancelled.`));
    return true;
  }

  function clear(): void {
    for (const priority of PRIORITY_ORDER) {
      const lane = queues[priority];
      while (lane.length > 0) {
        const task = lane.shift();
        if (task) {
          abortTask(task, new YieldAbortError("Scheduler queue was cleared."));
        }
      }
    }
  }

  function getStats(): SchedulerStats {
    const queued =
      queues["user-blocking"].length +
      queues["user-visible"].length +
      queues.background.length;
    return {
      active: activeCount,
      queued,
      completed: completedCount,
      aborted: abortedCount,
      superseded: supersededCount,
    };
  }

  function destroy(): void {
    destroyed = true;
    clear();
    for (const task of keyedTasks.values()) {
      abortTask(task, new YieldAbortError("Scheduler has been destroyed."));
    }
    keyedTasks.clear();
  }

  return {
    schedule,
    cancel,
    clear,
    getStats,
    destroy,
  };
}
