import { throwIfAborted, toAbortError } from "./errors.js";
import type {
  InputPendingOptions,
  NavigatorSchedulingGlobal,
  SchedulerGlobal,
  ShouldYieldOptions,
  YieldControlOptions,
  YieldStrategy,
} from "./types.js";

/** High-resolution monotonic clock safe across browsers, Workers, Electron, and Node/SSR. */
export function now(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function getNativeScheduler(): SchedulerGlobal | undefined {
  if (typeof globalThis === "undefined") return undefined;
  const candidate = (globalThis as { scheduler?: SchedulerGlobal }).scheduler;
  return candidate && typeof candidate.yield === "function" ? candidate : undefined;
}

/**
 * Detects the best available main-thread yielding primitive in the current runtime.
 */
export function detectYieldStrategy(): YieldStrategy {
  if (getNativeScheduler()) {
    return "scheduler-yield";
  }
  if (typeof MessageChannel === "function") {
    return "message-channel";
  }
  return "timeout";
}

/**
 * Safely checks whether the browser has pending user input (clicks, keystrokes, etc.).
 * Returns false in runtimes that do not implement navigator.scheduling.isInputPending.
 */
export function isInputPending(options?: InputPendingOptions): boolean {
  if (typeof navigator === "undefined") return false;
  const scheduling = (navigator as { scheduling?: NavigatorSchedulingGlobal }).scheduling;
  if (!scheduling || typeof scheduling.isInputPending !== "function") {
    return false;
  }
  try {
    return options?.includeContinuous !== undefined
      ? scheduling.isInputPending({ includeContinuous: options.includeContinuous })
      : scheduling.isInputPending();
  } catch {
    return false;
  }
}

let sharedChannel: MessageChannel | null = null;
const pendingChannelCallbacks: Array<() => void> = [];

function getMessageChannel(): MessageChannel | null {
  if (typeof MessageChannel !== "function") return null;
  if (!sharedChannel) {
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const next = pendingChannelCallbacks.shift();
        if (next) next();
      };
      // Prevent keeping Node.js / test runners alive when idle.
      (channel.port1 as { unref?: () => void }).unref?.();
      (channel.port2 as { unref?: () => void }).unref?.();
      sharedChannel = channel;
    } catch {
      return null;
    }
  }
  return sharedChannel;
}

/** Reset pooled channel (primarily useful for tests swapping globals). */
export function resetYieldChannelForTests(): void {
  if (sharedChannel) {
    try {
      sharedChannel.port1.close();
      sharedChannel.port2.close();
    } catch {
      // ignore
    }
    sharedChannel = null;
  }
  pendingChannelCallbacks.length = 0;
}

function scheduleMacrotask(): Promise<void> {
  const nativeScheduler = getNativeScheduler();
  if (nativeScheduler?.yield) {
    return nativeScheduler.yield();
  }

  const channel = getMessageChannel();
  if (channel) {
    return new Promise<void>((resolve) => {
      pendingChannelCallbacks.push(resolve);
      channel.port2.postMessage(null);
    });
  }

  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Cooperatively yields control back to the browser main thread so paint frames
 * and user input events can run without jank.
 *
 * Strategy priority:
 * 1. `scheduler.yield()` (native Prioritized Task Scheduling API)
 * 2. Pooled `MessageChannel` (avoids 4ms nested setTimeout clamping)
 * 3. `setTimeout(0)` fallback
 */
export function yieldControl(options?: YieldControlOptions): Promise<void> {
  const signal = options?.signal;
  throwIfAborted(signal);

  if (!signal) {
    return scheduleMacrotask();
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(toAbortError(signal.reason));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    scheduleMacrotask().then(
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          onAbort();
          return;
        }
        resolve();
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Determines whether the current slice should yield to the main thread based on
 * elapsed time against `budgetMs` and pending user interaction events.
 */
export function shouldYield(
  sliceStartMs: number,
  budgetMs: number,
  options?: ShouldYieldOptions
): boolean {
  if (now() - sliceStartMs >= budgetMs) {
    return true;
  }
  if (options?.checkInputPending !== false && isInputPending(options)) {
    return true;
  }
  return false;
}
