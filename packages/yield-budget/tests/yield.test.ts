import { afterEach, describe, expect, it, vi } from "vitest";
import { isYieldAbortError, YieldAbortError } from "../src/errors.js";
import {
  detectYieldStrategy,
  isInputPending,
  now,
  resetYieldChannelForTests,
  shouldYield,
  yieldControl,
} from "../src/yield.js";

describe("yield primitives", () => {
  const originalScheduler = (globalThis as { scheduler?: unknown }).scheduler;
  const originalMessageChannel = globalThis.MessageChannel;
  const originalScheduling = (navigator as { scheduling?: unknown }).scheduling;

  afterEach(() => {
    resetYieldChannelForTests();
    if (originalScheduler === undefined) {
      delete (globalThis as { scheduler?: unknown }).scheduler;
    } else {
      (globalThis as { scheduler?: unknown }).scheduler = originalScheduler;
    }
    globalThis.MessageChannel = originalMessageChannel;
    if (originalScheduling === undefined) {
      delete (navigator as { scheduling?: unknown }).scheduling;
    } else {
      Object.defineProperty(navigator, "scheduling", {
        value: originalScheduling,
        configurable: true,
        writable: true,
      });
    }
    vi.restoreAllMocks();
  });

  it("prefers scheduler.yield() when natively available", async () => {
    const yieldSpy = vi.fn(() => Promise.resolve());
    (globalThis as { scheduler?: { yield: () => Promise<void> } }).scheduler = {
      yield: yieldSpy,
    };

    expect(detectYieldStrategy()).toBe("scheduler-yield");
    await yieldControl();
    expect(yieldSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to MessageChannel when scheduler.yield() is absent", async () => {
    delete (globalThis as { scheduler?: unknown }).scheduler;

    if (typeof MessageChannel === "function") {
      expect(detectYieldStrategy()).toBe("message-channel");
      await expect(yieldControl()).resolves.toBeUndefined();
    }
  });

  it("falls back to setTimeout(0) when both scheduler.yield and MessageChannel are unavailable", async () => {
    delete (globalThis as { scheduler?: unknown }).scheduler;
    // @ts-expect-error simulating environment without MessageChannel
    globalThis.MessageChannel = undefined;

    expect(detectYieldStrategy()).toBe("timeout");
    await expect(yieldControl()).resolves.toBeUndefined();
  });

  it("rejects immediately with YieldAbortError when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort("cancelled early");

    let caught: unknown;
    try {
      await yieldControl({ signal: controller.signal });
    } catch (err) {
      caught = err;
    }

    expect(isYieldAbortError(caught)).toBe(true);
    expect((caught as YieldAbortError).message).toBe("cancelled early");
  });

  it("rejects mid-yield if AbortSignal aborts before continuation resumes", async () => {
    let resolveYield!: () => void;
    (globalThis as { scheduler?: { yield: () => Promise<void> } }).scheduler = {
      yield: () =>
        new Promise<void>((resolve) => {
          resolveYield = resolve;
        }),
    };

    const controller = new AbortController();
    const promise = yieldControl({ signal: controller.signal });
    controller.abort();
    resolveYield();

    await expect(promise).rejects.toBeInstanceOf(YieldAbortError);
  });

  it("checks navigator.scheduling.isInputPending safely", () => {
    delete (navigator as { scheduling?: unknown }).scheduling;
    expect(isInputPending()).toBe(false);

    const mockIsInputPending = vi.fn(() => true);
    Object.defineProperty(navigator, "scheduling", {
      value: { isInputPending: mockIsInputPending },
      configurable: true,
      writable: true,
    });

    expect(isInputPending({ includeContinuous: true })).toBe(true);
    expect(mockIsInputPending).toHaveBeenCalledWith({ includeContinuous: true });
  });

  it("evaluates shouldYield using elapsed budget and pending input", () => {
    const start = now();
    expect(shouldYield(start - 20, 12, { checkInputPending: false })).toBe(true);
    expect(shouldYield(start + 1000, 12, { checkInputPending: false })).toBe(false);

    Object.defineProperty(navigator, "scheduling", {
      value: { isInputPending: () => true },
      configurable: true,
      writable: true,
    });

    expect(shouldYield(start + 1000, 12, { checkInputPending: true })).toBe(true);
    expect(shouldYield(start + 1000, 12, { checkInputPending: false })).toBe(false);
  });
});
