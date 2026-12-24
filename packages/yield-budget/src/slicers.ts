import { getDefaultBudget } from "./adaptive-budget.js";
import { throwIfAborted } from "./errors.js";
import type { AdaptiveBudgetLike, SliceOptions, SliceProgress } from "./types.js";
import { now, shouldYield, yieldControl } from "./yield.js";

const MIN_STRIDE = 1;
const MAX_STRIDE = 8192;

function resolveBudget(options?: SliceOptions): {
  controller: AdaptiveBudgetLike | null;
  getBudgetMs: () => number;
} {
  if (typeof options?.budgetMs === "number" && options.budgetMs > 0) {
    const fixed = options.budgetMs;
    return {
      controller: options.budget ?? null,
      getBudgetMs: () => fixed,
    };
  }
  const controller = options?.budget ?? getDefaultBudget();
  return {
    controller,
    getBudgetMs: () => controller.getBudgetMs(),
  };
}

function emitProgress(
  onProgress: ((progress: SliceProgress) => void) | undefined,
  completed: number,
  total: number,
  yields: number,
  startMs: number,
  currentBudgetMs: number
): void {
  if (!onProgress) return;
  onProgress({
    completed,
    total,
    ratio: total === 0 ? 1 : Math.min(1, completed / total),
    yields,
    elapsedMs: Math.max(0, now() - startMs),
    currentBudgetMs,
  });
}

/**
 * Executes `callback(index)` for `index` in `[0, count)` while cooperatively yielding
 * to the main thread using adaptive frame budgeting and smart-stride clock checks.
 */
export async function sliceLoop(
  count: number,
  callback: (index: number) => void,
  options?: SliceOptions
): Promise<void> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const total = Math.max(0, Math.floor(count));
  const { controller, getBudgetMs } = resolveBudget(options);
  const overallStart = now();

  if (total === 0) {
    emitProgress(options?.onProgress, 0, 0, 0, overallStart, getBudgetMs());
    return;
  }

  let stride = Math.min(MAX_STRIDE, Math.max(MIN_STRIDE, options?.initialStride ?? 16));
  let currentBudgetMs = getBudgetMs();
  let sliceStart = overallStart;
  let lastCheckTime = overallStart;
  let sinceLastCheck = 0;
  let yields = 0;

  for (let i = 0; i < total; i++) {
    callback(i);
    sinceLastCheck += 1;

    if (sinceLastCheck < stride && i < total - 1) {
      continue;
    }

    const currentTime = now();
    const chunkDuration = currentTime - lastCheckTime;
    const targetCheckMs = Math.max(1, currentBudgetMs * 0.25);

    if (chunkDuration < targetCheckMs * 0.5 && stride < MAX_STRIDE) {
      stride = Math.min(MAX_STRIDE, stride * 2);
    } else if (chunkDuration > targetCheckMs * 1.5 && stride > MIN_STRIDE) {
      stride = Math.max(MIN_STRIDE, Math.floor(stride / 2));
    }

    lastCheckTime = currentTime;
    sinceLastCheck = 0;

    if (i < total - 1 && shouldYield(sliceStart, currentBudgetMs, options)) {
      const sliceDuration = currentTime - sliceStart;
      controller?.reportSliceDuration(sliceDuration);
      yields += 1;
      emitProgress(options?.onProgress, i + 1, total, yields, overallStart, currentBudgetMs);

      await yieldControl({ signal });
      sliceStart = now();
      lastCheckTime = sliceStart;
      currentBudgetMs = getBudgetMs();
    } else if (signal?.aborted) {
      throwIfAborted(signal);
    }
  }

  const finalSlice = now() - sliceStart;
  controller?.reportSliceDuration(finalSlice);
  emitProgress(options?.onProgress, total, total, yields, overallStart, getBudgetMs());
}

/**
 * Non-blocking `Array.prototype.forEach` equivalent over any ArrayLike collection.
 */
export async function sliceEach<T>(
  items: ArrayLike<T>,
  callback: (item: T, index: number) => void,
  options?: SliceOptions
): Promise<void> {
  await sliceLoop(
    items.length,
    (index) => {
      callback(items[index] as T, index);
    },
    options
  );
}

/**
 * Non-blocking `Array.prototype.map` equivalent that yields within frame budgets.
 */
export async function sliceMap<T, U>(
  items: ArrayLike<T>,
  mapper: (item: T, index: number) => U,
  options?: SliceOptions
): Promise<U[]> {
  const length = items.length;
  const result = new Array<U>(length);

  await sliceLoop(
    length,
    (index) => {
      result[index] = mapper(items[index] as T, index);
    },
    options
  );

  return result;
}

/**
 * Non-blocking `Array.prototype.filter` equivalent that yields within frame budgets.
 */
export async function sliceFilter<T>(
  items: ArrayLike<T>,
  predicate: (item: T, index: number) => boolean,
  options?: SliceOptions
): Promise<T[]> {
  const result: T[] = [];

  await sliceLoop(
    items.length,
    (index) => {
      const item = items[index] as T;
      if (predicate(item, index)) {
        result.push(item);
      }
    },
    options
  );

  return result;
}

/**
 * Non-blocking `Array.prototype.reduce` equivalent that yields within frame budgets.
 */
export async function sliceReduce<T, Acc>(
  items: ArrayLike<T>,
  reducer: (accumulator: Acc, item: T, index: number) => Acc,
  initialValue: Acc,
  options?: SliceOptions
): Promise<Acc> {
  let accumulator = initialValue;

  await sliceLoop(
    items.length,
    (index) => {
      accumulator = reducer(accumulator, items[index] as T, index);
    },
    options
  );

  return accumulator;
}

/**
 * Processes an array in fixed-size batches (supporting sync or async batch processors),
 * yielding to the main thread whenever the frame budget is reached between batches.
 */
export async function sliceBatch<T, U = void>(
  items: readonly T[],
  batchSize: number,
  processor: (batch: T[], batchIndex: number) => U | Promise<U>,
  options?: SliceOptions
): Promise<U[]> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const safeBatchSize = Math.max(1, Math.floor(batchSize));
  const total = items.length;
  const { controller, getBudgetMs } = resolveBudget(options);
  const overallStart = now();
  const results: U[] = [];

  if (total === 0) {
    emitProgress(options?.onProgress, 0, 0, 0, overallStart, getBudgetMs());
    return results;
  }

  let currentBudgetMs = getBudgetMs();
  let sliceStart = overallStart;
  let yields = 0;
  let batchIndex = 0;

  for (let offset = 0; offset < total; offset += safeBatchSize) {
    throwIfAborted(signal);
    const end = Math.min(total, offset + safeBatchSize);
    const batch = items.slice(offset, end);
    const value = await processor(batch, batchIndex);
    results.push(value);
    batchIndex += 1;

    if (end < total && shouldYield(sliceStart, currentBudgetMs, options)) {
      const sliceDuration = now() - sliceStart;
      controller?.reportSliceDuration(sliceDuration);
      yields += 1;
      emitProgress(options?.onProgress, end, total, yields, overallStart, currentBudgetMs);

      await yieldControl({ signal });
      sliceStart = now();
      currentBudgetMs = getBudgetMs();
    }
  }

  controller?.reportSliceDuration(now() - sliceStart);
  emitProgress(options?.onProgress, total, total, yields, overallStart, getBudgetMs());
  return results;
}
