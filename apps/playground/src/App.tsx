import { useCallback, useMemo, useState } from "react";
import { createAdaptiveBudget } from "yield-budget";
import { useFrameBudget, useSlicedList } from "yield-budget/react";
import { evaluateRecordMatch, generateDataset, type SyntheticRecord } from "./dataset.js";
import { FrameHealthMonitor } from "./FrameHealthMonitor.js";

type BenchmarkMode = "yield-budget" | "blocking";
const DATASET_SIZES = [50_000, 150_000, 300_000] as const;

export function App() {
  const [mode, setMode] = useState<BenchmarkMode>("yield-budget");
  const [datasetSize, setDatasetSize] = useState<number>(150_000);
  const [query, setQuery] = useState("");
  const [blockingResults, setBlockingResults] = useState<SyntheticRecord[] | null>(null);
  const [blockingDurationMs, setBlockingDurationMs] = useState<number | null>(null);
  const [lastInputPaintMs, setLastInputPaintMs] = useState<number | null>(null);
  const [worstInputPaintMs, setWorstInputPaintMs] = useState<number>(0);

  const budget = useMemo(
    () => createAdaptiveBudget({ targetBudgetMs: 10, minBudgetMs: 4, loafThresholdMs: 50 }),
    []
  );
  const budgetSnapshot = useFrameBudget(budget);

  const dataset = useMemo(() => generateDataset(datasetSize), [datasetSize]);
  const normalizedQuery = query.trim().toLowerCase();

  const sliced = useSlicedList(dataset, {
    enabled: mode === "yield-budget",
    budget,
    filter: (record) => evaluateRecordMatch(record, normalizedQuery),
    deps: [normalizedQuery],
  });

  const measureInputPaint = useCallback(() => {
    const eventStart = performance.now();
    requestAnimationFrame(() => {
      const paintDelay = Math.round((performance.now() - eventStart) * 10) / 10;
      setLastInputPaintMs(paintDelay);
      setWorstInputPaintMs((prev) => Math.max(prev, paintDelay));
    });
  }, []);

  const handleQueryChange = (nextQuery: string) => {
    measureInputPaint();
    setQuery(nextQuery);

    if (mode === "blocking") {
      const normalized = nextQuery.trim().toLowerCase();
      const start = performance.now();
      const matched = dataset.filter((row) => evaluateRecordMatch(row, normalized));
      const elapsed = Math.round((performance.now() - start) * 10) / 10;
      setBlockingResults(matched);
      setBlockingDurationMs(elapsed);
    }
  };

  const handleModeSwitch = (nextMode: BenchmarkMode) => {
    setMode(nextMode);
    setWorstInputPaintMs(0);
    setLastInputPaintMs(null);
    if (nextMode === "blocking") {
      const start = performance.now();
      const matched = dataset.filter((row) => evaluateRecordMatch(row, normalizedQuery));
      setBlockingResults(matched);
      setBlockingDurationMs(Math.round((performance.now() - start) * 10) / 10);
    }
  };

  const activeRows =
    mode === "yield-budget" ? sliced.result : (blockingResults ?? dataset);
  const previewRows = activeRows.slice(0, 12);

  return (
    <div className="page">
      <header className="hero">
        <div className="hero-top">
          <span className="brand-tag">yield-budget · v0.1</span>
          <a
            href="https://vahidparsafar.com"
            target="_blank"
            rel="noreferrer"
            className="author-link"
          >
            Built by Vahid Parsafar ↗
          </a>
        </div>
        <h1>Adaptive INP &amp; Frame-Budget Task Slicer</h1>
        <p className="subtitle">
          Compare unchunked native filtering against cooperative, LoAF-adaptive time slicing over{" "}
          <strong>{datasetSize.toLocaleString()}</strong> records. Type quickly in the search box
          below and watch the main-thread frame monitor respond.
        </p>
      </header>

      <section className="controls-grid">
        <div className="card">
          <div className="control-row">
            <div>
              <label className="label">Execution Engine</label>
              <div className="segmented" role="group" aria-label="Execution Mode">
                <button
                  type="button"
                  className={mode === "yield-budget" ? "seg-btn active-ok" : "seg-btn"}
                  onClick={() => handleModeSwitch("yield-budget")}
                >
                  yield-budget (Adaptive)
                </button>
                <button
                  type="button"
                  className={mode === "blocking" ? "seg-btn active-danger" : "seg-btn"}
                  onClick={() => handleModeSwitch("blocking")}
                >
                  Native Blocking .filter()
                </button>
              </div>
            </div>

            <div>
              <label className="label">Dataset Size</label>
              <div className="segmented" role="group" aria-label="Dataset Size">
                {DATASET_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    className={datasetSize === size ? "seg-btn active-neutral" : "seg-btn"}
                    onClick={() => setDatasetSize(size)}
                  >
                    {(size / 1000).toLocaleString()}k
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="search-wrap">
            <label htmlFor="search-input" className="label">
              Interactive Search Stress Test (try typing &ldquo;adaptive&rdquo;, &ldquo;checkout&rdquo;, or &ldquo;eu-west&rdquo; rapidly)
            </label>
            <input
              id="search-input"
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Type rapidly to test keystroke-to-paint INP..."
              className="search-input"
            />
          </div>

          <div className="progress-row">
            <div className="progress-track">
              <div
                className={`progress-fill ${mode === "blocking" ? "fill-danger" : "fill-ok"}`}
                style={{
                  width: `${
                    mode === "yield-budget"
                      ? Math.round((sliced.progress?.ratio ?? 1) * 100)
                      : 100
                  }%`,
                }}
              />
            </div>
            <span className="progress-meta">
              {mode === "yield-budget"
                ? sliced.isPending
                  ? `Slicing ${Math.round((sliced.progress?.ratio ?? 0) * 100)}% (${sliced.progress?.yields ?? 0} yields)`
                  : `Done · ${sliced.result.length.toLocaleString()} matches (${sliced.progress?.yields ?? 0} yields, ${Math.round(sliced.progress?.elapsedMs ?? 0)} ms)`
                : `Blocked main thread for ${blockingDurationMs ?? 0} ms · ${activeRows.length.toLocaleString()} matches`}
            </span>
          </div>
        </div>

        <FrameHealthMonitor />
      </section>

      <section className="stats-grid">
        <div className="stat-card">
          <span className="stat-label">Last Input → Paint</span>
          <span
            className={`stat-value ${
              (lastInputPaintMs ?? 0) >= 100
                ? "text-danger"
                : (lastInputPaintMs ?? 0) >= 40
                  ? "text-warn"
                  : "text-ok"
            }`}
          >
            {lastInputPaintMs !== null ? `${lastInputPaintMs} ms` : "—"}
          </span>
          <span className="stat-sub">Worst: {worstInputPaintMs ? `${worstInputPaintMs} ms` : "—"}</span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Adaptive Slice Budget</span>
          <span className="stat-value text-accent">{budgetSnapshot.currentBudgetMs} ms</span>
          <span className="stat-sub">
            Target {budgetSnapshot.targetBudgetMs} ms · Min {budgetSnapshot.minBudgetMs} ms
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Yield Strategy</span>
          <span className="stat-value stat-mono">{budgetSnapshot.yieldStrategy}</span>
          <span className="stat-sub">
            LoAF Observer: {budgetSnapshot.isObservingLoAF ? "Active" : "Slice-overrun fallback"}
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Superseded Passes / LoAFs</span>
          <span className="stat-value">
            {sliced.supersededCount} <span className="stat-divider">/</span>{" "}
            {budgetSnapshot.loafCount}
          </span>
          <span className="stat-sub">
            Stale runs aborted automatically on fast typing
          </span>
        </div>
      </section>

      <section className="card table-card">
        <div className="table-header">
          <h2>Matching Records Preview</h2>
          <span className="pill pill-muted">
            Showing {previewRows.length} of {activeRows.length.toLocaleString()}
          </span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Service</th>
                <th>Category</th>
                <th>Region</th>
                <th>Latency</th>
                <th>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {previewRows.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{row.sku}</td>
                  <td>{row.title}</td>
                  <td>
                    <span className="chip">{row.category}</span>
                  </td>
                  <td className="mono">{row.region}</td>
                  <td className="mono">{row.latencyMs} ms</td>
                  <td className="mono">${row.revenue.toLocaleString()}</td>
                </tr>
              ))}
              {previewRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No matching records for &ldquo;{query}&rdquo;.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
