import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdaptiveBudget } from "../src/adaptive-budget.js";

describe("AdaptiveBudget", () => {
  const OriginalPerformanceObserver = globalThis.PerformanceObserver;

  afterEach(() => {
    globalThis.PerformanceObserver = OriginalPerformanceObserver;
    vi.restoreAllMocks();
  });

  it("initializes with targetBudgetMs and stable snapshots", () => {
    const budget = createAdaptiveBudget({
      targetBudgetMs: 12,
      minBudgetMs: 4,
      maxBudgetMs: 24,
      observeLoAF: false,
    });

    const snap1 = budget.getSnapshot();
    const snap2 = budget.getSnapshot();
    expect(snap1).toBe(snap2);
    expect(snap1.currentBudgetMs).toBe(12);
    expect(snap1.loafCount).toBe(0);
    expect(snap1.isObservingLoAF).toBe(false);

    budget.destroy();
  });

  it("tightens budget when LoAF entries fire and recovers on healthy slices", () => {
    let observerCallback: PerformanceObserverCallback | null = null;
    const disconnectSpy = vi.fn();

    class MockPerformanceObserver {
      static supportedEntryTypes = ["long-animation-frame"];
      constructor(cb: PerformanceObserverCallback) {
        observerCallback = cb;
      }
      observe = vi.fn();
      disconnect = disconnectSpy;
      takeRecords = vi.fn(() => []);
    }

    globalThis.PerformanceObserver = MockPerformanceObserver;

    const budget = createAdaptiveBudget({
      targetBudgetMs: 12,
      minBudgetMs: 4,
      loafThresholdMs: 50,
      recoveryRate: 0.5,
      observeLoAF: true,
    });

    const listener = vi.fn();
    const unsubscribe = budget.subscribe(listener);

    expect(budget.getSnapshot().isObservingLoAF).toBe(true);
    expect(observerCallback).not.toBeNull();

    // Simulate a severe 120ms Long Animation Frame
    observerCallback!(
      {
        getEntries: () => [{ duration: 120 } as PerformanceEntry],
      } as PerformanceObserverEntryList,
      {} as PerformanceObserver
    );

    const afterLoaf = budget.getSnapshot();
    expect(afterLoaf.loafCount).toBe(1);
    expect(afterLoaf.lastLongFrameMs).toBe(120);
    expect(afterLoaf.currentBudgetMs).toBeLessThan(12);
    expect(afterLoaf.currentBudgetMs).toBeGreaterThanOrEqual(4);
    expect(listener).toHaveBeenCalledTimes(1);

    // Feed healthy slices and verify recovery toward targetBudgetMs
    const tightenedBudget = afterLoaf.currentBudgetMs;
    budget.reportSliceDuration(4);
    expect(budget.getBudgetMs()).toBeGreaterThan(tightenedBudget);

    for (let i = 0; i < 15; i++) {
      budget.reportSliceDuration(5);
    }
    expect(budget.getBudgetMs()).toBe(12);

    unsubscribe();
    budget.destroy();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("tightens budget on slice overruns even without LoAF support", () => {
    const budget = createAdaptiveBudget({
      targetBudgetMs: 10,
      minBudgetMs: 4,
      observeLoAF: false,
    });

    budget.reportSliceDuration(25);
    expect(budget.getBudgetMs()).toBe(8);

    // Repeated overruns clamp at minBudgetMs
    for (let i = 0; i < 10; i++) {
      budget.reportSliceDuration(50);
    }
    expect(budget.getBudgetMs()).toBe(4);

    budget.destroy();
  });
});
