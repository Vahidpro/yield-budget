import { useEffect, useRef, useState } from "react";

interface FrameMetrics {
  readonly fps: number;
  readonly peakFrameMs: number;
}

const HISTORY_LENGTH = 96;

/**
 * Light-mode DevTools-style rAF frame timeline + orbiting smoothness probe.
 * Any main-thread freeze stalls the orbiting marker and draws a crimson >50ms bar.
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

      angle = (angle + delta * 0.0045) % (Math.PI * 2);

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          const graphW = w - 76;

          // 16.7ms and 50ms reference guidelines
          const y16 = h - Math.min(h - 4, (16.7 / 120) * h);
          const y50 = h - Math.min(h - 4, (50 / 120) * h);
          ctx.strokeStyle = "#e4e4e7";
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(0, y16);
          ctx.lineTo(graphW, y16);
          ctx.moveTo(0, y50);
          ctx.lineTo(graphW, y50);
          ctx.stroke();
          ctx.setLineDash([]);

          // Subtle threshold labels
          ctx.fillStyle = "#a1a1aa";
          ctx.font = '10px ui-monospace, "SFMono-Regular", Menlo, monospace';
          ctx.fillText("50ms LoAF", 4, Math.max(10, y50 - 3));

          // Frame-time bars
          const barW = graphW / HISTORY_LENGTH;
          for (let i = 0; i < HISTORY_LENGTH; i++) {
            const idx = (cursor + i) % HISTORY_LENGTH;
            const ms = frameTimes[idx] ?? 16.7;
            const barH = Math.max(2, Math.min(h - 6, (ms / 120) * h));
            ctx.fillStyle =
              ms >= 50 ? "#dc2626" : ms >= 24 ? "#d97706" : "#16a34a";
            ctx.fillRect(i * barW, h - barH, Math.max(1.5, barW - 1.5), barH);
          }

          // Orbiting smoothness probe
          const cx = w - 38;
          const cy = h / 2;
          const r = 20;
          ctx.strokeStyle = "#e4e4e7";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();

          const dx = cx + Math.cos(angle) * r;
          const dy = cy + Math.sin(angle) * r;
          ctx.fillStyle = delta >= 50 ? "#dc2626" : "#09090b";
          ctx.beginPath();
          ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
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
    <div className="timeline-panel">
      <div className="timeline-bar">
        <span className="timeline-title">Main-Thread Frame Timeline (rAF)</span>
        <div className="timeline-metrics">
          <span className={`badge ${metrics.fps < 35 ? "badge-red" : "badge-green"}`}>
            {metrics.fps} FPS
          </span>
          <span className={`badge ${metrics.peakFrameMs >= 50 ? "badge-red" : "badge-neutral"}`}>
            Peak {metrics.peakFrameMs} ms
          </span>
          <span className="timeline-legend">
            <span className="lg-dot lg-ok" /> &lt;24ms
            <span className="lg-dot lg-warn" /> 24–50ms
            <span className="lg-dot lg-bad" /> &ge;50ms
          </span>
        </div>
      </div>
      <canvas ref={canvasRef} width={720} height={82} className="timeline-canvas" />
    </div>
  );
}
