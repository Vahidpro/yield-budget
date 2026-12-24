import type {
  AdaptiveBudgetLike,
  AdaptiveBudgetOptions,
  AdaptiveBudgetSnapshot,
} from "./types.js";
import { detectYieldStrategy } from "./yield.js";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Dynamically adapts the main-thread slice budget using real-time
 * Long Animation Frames (LoAF) observations and slice execution feedback.
 */
export class AdaptiveBudget implements AdaptiveBudgetLike {
  private readonly targetBudgetMs: number;
  private readonly minBudgetMs: number;
  private readonly maxBudgetMs: number;
  private readonly loafThresholdMs: number;
  private readonly recoveryRate: number;

  private currentBudgetMs: number;
  private loafCount = 0;
  private lastLongFrameMs: number | null = null;
  private lastSliceMs: number | null = null;
  private isObservingLoAF = false;
  private observer: PerformanceObserver | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: AdaptiveBudgetSnapshot;
  private destroyed = false;

  constructor(options?: AdaptiveBudgetOptions) {
    this.minBudgetMs = Math.max(1, options?.minBudgetMs ?? 4);
    this.maxBudgetMs = Math.max(this.minBudgetMs, options?.maxBudgetMs ?? 24);
    this.targetBudgetMs = clamp(options?.targetBudgetMs ?? 12, this.minBudgetMs, this.maxBudgetMs);
    this.loafThresholdMs = Math.max(16, options?.loafThresholdMs ?? 50);
    this.recoveryRate = clamp(options?.recoveryRate ?? 0.15, 0.01, 1);
    this.currentBudgetMs = this.targetBudgetMs;

    if (options?.observeLoAF !== false) {
      this.attachLoAFObserver();
    }

    this.snapshot = this.buildSnapshot();
  }

  private attachLoAFObserver(): void {
    if (typeof PerformanceObserver !== "function") return;
    const supported = (PerformanceObserver as { supportedEntryTypes?: readonly string[] })
      .supportedEntryTypes;
    if (!supported || !supported.includes("long-animation-frame")) {
      return;
    }

    try {
      const observer = new PerformanceObserver((list) => {
        if (this.destroyed) return;
        let mutated = false;
        for (const entry of list.getEntries()) {
          if (entry.duration >= this.loafThresholdMs) {
            this.handleLongFrame(entry.duration);
            mutated = true;
          }
        }
        if (mutated) {
          this.commitSnapshot();
        }
      });

      observer.observe({ type: "long-animation-frame", buffered: false });
      this.observer = observer;
      this.isObservingLoAF = true;
    } catch {
      this.observer = null;
      this.isObservingLoAF = false;
    }
  }

  private handleLongFrame(durationMs: number): void {
    this.loafCount += 1;
    this.lastLongFrameMs = roundMs(durationMs);

    // Proportionally tighten slice budget based on how far the frame exceeded the LoAF threshold.
    const overload = Math.min(1, (durationMs - this.loafThresholdMs) / this.loafThresholdMs);
    const reductionFactor = 1 - (0.25 + overload * 0.25); // 25%..50% reduction
    this.currentBudgetMs = roundMs(
      clamp(this.currentBudgetMs * reductionFactor, this.minBudgetMs, this.maxBudgetMs)
    );
  }

  private buildSnapshot(): AdaptiveBudgetSnapshot {
    return Object.freeze({
      currentBudgetMs: this.currentBudgetMs,
      targetBudgetMs: this.targetBudgetMs,
      minBudgetMs: this.minBudgetMs,
      maxBudgetMs: this.maxBudgetMs,
      loafCount: this.loafCount,
      lastLongFrameMs: this.lastLongFrameMs,
      lastSliceMs: this.lastSliceMs,
      yieldStrategy: detectYieldStrategy(),
      isObservingLoAF: this.isObservingLoAF,
    });
  }

  private commitSnapshot(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  getBudgetMs(): number {
    return this.currentBudgetMs;
  }

  /**
   * Feeds actual measured slice execution time back into the controller.
   * Overrunning slices tighten the budget even in browsers without LoAF support;
   * healthy slices smoothly recover toward `targetBudgetMs`.
   */
  reportSliceDuration(durationMs: number): void {
    if (this.destroyed || !Number.isFinite(durationMs) || durationMs < 0) return;

    const rounded = roundMs(durationMs);
    const prevBudget = this.currentBudgetMs;
    const prevSlice = this.lastSliceMs;
    this.lastSliceMs = rounded;

    if (durationMs > this.currentBudgetMs * 1.6) {
      // Slice significantly overran its budget (e.g. heavy work or background contention)
      this.currentBudgetMs = roundMs(
        clamp(this.currentBudgetMs * 0.8, this.minBudgetMs, this.maxBudgetMs)
      );
    } else if (this.currentBudgetMs < this.targetBudgetMs) {
      const next =
        this.currentBudgetMs + (this.targetBudgetMs - this.currentBudgetMs) * this.recoveryRate;
      this.currentBudgetMs =
        this.targetBudgetMs - next < 0.1 ? this.targetBudgetMs : roundMs(next);
    }

    if (prevBudget !== this.currentBudgetMs || prevSlice !== this.lastSliceMs) {
      this.commitSnapshot();
    }
  }

  /**
   * Returns a referentially stable snapshot suitable for React's useSyncExternalStore.
   */
  getSnapshot(): AdaptiveBudgetSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch {
        // ignore
      }
      this.observer = null;
    }
    this.isObservingLoAF = false;
    this.listeners.clear();
  }
}

export function createAdaptiveBudget(options?: AdaptiveBudgetOptions): AdaptiveBudget {
  return new AdaptiveBudget(options);
}

let defaultBudgetInstance: AdaptiveBudget | null = null;

/**
 * Returns the lazily created shared default AdaptiveBudget instance.
 */
export function getDefaultBudget(): AdaptiveBudget {
  if (!defaultBudgetInstance) {
    defaultBudgetInstance = new AdaptiveBudget();
  }
  return defaultBudgetInstance;
}

export function resetDefaultBudgetForTests(): void {
  if (defaultBudgetInstance) {
    defaultBudgetInstance.destroy();
    defaultBudgetInstance = null;
  }
}
