import { type DependencyList, useCallback, useEffect, useRef, useState } from "react";
import {
  getDefaultBudget,
  isSupersededError,
  isYieldAbortError,
  sliceLoop,
  SupersededError,
  YieldAbortError,
} from "../index.js";
import type { AdaptiveBudgetLike, SliceProgress } from "../index.js";

export interface UseSlicedListOptions<T, U = T> {
  /** Optional predicate to filter items without blocking the main thread. */
  filter?: ((item: T, index: number) => boolean) | undefined;
  /** Optional transform mapped over surviving items. */
  map?: ((item: T, index: number) => U) | undefined;
  /** Optional comparator applied after filtering/mapping completes. */
  sort?: ((a: U, b: U) => number) | undefined;
  /** Custom AdaptiveBudget instance. */
  budget?: AdaptiveBudgetLike | undefined;
  /** Optional fixed budget override in ms. */
  budgetMs?: number | undefined;
  /** Set false to pause automatic execution. Defaults to true. */
  enabled?: boolean | undefined;
  /** Dependency list triggering a fresh sliced pass (e.g. search query, sort direction). */
  deps?: DependencyList | undefined;
}

export interface UseSlicedListResult<U> {
  readonly result: U[];
  readonly isPending: boolean;
  readonly progress: SliceProgress | null;
  readonly error: unknown;
  readonly supersededCount: number;
  readonly cancel: () => void;
}

/**
 * Non-blocking React hook for filtering, mapping, and sorting large collections
 * across frame-budgeted slices. Rapid dependency updates automatically supersede
 * stale in-flight passes to protect INP.
 */
export function useSlicedList<T, U = T>(
  items: readonly T[],
  options?: UseSlicedListOptions<T, U>
): UseSlicedListResult<U> {
  const budget = options?.budget ?? getDefaultBudget();
  const budgetMs = options?.budgetMs;
  const enabled = options?.enabled ?? true;
  const deps = options?.deps ?? [];

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const controllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);

  const [result, setResult] = useState<U[]>([]);
  const [isPending, setIsPending] = useState(false);
  const [progress, setProgress] = useState<SliceProgress | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [supersededCount, setSupersededCount] = useState(0);

  const cancel = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort(new YieldAbortError("Sliced list pass cancelled."));
      controllerRef.current = null;
    }
    setIsPending(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    if (controllerRef.current) {
      controllerRef.current.abort(new SupersededError("useSlicedList"));
      setSupersededCount((c) => c + 1);
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    const currentRunId = ++runIdRef.current;

    setIsPending(true);
    setError(null);

    const { filter, map, sort } = optionsRef.current ?? {};
    const collected: U[] = [];

    sliceLoop(
      items.length,
      (index) => {
        const item = items[index] as T;
        if (filter && !filter(item, index)) {
          return;
        }
        collected.push(map ? map(item, index) : (item as unknown as U));
      },
      {
        budget,
        budgetMs,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (runIdRef.current === currentRunId && !controller.signal.aborted) {
            setProgress(nextProgress);
          }
        },
      }
    )
      .then(() => {
        if (runIdRef.current !== currentRunId || controller.signal.aborted) return;
        if (sort) {
          collected.sort(sort);
        }
        setResult(collected);
        setIsPending(false);
        controllerRef.current = null;
      })
      .catch((err) => {
        if (runIdRef.current !== currentRunId) return;
        if (
          isSupersededError(err) ||
          isSupersededError(controller.signal.reason) ||
          isYieldAbortError(err) ||
          controller.signal.aborted
        ) {
          return;
        }
        setError(err);
        setIsPending(false);
        controllerRef.current = null;
      });

    return () => {
      if (controllerRef.current === controller) {
        controller.abort(new SupersededError("useSlicedList"));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, enabled, budget, budgetMs, ...deps]);

  return {
    result,
    isPending,
    progress,
    error,
    supersededCount,
    cancel,
  };
}
