import { useEffect, useRef, useState } from "react";

interface FrameMetrics {
  readonly fps: number;
  readonly peakFrameMs: number;
}

const HISTORY_LENGTH = 80;

/**
 * Live 60fps motion indicator + rolling frame-time sparkline.
 * Any main-thread freeze immediately stalls the orbiting dot and draws a red spike.
 */
export function FrameHealthMonitor({ onPeakFrame }: { onPeakFrame?: (ms: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [metrics, setMetrics] = useState<FrameMetrics>({ fps: 60, peakFrameMs: 16.7 });

  useEffect(() => {
    const frameTimes = new Array<number>(HISTORY_LENGTH).fill(16.7);
    let cursor = 0;
    let angle = 0;
    let lastTime = performance.now();
    let lastUiUpdate = lastTime;
    let peakWindowMs = 16.7;
    let rafId = 0;

    const tick = (now: number) => {
      const delta = Math.max(0.1, now - lastTime);
      lastTime = now;

      frameTimes[cursor] = delta;
      cursor = (cursor + 1) % HISTORY_LENGTH;
      if (delta > peakWindowMs) {
        peakWindowMs = delta;
      }

      angle = (angle + delta * 0.004) % (Math.PI * 2);

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          // Draw 16.6ms & 50ms reference lines
          ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
          ctx.lineWidth = 1;
          const y50 = h - Math.min(h - 4, (50 / 120) * h);
          ctx.beginPath();
          ctx.moveTo(0, y50);
          ctx.lineTo(w - 64, y50);
          ctx.stroke();

          // Frame-time bars
          const graphW = w - 72;
          const barW = graphW / HISTORY_LENGTH;
          for (let i = 0; i < HISTORY_LENGTH; i++) {
            const idx = (cursor + i) % HISTORY_LENGTH;
            const ms = frameTimes[idx] ?? 16.7;
            const barH = Math.max(2, Math.min(h - 6, (ms / 120) * h));
            ctx.fillStyle =
              ms >= 50 ? "#f43f5e" : ms >= 24 ? "#f59e0b" : "#10b981";
            ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 1), barH);
          }

          // Orbiting smoothness probe on the right
          const cx = w - 34;
          const cy = h / 2;
          const r = 20;
          ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();

          const dx = cx + Math.cos(angle) * r;
          const dy = cy + Math.sin(angle) * r;
          ctx.fillStyle = delta >= 50 ? "#f43f5e" : "#38bdf8";
          ctx.beginPath();
          ctx.arc(dx, dy, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (now - lastUiUpdate >= 200) {
        const avg = frameTimes.reduce((a, b) => a + b, 0) / HISTORY_LENGTH;
        const fps = Math.min(120, Math.round(1000 / Math.max(8, avg)));
        const peak = Math.round(peakWindowMs * 10) / 10;
        setMetrics({ fps, peakFrameMs: peak });
        onPeakFrame?.(peak);
        peakWindowMs = 16.7;
        lastUiUpdate = now;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [onPeakFrame]);

  return (
    <div className="monitor-card">
      <div className="monitor-header">
        <span className="monitor-title">Main-Thread Frame Health (live rAF)</span>
        <div className="monitor-badges">
          <span className={`pill ${metrics.fps < 35 ? "pill-danger" : "pill-ok"}`}>
            {metrics.fps} FPS
          </span>
          <span className={`pill ${metrics.peakFrameMs >= 50 ? "pill-danger" : "pill-muted"}`}>
            Peak frame: {metrics.peakFrameMs} ms
          </span>
        </div>
      </div>
      <canvas ref={canvasRef} width={520} height={68} className="sparkline-canvas" />
      <p className="monitor-hint">
        Green bars &lt; 24ms · Amber 24–50ms · Red &gt;= 50ms (Long Animation Frame). Watch the
        orbiting dot freeze when native blocking runs.
      </p>
    </div>
  );
}
