# `yield-budget` Monorepo

Zero-dependency **Adaptive INP & Frame-Budget Task Slicer** for JavaScript, TypeScript, and React—powered by `scheduler.yield()`, `isInputPending()`, and **Long Animation Frames (LoAF)**.

## Workspace Layout

- [`packages/yield-budget`](./packages/yield-budget) — Publishable npm library (`yield-budget` and `yield-budget/react`), dual ESM/CJS + strict `.d.ts`, zero runtime dependencies, < 3.5 KB gzipped core.
- [`apps/playground`](./apps/playground) — Interactive Vite + React benchmark comparing native blocking filtering against `yield-budget` adaptive slicing over 150k–300k records.

## Development Commands

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm verify:pkg
pnpm dev:playground
```

## Author

Built by [Vahid Parsafar](https://vahidparsafar.com) · [GitHub](https://github.com/Vahidpro) · MIT License
