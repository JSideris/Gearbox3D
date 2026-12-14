import type { PinnedBodyMetric } from "../runner/body-inspector.js";
import type { TelemetrySample } from "../telemetry/telemetry-recorder.js";

const SERIES_COLORS = [
  "#ff5416",
  "#2563eb",
  "#059669",
  "#9333ea",
  "#d97706",
  "#0891b2",
  "#db2777",
  "#4f46e5",
  "#65a30d",
  "#dc2626",
];

export interface ChartsPanelOptions {
  container: HTMLElement;
  onUnpinMetric: (key: string) => void;
  onExportCsv: () => void;
}

function fmtVal(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 100 || Number.isInteger(n)) {
    return n.toFixed(Math.abs(n) >= 100 ? 1 : 0);
  }
  return n.toFixed(4);
}

export class ChartsPanel {
  private readonly container: HTMLElement;
  private readonly onUnpinMetric: (key: string) => void;
  private readonly onExportCsv: () => void;

  private canvas: HTMLCanvasElement;
  private seriesContainer: HTMLElement;
  private cursorEl: HTMLElement;

  private samples: TelemetrySample[] = [];
  private pinnedKeys = new Map<string, PinnedBodyMetric>();
  private hiddenKeys = new Set<string>();
  private knownKeys: string[] = [];

  // X-axis view window as fractions [0..1] of sample index range
  private viewStart = 0;
  private viewEnd = 1;
  private hoverIndex: number | null = null;
  private lastSeriesSig = "";

  constructor(options: ChartsPanelOptions) {
    this.container = options.container;
    this.onUnpinMetric = options.onUnpinMetric;
    this.onExportCsv = options.onExportCsv;

    this.container.innerHTML = `
      <div class="subpanel-toolbar">
        <div class="subpanel-btns">
          <button type="button" class="pill-btn" id="ex-chart-zoom-in" title="Zoom in X">Zoom +</button>
          <button type="button" class="pill-btn" id="ex-chart-zoom-out" title="Zoom out X">Zoom −</button>
          <button type="button" class="pill-btn" id="ex-chart-zoom-reset">Reset Zoom</button>
          <button type="button" class="pill-btn" id="ex-csv">Export CSV</button>
        </div>
        <div class="chart-cursor" id="ex-chart-cursor">Hover chart to inspect sample values</div>
      </div>
      <div class="chart-canvas-wrap">
        <canvas id="ex-chart-canvas" class="chart-canvas" height="220"></canvas>
      </div>
      <div class="chart-series" id="ex-chart-series"></div>
    `;

    this.canvas = this.container.querySelector<HTMLCanvasElement>("#ex-chart-canvas")!;
    this.seriesContainer = this.container.querySelector<HTMLElement>("#ex-chart-series")!;
    this.cursorEl = this.container.querySelector<HTMLElement>("#ex-chart-cursor")!;

    this.container
      .querySelector<HTMLButtonElement>("#ex-chart-zoom-in")
      ?.addEventListener("click", () => this.zoomBy(0.65, 0.5));
    this.container
      .querySelector<HTMLButtonElement>("#ex-chart-zoom-out")
      ?.addEventListener("click", () => this.zoomBy(1.5, 0.5));
    this.container
      .querySelector<HTMLButtonElement>("#ex-chart-zoom-reset")
      ?.addEventListener("click", () => this.resetZoom());
    this.container
      .querySelector<HTMLButtonElement>("#ex-csv")
      ?.addEventListener("click", () => this.onExportCsv());

    this.bindCanvasInteractions();
  }

  private bindCanvasInteractions(): void {
    let panDrag: { startX: number; startView0: number; startView1: number } | null =
      null;

    this.canvas.addEventListener("pointerdown", (ev) => {
      if (this.viewEnd - this.viewStart >= 0.999) return;
      panDrag = {
        startX: ev.clientX,
        startView0: this.viewStart,
        startView1: this.viewEnd,
      };
      this.canvas.setPointerCapture?.(ev.pointerId);
    });

    this.canvas.addEventListener("pointermove", (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0) return;

      if (panDrag) {
        const dxFrac = (ev.clientX - panDrag.startX) / rect.width;
        const span = panDrag.startView1 - panDrag.startView0;
        let next0 = panDrag.startView0 - dxFrac * span;
        next0 = Math.max(0, Math.min(1 - span, next0));
        this.viewStart = next0;
        this.viewEnd = next0 + span;
        this.draw();
        return;
      }

      this.updateHoverFromClientX(ev.clientX);
    });

    this.canvas.addEventListener("pointerup", () => {
      panDrag = null;
    });

    this.canvas.addEventListener("pointerleave", () => {
      panDrag = null;
      this.hoverIndex = null;
      this.draw();
    });

    this.canvas.addEventListener("click", (ev) => {
      this.updateHoverFromClientX(ev.clientX);
    });

    this.canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const focusFrac =
          rect.width > 0
            ? Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width))
            : 0.5;
        this.zoomBy(ev.deltaY > 0 ? 1.25 : 0.8, focusFrac);
      },
      { passive: false },
    );
  }

  private updateHoverFromClientX(clientX: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const padL = 56;
    const padR = 16;
    const plotW = Math.max(1, rect.width - padL - padR);
    const localX = clientX - rect.left - padL;
    const frac = Math.max(0, Math.min(1, localX / plotW));
    const n = this.samples.length;
    if (n === 0) {
      this.hoverIndex = null;
      return;
    }
    const i0 = Math.floor(this.viewStart * Math.max(0, n - 1));
    const i1 = Math.ceil(this.viewEnd * Math.max(0, n - 1));
    const idx = Math.round(i0 + frac * Math.max(0, i1 - i0));
    this.hoverIndex = Math.max(0, Math.min(n - 1, idx));
    this.draw();
  }

  zoomBy(scale: number, focusFrac: number): void {
    const span = this.viewEnd - this.viewStart;
    const nextSpan = Math.max(0.02, Math.min(1.0, span * scale));
    const center = this.viewStart + span * focusFrac;
    let next0 = center - nextSpan * focusFrac;
    next0 = Math.max(0, Math.min(1 - nextSpan, next0));
    this.viewStart = next0;
    this.viewEnd = next0 + nextSpan;
    this.draw();
  }

  resetZoom(): void {
    this.viewStart = 0;
    this.viewEnd = 1;
    this.draw();
  }

  getZoomWindow(): { start: number; end: number } {
    return { start: this.viewStart, end: this.viewEnd };
  }

  resetForScenario(): void {
    this.samples = [];
    this.pinnedKeys.clear();
    this.hiddenKeys.clear();
    this.knownKeys = [];
    this.viewStart = 0;
    this.viewEnd = 1;
    this.hoverIndex = null;
    this.lastSeriesSig = "";
    this.renderSeriesList();
    this.draw();
  }

  update(samples: TelemetrySample[], pinned: PinnedBodyMetric[]): void {
    this.samples = samples;
    this.pinnedKeys.clear();
    for (const p of pinned) this.pinnedKeys.set(p.key, p);

    const keySet = new Set<string>();
    const latest = samples[samples.length - 1];
    if (latest) {
      for (const k of Object.keys(latest.measurements)) keySet.add(k);
    }
    for (const p of pinned) keySet.add(p.key);
    const nextKeys = Array.from(keySet);

    // By default on initial load, show up to the first 4 scenario metrics + all pinned metrics
    if (this.knownKeys.length === 0 && nextKeys.length > 4) {
      nextKeys.forEach((k, idx) => {
        if (idx >= 4 && !this.pinnedKeys.has(k)) {
          this.hiddenKeys.add(k);
        }
      });
    }
    // Always unhide newly pinned metrics
    for (const p of pinned) {
      this.hiddenKeys.delete(p.key);
    }

    this.knownKeys = nextKeys;
    this.renderSeriesList();
    this.draw();
  }

  private renderSeriesList(): void {
    const latest = this.samples[this.samples.length - 1];
    const sig =
      this.knownKeys
        .map(
          (k) =>
            `${k}:${this.hiddenKeys.has(k) ? 0 : 1}:${this.pinnedKeys.has(k) ? 1 : 0}`,
        )
        .join("|") + `|n=${this.knownKeys.length}`;

    if (sig !== this.lastSeriesSig) {
      this.lastSeriesSig = sig;
      this.seriesContainer.innerHTML = "";
      this.knownKeys.forEach((key, idx) => {
        const color = SERIES_COLORS[idx % SERIES_COLORS.length];
        const pinned = this.pinnedKeys.get(key);
        const chip = document.createElement("div");
        chip.className = "series-chip";

        const label = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !this.hiddenKeys.has(key);
        cb.dataset.seriesKey = key;
        cb.addEventListener("change", () => {
          if (cb.checked) this.hiddenKeys.delete(key);
          else this.hiddenKeys.add(key);
          this.draw();
        });

        const swatch = document.createElement("span");
        swatch.className = "series-swatch";
        swatch.style.background = color;

        const nameSpan = document.createElement("span");
        nameSpan.textContent = pinned ? pinned.label : key;

        const valCode = document.createElement("code");
        valCode.dataset.seriesVal = key;
        valCode.textContent = fmtVal(latest?.measurements[key]);

        label.append(cb, swatch, nameSpan, valCode);
        chip.append(label);

        if (pinned) {
          const unpin = document.createElement("button");
          unpin.type = "button";
          unpin.className = "series-unpin";
          unpin.title = `Unpin ${pinned.label}`;
          unpin.textContent = "×";
          unpin.addEventListener("click", () => this.onUnpinMetric(key));
          chip.append(unpin);
        }

        this.seriesContainer.append(chip);
      });
    } else if (latest) {
      for (const key of this.knownKeys) {
        const code = this.seriesContainer.querySelector<HTMLElement>(
          `[data-series-val="${CSS.escape(key)}"]`,
        );
        if (code) code.textContent = fmtVal(latest.measurements[key]);
      }
    }
  }

  draw(): void {
    const cssW = Math.max(260, Math.round(this.canvas.clientWidth || 640));
    const cssH = 220;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (
      this.canvas.width !== Math.round(cssW * dpr) ||
      this.canvas.height !== Math.round(cssH * dpr)
    ) {
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
    }

    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cssW, cssH);

    const padL = 56;
    const padR = 16;
    const padT = 14;
    const padB = 28;
    const plotW = Math.max(10, cssW - padL - padR);
    const plotH = Math.max(10, cssH - padT - padB);

    const n = this.samples.length;
    const visibleKeys = this.knownKeys.filter((k) => !this.hiddenKeys.has(k));

    if (n === 0 || visibleKeys.length === 0) {
      ctx.fillStyle = "#7a818a";
      ctx.font = "12px Inter, sans-serif";
      ctx.fillText(
        n === 0
          ? "No telemetry samples yet."
          : "Select at least one metric below to plot.",
        padL + 12,
        padT + plotH / 2,
      );
      ctx.restore();
      return;
    }

    const i0 = Math.max(0, Math.floor(this.viewStart * Math.max(0, n - 1)));
    const i1 = Math.min(n - 1, Math.max(i0, Math.ceil(this.viewEnd * Math.max(0, n - 1))));
    const t0 = this.samples[i0].simTimeSec;
    const t1 = Math.max(t0 + 1e-6, this.samples[i1].simTimeSec);

    let yMin = Infinity;
    let yMax = -Infinity;
    for (let i = i0; i <= i1; i++) {
      const m = this.samples[i].measurements;
      for (const k of visibleKeys) {
        const v = m[k];
        if (Number.isFinite(v)) {
          if (v < yMin) yMin = v;
          if (v > yMax) yMax = v;
        }
      }
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = -1;
      yMax = 1;
    } else if (Math.abs(yMax - yMin) < 1e-5) {
      yMin -= 0.5;
      yMax += 0.5;
    } else {
      const pad = (yMax - yMin) * 0.08;
      yMin -= pad;
      yMax += pad;
    }

    // Gridlines + Y labels
    ctx.strokeStyle = "#e6e8ec";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#6c727a";
    ctx.font = "10px Mono, monospace";
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const y = padT + plotH * frac;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      const val = yMax - (yMax - yMin) * frac;
      ctx.fillText(val.toFixed(Math.abs(val) >= 100 ? 0 : 2), 6, y + 3);
    }

    // X-axis labels
    ctx.fillText(`${t0.toFixed(2)}s`, padL, cssH - 8);
    const midT = (t0 + t1) * 0.5;
    ctx.fillText(`${midT.toFixed(2)}s`, padL + plotW * 0.5 - 16, cssH - 8);
    ctx.fillText(`${t1.toFixed(2)}s`, padL + plotW - 36, cssH - 8);

    // Plot border
    ctx.strokeStyle = "#cfd2d8";
    ctx.strokeRect(padL, padT, plotW, plotH);

    // Series polylines (breaks cleanly on NaN)
    const toX = (t: number) => padL + ((t - t0) / (t1 - t0)) * plotW;
    const toY = (v: number) =>
      padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

    this.knownKeys.forEach((key, idx) => {
      if (this.hiddenKeys.has(key)) return;
      ctx.strokeStyle = SERIES_COLORS[idx % SERIES_COLORS.length];
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      let started = false;
      for (let i = i0; i <= i1; i++) {
        const s = this.samples[i];
        const v = s.measurements[key];
        if (!Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = toX(s.simTimeSec);
        const y = toY(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    });

    // Hover crosshair & readout
    const inspectIdx =
      this.hoverIndex !== null && this.hoverIndex >= i0 && this.hoverIndex <= i1
        ? this.hoverIndex
        : null;
    if (inspectIdx !== null) {
      const sample = this.samples[inspectIdx];
      const cx = toX(sample.simTimeSec);
      ctx.strokeStyle = "#18191b66";
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const parts = visibleKeys.slice(0, 4).map((k) => {
        const lbl = this.pinnedKeys.get(k)?.label ?? k;
        return `${lbl}=${fmtVal(sample.measurements[k])}`;
      });
      this.cursorEl.textContent = `step ${sample.step} (${sample.simTimeSec.toFixed(2)}s): ${parts.join(" · ")}`;
    } else {
      const latest = this.samples[n - 1];
      const zoomPct = Math.round(100 / Math.max(0.01, this.viewEnd - this.viewStart));
      this.cursorEl.textContent = `step ${latest.step} (${latest.simTimeSec.toFixed(2)}s) · ${n} samples · zoom ${zoomPct}%`;
    }

    ctx.restore();
  }
}
