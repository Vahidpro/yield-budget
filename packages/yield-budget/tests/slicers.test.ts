import { describe, expect, it, vi } from "vitest";
import { createAdaptiveBudget } from "../src/adaptive-budget.js";
import { YieldAbortError } from "../src/errors.js";
import {
  sliceBatch,
  sliceEach,
  sliceFilter,
  sliceLoop,
  sliceMap,
  sliceReduce,
} from "../src/slicers.js";
import type { SliceProgress } from "../src/types.js";

describe("smart-stride slicers", () => {
  it("produces exact results for sliceMap, sliceFilter, sliceReduce, sliceEach, and sliceBatch", async () => {
    const items = Array.from({ length: 500 }, (_, i) => i + 1);

    const mapped = await sliceMap(items, (n) => n * 2, { budgetMs: 4 });
    expect(mapped).toEqual(items.map((n) => n * 2));

    const filtered = await sliceFilter(items, (n) => n % 3 === 0, { budgetMs: 4 });
    expect(filtered).toEqual(items.filter((n) => n % 3 === 0));

    const sum = await sliceReduce(items, (acc, n) => acc + n, 0, { budgetMs: 4 });
    expect(sum).toBe((500 * 501) / 2);

    let eachSum = 0;
    await sliceEach(items, (n) => {
      eachSum += n;
    });
    expect(eachSum).toBe(sum);

    const batches = await sliceBatch(items, 100, async (batch) => batch.length, { budgetMs: 4 });
    expect(batches).toEqual([100, 100, 100, 100, 100]);
  });

  it("handles empty inputs cleanly and reports 100% progress", async () => {
    const progressEvents: SliceProgress[] = [];
    const mapped = await sliceMap([], (x: number) => x, {
      onProgress: (p) => progressEvents.push(p),
    });

    expect(mapped).toEqual([]);
    expect(progressEvents).toHaveLength(1);
    expect(progressEvents[0]?.ratio).toBe(1);
    expect(progressEvents[0]?.completed).toBe(0);
  });

  it("yields cooperatively across slices and emits monotonic progress updates", async () => {
    let fakeTime = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      fakeTime += 2;
      return fakeTime;
    });

    const budget = createAdaptiveBudget({ targetBudgetMs: 4, observeLoAF: false });
    const progressEvents: SliceProgress[] = [];

    let visited = 0;
    await sliceLoop(
      100,
      () => {
        visited += 1;
      },
      {
        budget,
        initialStride: 4,
        onProgress: (p) => progressEvents.push(p),
      }
    );

    expect(visited).toBe(100);
    expect(progressEvents.length).toBeGreaterThan(2);
    expect(progressEvents[progressEvents.length - 1]?.ratio).toBe(1);
    expect(progressEvents[progressEvents.length - 1]?.yields).toBeGreaterThan(0);

    for (let i = 1; i < progressEvents.length; i++) {
      expect(progressEvents[i]!.completed).toBeGreaterThanOrEqual(
        progressEvents[i - 1]!.completed
      );
    }

    vi.restoreAllMocks();
    budget.destroy();
  });

  it("aborts cleanly mid-execution when AbortSignal fires", async () => {
    let fakeTime = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      fakeTime += 5;
      return fakeTime;
    });

    const controller = new AbortController();
    let iterations = 0;

    await expect(
      sliceLoop(
        1000,
        (i) => {
          iterations += 1;
          if (i === 10) {
            controller.abort("stop now");
          }
        },
        {
          budgetMs: 2,
          initialStride: 2,
          signal: controller.signal,
        }
      )
    ).rejects.toBeInstanceOf(YieldAbortError);

    expect(iterations).toBeLessThan(1000);
    vi.restoreAllMocks();
  });
});
