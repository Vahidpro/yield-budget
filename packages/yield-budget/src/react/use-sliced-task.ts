import { useCallback, useEffect, useRef, useState } from "react";
import {
  getDefaultBudget,
  isSupersededError,
  isYieldAbortError,
  SupersededError,
  YieldAbortError,
} from "../index.js";
import type { AdaptiveBudgetLike, SliceProgress } from "../index.js";

export type SlicedTaskStatus = "idle" | "running" | "success" | "error" | "aborted";

export interface SlicedTaskRunContext {
  readonly signal: AbortSignal;
  readonly budget: AdaptiveBudgetLike;
  readonly onProgress: (progress: SliceProgress) => void;
}

export interface UseSlicedTaskOptions {
  /** Custom AdaptiveBudget instance. Uses the shared default budget if omitted. */
  budget?: AdaptiveBudgetLike | undefined;
}

export interface UseSlicedTaskResult<TArgs extends unknown[], TResult> {
  readonly run: (...args: TArgs) => Promise<TResult | undefined>;
  readonly cancel: () => void;
  readonly reset: () => void;
  readonly data: TResult | undefined;
  readonly error: unknown;
  readonly progress: SliceProgress | null;
  readonly status: SlicedTaskStatus;
  readonly isRunning: boolean;
  readonly supersededCount: number;
}

/**
 * React hook for executing cooperative, sliced async work with automatic
 * superseding on re-invocation, live progress tracking, and unmount cleanup.
 */
export function useSlicedTask<TArgs extends unknown[], TResult>(
  taskFn: (ctx: SlicedTaskRunContext, ...args: TArgs) => Promise<TResult>,
  options?: UseSlicedTaskOptions
): UseSlicedTaskResult<TArgs, TResult> {
  const budget = options?.budget ?? getDefaultBudget();
  const taskFnRef = useRef(taskFn);
  taskFnRef.current = taskFn;

  const controllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);

  const [data, setData] = useState<TResult | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [progress, setProgress] = useState<SliceProgress | null>(null);
  const [status, setStatus] = useState<SlicedTaskStatus>("idle");
  const [supersededCount, setSupersededCount] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort(new YieldAbortError("Component unmounted."));
      controllerRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort(new YieldAbortError("Task cancelled by caller."));
      controllerRef.current = null;
    }
    if (mountedRef.current) {
      setStatus((prev) => (prev === "running" ? "aborted" : prev));
    }
  }, []);

  const reset = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort(new YieldAbortError("Task reset by caller."));
      controllerRef.current = null;
    }
    if (mountedRef.current) {
      setData(undefined);
      setError(null);
      setProgress(null);
      setStatus("idle");
      setSupersededCount(0);
    }
  }, []);

  const run = useCallback(
    async (...args: TArgs): Promise<TResult | undefined> => {
      if (controllerRef.current) {
        controllerRef.current.abort(new SupersededError("useSlicedTask"));
        if (mountedRef.current) {
          setSupersededCount((c) => c + 1);
        }
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      const currentRunId = ++runIdRef.current;

      if (mountedRef.current) {
        setStatus("running");
        setError(null);
      }

      const onProgress = (nextProgress: SliceProgress) => {
        if (mountedRef.current && runIdRef.current === currentRunId) {
          setProgress(nextProgress);
        }
      };

      try {
        const result = await taskFnRef.current(
          {
            signal: controller.signal,
            budget,
            onProgress,
          },
          ...args
        );

        if (
          mountedRef.current &&
          runIdRef.current === currentRunId &&
          !controller.signal.aborted
        ) {
          setData(result);
          setStatus("success");
          controllerRef.current = null;
        }

        return result;
      } catch (err) {
        if (!mountedRef.current || runIdRef.current !== currentRunId) {
          return undefined;
        }
        if (isSupersededError(err) || isSupersededError(controller.signal.reason)) {
          return undefined;
        }
        if (isYieldAbortError(err) || controller.signal.aborted) {
          setStatus("aborted");
          return undefined;
        }
        setError(err);
        setStatus("error");
        controllerRef.current = null;
        return undefined;
      }
    },
    [budget]
  );

  return {
    run,
    cancel,
    reset,
    data,
    error,
    progress,
    status,
    isRunning: status === "running",
    supersededCount,
  };
}
