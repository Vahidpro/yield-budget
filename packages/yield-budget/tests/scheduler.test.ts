import { describe, expect, it } from "vitest";
import { isSupersededError, SupersededError, YieldAbortError } from "../src/errors.js";
import { createTaskScheduler } from "../src/scheduler.js";
import { yieldControl } from "../src/yield.js";

describe("createTaskScheduler", () => {
  it("executes queued tasks in strict priority lane order", async () => {
    const scheduler = createTaskScheduler({ concurrency: 1 });
    const order: string[] = [];

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = scheduler.schedule(async () => {
      order.push("first-start");
      await gate;
      order.push("first-end");
    });

    const bg = scheduler.schedule(
      () => {
        order.push("background");
      },
      { priority: "background" }
    );

    const visible = scheduler.schedule(
      () => {
        order.push("user-visible");
      },
      { priority: "user-visible" }
    );

    const blocking = scheduler.schedule(
      () => {
        order.push("user-blocking");
      },
      { priority: "user-blocking" }
    );

    releaseFirst();
    await Promise.all([first, bg, visible, blocking]);

    expect(order).toEqual([
      "first-start",
      "first-end",
      "user-blocking",
      "user-visible",
      "background",
    ]);
    expect(scheduler.getStats().completed).toBe(4);
    scheduler.destroy();
  });

  it("supersedes both active and queued tasks sharing the same key", async () => {
    const scheduler = createTaskScheduler({ concurrency: 1 });

    const first = scheduler.schedule(
      async ({ signal }) => {
        await yieldControl({ signal });
        await yieldControl({ signal });
        return "stale-1";
      },
      { key: "search", priority: "user-blocking" }
    );

    const second = scheduler.schedule(
      async ({ signal }) => {
        await yieldControl({ signal });
        return "stale-2";
      },
      { key: "search", priority: "user-blocking" }
    );

    const third = scheduler.schedule(
      async ({ signal }) => {
        await yieldControl({ signal });
        return "fresh-3";
      },
      { key: "search", priority: "user-blocking" }
    );

    const [r1, r2, r3] = await Promise.allSettled([first, second, third]);

    expect(r1.status).toBe("rejected");
    expect(r1.status === "rejected" && isSupersededError(r1.reason)).toBe(true);
    expect(r2.status).toBe("rejected");
    expect(r2.status === "rejected" && r2.reason instanceof SupersededError).toBe(true);
    expect(r3).toEqual({ status: "fulfilled", value: "fresh-3" });

    const stats = scheduler.getStats();
    expect(stats.superseded).toBe(2);
    expect(stats.completed).toBe(1);

    scheduler.destroy();
  });

  it("supports cancel(key), external AbortSignal, and clear()", async () => {
    const scheduler = createTaskScheduler({ concurrency: 1 });

    let releaseBlocker!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });

    const blocker = scheduler.schedule(async () => {
      await gate;
    });

    const keyed = scheduler.schedule(() => "never", { key: "k1" });
    const keyedAssertion = expect(keyed).rejects.toBeInstanceOf(YieldAbortError);
    expect(scheduler.cancel("k1")).toBe(true);
    expect(scheduler.cancel("missing")).toBe(false);

    const extController = new AbortController();
    const extTask = scheduler.schedule(() => "never-2", { signal: extController.signal });
    const extAssertion = expect(extTask).rejects.toBeInstanceOf(YieldAbortError);
    extController.abort("external abort");

    const queuedToClear = scheduler.schedule(() => "never-3");
    const clearAssertion = expect(queuedToClear).rejects.toBeInstanceOf(YieldAbortError);
    scheduler.clear();

    releaseBlocker();
    await blocker;
    await Promise.all([keyedAssertion, extAssertion, clearAssertion]);

    scheduler.destroy();
  });
});
