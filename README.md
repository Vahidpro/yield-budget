# `yield-budget`

> Zero-dependency **Adaptive INP & Frame-Budget Task Slicer** for JavaScript, TypeScript, and React—powered by `scheduler.yield()`, `isInputPending()`, and **Long Animation Frames (LoAF)**.

[![npm version](https://img.shields.io/npm/v/yield-budget.svg)](https://www.npmjs.com/package/yield-budget)
[![CI](https://github.com/Vahidpro/yield-budget/actions/workflows/ci.yml/badge.svg)](https://github.com/Vahidpro/yield-budget/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#)
[![Core Gzip Size](https://img.shields.io/badge/core%20size-3.49KB%20gzip-informational.svg)](#)
[![Live Benchmark](https://img.shields.io/badge/live%20demo-INP%20Workbench-09090b.svg)](https://vahidpro.github.io/yield-budget/)

**[Try the Live 60fps INP Benchmark Playground →](https://vahidpro.github.io/yield-budget/)**

---

## Why `yield-budget`?

Heavy client-side work—filtering 100k+ table rows, parsing CSV/JSON, transforming dashboard state, or running editor calculations—blocks the main thread and degrades **Interaction to Next Paint (INP)**, a Core Web Vital.

Hand-rolling `setTimeout(..., 0)` loops causes two real problems:
1. **Stale fixed chunk sizes:** Hardcoding `chunkSize = 500` runs too slow on fast laptops and still freezes slow mobile devices.
2. **Timer overhead & queue starvation:** Calling `performance.now()` on every item wastes CPU, and `setTimeout(0)` sends continuations to the back of the macrotask queue (with 4ms clamping).

`yield-budget` solves this with four cohesive primitives in **< 3.5 KB gzipped** and **0 runtime dependencies**:

- **Adaptive LoAF-Driven Budgeting:** Listens to `PerformanceObserver('long-animation-frame')` and slice overruns to dynamically tighten slice budgets (e.g. `12ms → 4ms`) when frames run long, then smoothly recovers when the main thread stabilizes.
- **Smart-Stride Collection Slicers:** `sliceLoop`, `sliceEach`, `sliceMap`, `sliceFilter`, `sliceReduce`, and `sliceBatch` auto-calibrate how many items execute between clock checks so clock overhead stays negligible even over 500k+ records.
- **Best-Available Yield Chain:** Uses `scheduler.yield()` → pooled `MessageChannel` → `setTimeout(0)`, plus `navigator.scheduling.isInputPending()` to yield immediately when the user clicks or types.
- **Priority & Superseding Task Scheduler:** `createTaskScheduler()` supports priority lanes (`user-blocking`, `user-visible`, `background`) and **key-based superseding**—automatically aborting stale in-flight work on rapid keystrokes.
- **Optional React 18/19 Subpath (`yield-budget/react`):** `useSlicedList`, `useSlicedTask`, and `useFrameBudget` (SSR-safe via `useSyncExternalStore`).

---

## Installation

```bash
pnpm add yield-budget
# or
npm install yield-budget
```

---

## Quick Start

### 1. Slice heavy array work without blocking INP

```ts
import { sliceFilter } from "yield-budget";

const controller = new AbortController();

const matches = await sliceFilter(
  records,
  (row) => row.title.toLowerCase().includes(query),
  {
    signal: controller.signal,
    onProgress: ({ ratio }) => setPercent(Math.round(ratio * 100)),
  }
);
```

### 2. Superseding Priority Scheduler (search-as-you-type)

```ts
import { createTaskScheduler, isSupersededError, sliceFilter } from "yield-budget";

const scheduler = createTaskScheduler();

async function onSearchInput(query: string) {
  try {
    const results = await scheduler.schedule(
      ({ signal, budget }) =>
        sliceFilter(items, (item) => item.name.includes(query), { signal, budget }),
      { key: "table-search", priority: "user-blocking" }
    );
    renderRows(results);
  } catch (err) {
    if (!isSupersededError(err)) throw err;
  }
}
```

### 3. React 18/19 Hooks (`yield-budget/react`)

```tsx
import { useFrameBudget, useSlicedList } from "yield-budget/react";

function AnalyticsTable({ rows, query }: { rows: Row[]; query: string }) {
  const normalized = query.trim().toLowerCase();
  const budget = useFrameBudget();

  const { result, isPending, progress } = useSlicedList(rows, {
    filter: (row) => !normalized || row.title.toLowerCase().includes(normalized),
    deps: [normalized],
  });

  return (
    <div>
      <small>
        Adaptive budget: {budget.currentBudgetMs}ms ({budget.yieldStrategy})
      </small>
      {isPending && <progress value={progress?.ratio ?? 0} max={1} />}
      <RowList rows={result} />
    </div>
  );
}
```

---

## API Overview

### Core (`yield-budget`)

| Export | Description |
| --- | --- |
| `yieldControl(options?)` | Yields to the main thread (`scheduler.yield()` → `MessageChannel` → `setTimeout(0)`) with `AbortSignal` support. |
| `shouldYield(sliceStartMs, budgetMs, options?)` | Returns `true` when slice duration exceeds `budgetMs` or `isInputPending()` detects pending user input. |
| `detectYieldStrategy()` | Reports `'scheduler-yield' \| 'message-channel' \| 'timeout'`. |
| `isInputPending(options?)` | Safe wrapper around `navigator.scheduling.isInputPending()`. |
| `createAdaptiveBudget(options?)` | Creates a LoAF-aware adaptive frame budget controller (`getBudgetMs`, `reportSliceDuration`, `getSnapshot`, `subscribe`, `destroy`). |
| `sliceLoop / sliceEach / sliceMap / sliceFilter / sliceReduce / sliceBatch` | Smart-stride, non-blocking collection & batch slicers with `AbortSignal` and `onProgress`. |
| `createTaskScheduler(options?)` | Priority-lane task scheduler (`user-blocking`, `user-visible`, `background`) with concurrency control and key-based superseding. |
| `YieldAbortError / SupersededError` | Typed error classes with `isYieldAbortError()` and `isSupersededError()` guards. |

### React (`yield-budget/react`)

| Hook | Description |
| --- | --- |
| `useSlicedList(items, options)` | Non-blocking filter/map/sort over large lists with auto-superseding and progress. |
| `useSlicedTask(taskFn, options)` | Runs arbitrary sliced async tasks with `run`, `cancel`, `reset`, `progress`, and unmount abort. |
| `useFrameBudget(budget?)` | SSR-safe `useSyncExternalStore` hook subscribing to live adaptive budget and LoAF metrics. |

---

## Browser & Runtime Compatibility

- **Browsers:** Chrome, Edge, Safari, Firefox (gracefully degrades `scheduler.yield()` → `MessageChannel` → `setTimeout(0)` and LoAF → slice-overrun feedback).
- **SSR & Runtimes:** Safe in Next.js App Router SSR, Node.js 20+, Electron, and Web Workers.
- **Module Formats:** Dual ESM + CJS with strict `.d.ts` / `.d.cts` and `"sideEffects": false`.

---

## Monorepo & Development

- [`packages/yield-budget`](./packages/yield-budget) — Publishable npm library (`yield-budget` and `yield-budget/react`), dual ESM/CJS + strict `.d.ts`, zero runtime dependencies, < 3.5 KB gzipped core.
- [`apps/playground`](./apps/playground) — Interactive Vite + React benchmark comparing native blocking filtering against `yield-budget` adaptive slicing over 150k–300k records.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm verify:pkg
pnpm dev:playground
```

---

## Author

Built by [Vahid Parsafar](https://vahidparsafar.com) · [GitHub](https://github.com/Vahidpro) · MIT License
