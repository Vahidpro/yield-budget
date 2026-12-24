export type YieldStrategy = "scheduler-yield" | "message-channel" | "timeout";

export type TaskPriority = "user-blocking" | "user-visible" | "background";

export interface InputPendingOptions {
  /** Include continuous input events like mousemove or touchmove. Defaults to false. */
  includeContinuous?: boolean | undefined;
}

export interface YieldControlOptions {
  /** Optional AbortSignal to cancel the yield immediately if aborted. */
  signal?: AbortSignal | undefined;
}

export interface ShouldYieldOptions extends InputPendingOptions {
  /** Whether to consult navigator.scheduling.isInputPending(). Defaults to true. */
  checkInputPending?: boolean | undefined;
}

export interface AdaptiveBudgetOptions {
  /** Ideal slice duration in milliseconds under smooth conditions. Defaults to 12. */
  targetBudgetMs?: number | undefined;
  /** Minimum slice duration when main thread is under heavy LoAF pressure. Defaults to 4. */
  minBudgetMs?: number | undefined;
  /** Maximum slice duration allowed. Defaults to 24. */
  maxBudgetMs?: number | undefined;
  /** LoAF entry duration threshold (ms) that triggers budget tightening. Defaults to 50. */
  loafThresholdMs?: number | undefined;
  /** Subscribe to Long Animation Frames via PerformanceObserver when supported. Defaults to true. */
  observeLoAF?: boolean | undefined;
  /** Recovery factor (0..1) applied after clean slices to approach targetBudgetMs. Defaults to 0.15. */
  recoveryRate?: number | undefined;
}

export interface AdaptiveBudgetSnapshot {
  readonly currentBudgetMs: number;
  readonly targetBudgetMs: number;
  readonly minBudgetMs: number;
  readonly maxBudgetMs: number;
  readonly loafCount: number;
  readonly lastLongFrameMs: number | null;
  readonly lastSliceMs: number | null;
  readonly yieldStrategy: YieldStrategy;
  readonly isObservingLoAF: boolean;
}

export interface AdaptiveBudgetLike {
  getBudgetMs(): number;
  reportSliceDuration(durationMs: number): void;
  getSnapshot(): AdaptiveBudgetSnapshot;
  subscribe(listener: () => void): () => void;
  destroy(): void;
}

export interface SliceProgress {
  readonly completed: number;
  readonly total: number;
  readonly ratio: number;
  readonly yields: number;
  readonly elapsedMs: number;
  readonly currentBudgetMs: number;
}

export interface SliceOptions extends ShouldYieldOptions {
  /** Custom AdaptiveBudget instance. Uses the shared default budget if omitted. */
  budget?: AdaptiveBudgetLike | undefined;
  /** Fixed override budget in milliseconds (disables reading dynamic budget for this call). */
  budgetMs?: number | undefined;
  /** AbortSignal to cancel execution between slices. */
  signal?: AbortSignal | undefined;
  /** Initial number of iterations processed before checking the clock. Defaults to 16. */
  initialStride?: number | undefined;
  /** Invoked before yielding and on completion with progress metrics. */
  onProgress?: ((progress: SliceProgress) => void) | undefined;
}

export interface TaskContext {
  readonly signal: AbortSignal;
  readonly budget: AdaptiveBudgetLike;
  /** Returns true if the current slice has exceeded its frame budget or user input is pending. */
  shouldYield(sliceStartMs: number, options?: ShouldYieldOptions): boolean;
  /** Yields control to the main thread if the slice exceeded its budget or input is pending. Returns new sliceStartMs. */
  yieldIfNeeded(sliceStartMs: number, options?: ShouldYieldOptions): Promise<number>;
}

export interface SchedulerOptions {
  /** Maximum concurrent tasks. Defaults to 1 (recommended for main-thread work). */
  concurrency?: number | undefined;
  /** Custom AdaptiveBudget instance shared with scheduled tasks. */
  budget?: AdaptiveBudgetLike | undefined;
}

export interface ScheduleTaskOptions {
  /** Priority lane for scheduling. Defaults to "user-visible". */
  priority?: TaskPriority | undefined;
  /** Optional key: scheduling a new task with the same key aborts any queued or active task with that key. */
  key?: string | undefined;
  /** External AbortSignal linked to this task. */
  signal?: AbortSignal | undefined;
}

export interface SchedulerStats {
  readonly active: number;
  readonly queued: number;
  readonly completed: number;
  readonly aborted: number;
  readonly superseded: number;
}

/** Internal ambient shape for browser scheduling primitives. */
export interface SchedulerGlobal {
  yield?: () => Promise<void>;
}

export interface NavigatorSchedulingGlobal {
  isInputPending?: (options?: { includeContinuous?: boolean }) => boolean;
}
