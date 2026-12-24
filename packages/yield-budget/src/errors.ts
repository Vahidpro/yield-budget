/**
 * Thrown when a sliced operation or scheduled task is aborted via AbortSignal.
 */
export class YieldAbortError extends Error {
  override readonly name: string = "YieldAbortError";
  readonly reason: unknown;

  constructor(message = "The operation was aborted.", reason?: unknown) {
    super(message);
    this.reason = reason;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Thrown when a keyed task in a TaskScheduler is replaced by a newer invocation.
 */
export class SupersededError extends YieldAbortError {
  override readonly name = "SupersededError";
  readonly key: string;

  constructor(key: string) {
    super(`Task "${key}" was superseded by a newer invocation.`);
    this.key = key;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isYieldAbortError(error: unknown): error is YieldAbortError {
  return error instanceof YieldAbortError;
}

export function isSupersededError(error: unknown): error is SupersededError {
  return error instanceof SupersededError;
}

export function toAbortError(reason: unknown, fallback = "The operation was aborted."): YieldAbortError {
  if (reason instanceof YieldAbortError) {
    return reason;
  }
  return new YieldAbortError(typeof reason === "string" ? reason : fallback, reason);
}

export function throwIfAborted(signal?: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw toAbortError(signal.reason);
  }
}
