import { useCallback, useMemo, useState } from "react";
import { createAdaptiveBudget } from "yield-budget";
import { useFrameBudget, useSlicedList } from "yield-budget/react";
import { evaluateRecordMatch, generateDataset, type SyntheticRecord } from "./dataset.js";
import { FrameHealthMonitor } from "./FrameHealthMonitor.js";

type BenchmarkMode = "yield-budget" | "blocking";
const DATASET_SIZES = [50_000, 150_000, 300_000] as const;
const PRESET_QUERIES = ["adaptive", "checkout", "eu-west", "telemetry"] as const;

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
  const previewRows = activeRows.slice(0, 14);
  const progressPct =
    mode === "yield-budget" ? Math.round((sliced.progress?.ratio ?? 1) * 100) : 100;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="wordmark">yield-budget</span>
          <span className="version">0.1.0</span>
          <span className="sep">/</span>
          <span className="live-indicator">
            <span className={`dot ${mode === "yield-budget" ? "dot-ok" : "dot-bad"}`} />
            {budgetSnapshot.yieldStrategy} ·{" "}
            {budgetSnapshot.isObservingLoAF ? "LoAF observer active" : "slice-overrun fallback"}
          </span>
        </div>

        <div className="topbar-right">
          <div className="mode-switch" role="group" aria-label="Execution Mode">
            <button
              type="button"
              className={mode === "yield-budget" ? "mode-btn active mode-ok" : "mode-btn"}
              onClick={() => handleModeSwitch("yield-budget")}
            >
              yield-budget (adaptive)
            </button>
            <button
              type="button"
              className={mode === "blocking" ? "mode-btn active mode-bad" : "mode-btn"}
              onClick={() => handleModeSwitch("blocking")}
            >
              native blocking .filter()
            </button>
          </div>

          <nav className="topbar-links">
            <a href="https://github.com/Vahidpro/yield-budget" target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a href="https://vahidparsafar.com" target="_blank" rel="noreferrer">
              vahidparsafar.com
            </a>
          </nav>
        </div>
      </header>

      <div className="workbench">
        <aside className="sidebar">
          <section className="panel-section">
            <div className="section-head">
              <h2>Search Stress Input</h2>
              <span className="meta-mono">{datasetSize.toLocaleString()} rows</span>
            </div>

            <input
              id="search-input"
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Type rapidly to measure keystroke → paint INP..."
              className="input"
            />

            <div className="preset-row">
              {PRESET_QUERIES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="chip-btn"
                  onClick={() => handleQueryChange(preset)}
                >
                  {preset}
                </button>
              ))}
              {query && (
                <button type="button" className="chip-btn" onClick={() => handleQueryChange("")}>
                  clear
                </button>
              )}
            </div>

            <div className="progress-wrap">
              <div className="progress-track">
                <div
                  className={mode === "blocking" ? "progress-fill fill-bad" : "progress-fill fill-ok"}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="progress-meta">
                {mode === "yield-budget"
                  ? sliced.isPending
                    ? `Slicing ${progressPct}% (${sliced.progress?.yields ?? 0} yields)`
                    : `Done · ${sliced.result.length.toLocaleString()} matches (${sliced.progress?.yields ?? 0} yields, ${Math.round(sliced.progress?.elapsedMs ?? 0)} ms)`
                  : `Blocked main thread for ${blockingDurationMs ?? 0} ms · ${activeRows.length.toLocaleString()} matches`}
              </div>
            </div>
          </section>

          <section className="panel-section">
            <div className="section-head">
              <h2>Dataset Size</h2>
              <span className="meta-mono">synthetic records</span>
            </div>
            <div className="size-group" role="group" aria-label="Dataset Size">
              {DATASET_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  className={datasetSize === size ? "size-btn active" : "size-btn"}
                  onClick={() => setDatasetSize(size)}
                >
                  {(size / 1000).toLocaleString()}k rows
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section telemetry-section">
            <div className="section-head">
              <h2>Runtime Telemetry</h2>
              <span className="meta-mono">live</span>
            </div>

            <dl className="kv-list">
              <div className="kv-row">
                <dt>Last Input → Paint</dt>
                <dd
                  className={
                    (lastInputPaintMs ?? 0) >= 100
                      ? "val-bad"
                      : (lastInputPaintMs ?? 0) >= 40
                        ? "val-warn"
                        : "val-ok"
                  }
                >
                  {lastInputPaintMs !== null ? `${lastInputPaintMs} ms` : "—"}
                </dd>
              </div>
              <div className="kv-row">
                <dt>Worst Input → Paint</dt>
                <dd className={worstInputPaintMs >= 100 ? "val-bad" : ""}>
                  {worstInputPaintMs ? `${worstInputPaintMs} ms` : "—"}
                </dd>
              </div>
              <div className="kv-row">
                <dt>Adaptive Slice Budget</dt>
                <dd>{budgetSnapshot.currentBudgetMs} ms</dd>
              </div>
              <div className="kv-row">
                <dt>Budget Bounds</dt>
                <dd className="val-muted">
                  min {budgetSnapshot.minBudgetMs} ms · target {budgetSnapshot.targetBudgetMs} ms
                </dd>
              </div>
              <div className="kv-row">
                <dt>Yield Primitive</dt>
                <dd>{budgetSnapshot.yieldStrategy}</dd>
              </div>
              <div className="kv-row">
                <dt>Superseded Passes</dt>
                <dd>{sliced.supersededCount}</dd>
              </div>
              <div className="kv-row">
                <dt>LoAF Events Seen</dt>
                <dd className={budgetSnapshot.loafCount > 0 ? "val-warn" : ""}>
                  {budgetSnapshot.loafCount}
                </dd>
              </div>
            </dl>
          </section>
        </aside>

        <main className="inspector">
          <FrameHealthMonitor />

          <div className="table-bar">
            <span className="table-title">Matching Records</span>
            <span className="meta-mono">
              Showing {previewRows.length} of {activeRows.length.toLocaleString()}
            </span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Service</th>
                  <th>Category</th>
                  <th>Region</th>
                  <th style={{ textAlign: "right" }}>Latency</th>
                  <th style={{ textAlign: "right" }}>Revenue</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.map((row) => (
                  <tr key={row.id}>
                    <td className="mono">{row.sku}</td>
                    <td>{row.title}</td>
                    <td>
                      <span className="cat-tag">{row.category}</span>
                    </td>
                    <td className="mono muted">{row.region}</td>
                    <td className="mono num">{row.latencyMs} ms</td>
                    <td className="mono num">${row.revenue.toLocaleString()}</td>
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
        </main>
      </div>
    </div>
  );
}
