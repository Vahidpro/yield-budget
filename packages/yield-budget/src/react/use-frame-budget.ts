import { useCallback, useSyncExternalStore } from "react";
import { getDefaultBudget } from "../index.js";
import type { AdaptiveBudgetLike, AdaptiveBudgetSnapshot } from "../index.js";

/**
 * React hook subscribing to live AdaptiveBudget telemetry (current adaptive frame budget,
 * Long Animation Frame count, last slice duration, and active yield strategy).
 *
 * SSR-safe via `useSyncExternalStore`.
 */
export function useFrameBudget(budget?: AdaptiveBudgetLike): AdaptiveBudgetSnapshot {
  const activeBudget = budget ?? getDefaultBudget();

  const subscribe = useCallback(
    (onStoreChange: () => void) => activeBudget.subscribe(onStoreChange),
    [activeBudget]
  );

  const getSnapshot = useCallback(() => activeBudget.getSnapshot(), [activeBudget]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
