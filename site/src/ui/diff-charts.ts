import type { ComparisonStepRecord } from "../compare/types.js";

const SERIES_COLORS = [
  "#ff5416",
  "#2563eb",
  "#059669",
  "#9333ea",
  "#d97706",
  "#0891b2",
  "#db2777",
  "#4f46e5",
];

interface BuiltInDiffSeries {
  key: string;
  label: string;
  unit: string;
  extract: (r: ComparisonStepRecord) => number;
}

const BUILTIN_SERIES: BuiltInDiffSeries[] = [
  {
    key: "maxPositionDiffM",
    label: "Max Pos Diff",
    unit: "m",
    extract: (r) => r.diff.maxPositionDiffM,
  },
  {
    key: "rmsPositionDiffM",
    label: "RMS Pos Diff",
    unit: "m",
    extract: (r) => r.diff.rmsPositionDiffM,
  },
  {
    key: "maxOrientationDiffDeg",
    label: "Max Orient Diff",
    unit: "deg",
    extract: (r) => r.diff.maxOrientationDiffDeg,
  },
  {
    key: "maxVelocityDiffMps",
    label: "Max Vel Diff",
    unit: "m/s",
    extract: (r) => r.diff.maxVelocityDiffMps,
  },
];

export interface DiffChartsOptions {
  container: HTMLElement;
  onStepClick?: (step: number) => void;
}

function fmtNum(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  if (n === 0) return "0";
  if (Math.abs(n) < 1e-3 || Math.abs(n) >= 1e4) return n.toExponential(2);
  return n.toFixed(4);
}

export class DiffChartsPanel {
  private readonly container: HTMLElement;
  private readonly onStepClick?: (step: number) => void;

  private canvas: HTMLCanvasElement;
  private cursorEl: HTMLElement;
  private seriesEl: HTMLElement;
  private metricSelect: HTMLSelectElement;

  private records: ComparisonStepRecord[] = [];
  private firstDivergenceStep: number | null = null;
  private firstFailedInvariantStep: number | null = null;
  private activeSeries = new Set<string>([
    "maxPositionDiffM",
    "rmsPositionDiffM",
    "maxOrientationDiffDeg",
  ]);
  private selectedMetricKey = "";
  private knownMetricKeys: string[] = [];

  private viewStart = 0;
  private viewEnd = 1;
  private hoverIndex: number | null = null;
  private readonly listenerCleanups: Array<() => void> = [];
  private readonly observers: ResizeObserver[] = [];

  constructor(options: DiffChartsOptions) {
    this.container = options.container;
    this.onStepClick = options.onStepClick;

    this.container.innerHTML = `
      <div class="subpanel-toolbar cmp-diff-toolbar">
        <div class="subpanel-btns">
          <label class="field-inline">
            <span>Δ Metric</span>
            <select id="cmp-diff-metric" aria-label="Select measurement delta series">
              <option value="">None</option>
            </select>
          </label>
          <button type="button" class="pill-btn btn-xs" id="cmp-diff-zoom-in">Zoom +</button>
          <button type="button" class="pill-btn btn-xs" id="cmp-diff-zoom-out">Zoom −</button>
          <button type="button" class="pill-btn btn-xs" id="cmp-diff-zoom-reset">Reset Zoom</button>
          <button type="button" class="pill-btn btn-xs" id="cmp-diff-csv">Export Diff CSV</button>
        </div>
        <div class="chart-cursor mono" id="cmp-diff-cursor">Hover chart to inspect per-step diffs</div>
      </div>
      <div class="chart-canvas-wrap">
        <canvas id="cmp-diff-canvas" class="chart-canvas" height="230"></canvas>
      </div>
      <div class="chart-series" id="cmp-diff-series"></div>
    `;

    this.canvas = this.container.querySelector<HTMLCanvasElement>("#cmp-diff-canvas")!;
    this.cursorEl = this.container.querySelector<HTMLElement>("#cmp-diff-cursor")!;
    this.seriesEl = this.container.querySelector<HTMLElement>("#cmp-diff-series")!;
    this.metricSelect =
      this.container.querySelector<HTMLSelectElement>("#cmp-diff-metric")!;

    this.addListener(
      this.container.querySelector("#cmp-diff-zoom-in")!,
      "click",
      () => this.zoomBy(0.65, 0.5),
    );
    this.addListener(
      this.container.querySelector("#cmp-diff-zoom-out")!,
      "click",
      () => this.zoomBy(1.5, 0.5),
    );
    this.addListener(
      this.container.querySelector("#cmp-diff-zoom-reset")!,
      "click",
      () => this.resetZoom(),
    );
    this.addListener(
      this.container.querySelector("#cmp-diff-csv")!,
      "click",
      () => this.downloadCsv(),
    );
    this.addListener(this.metricSelect, "change", () => {
      this.selectedMetricKey = this.metricSelect.value;
      this.renderSeriesChips();
      this.draw();
    });

    this.addListener(this.seriesEl, "change", (ev: Event) => {
      const target = ev.target as HTMLInputElement | null;
      const key = target?.dataset?.diffSeriesKey;
      if (!key) return;
      if (target.checked) this.activeSeries.add(key);
      else this.activeSeries.delete(key);
      this.draw();
    });

    this.bindCanvasInteractions();
    this.renderSeriesChips();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => this.draw());
      ro.observe(this.canvas.parentElement ?? this.container);
      this.observers.push(ro);
    }
  }

  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.listenerCleanups.push(() => {
      target.removeEventListener(type, handler, options);
    });
  }

  private bindCanvasInteractions(): void {
    this.addListener(this.canvas, "pointermove", (ev: Event) => {
      const pe = ev as PointerEvent;
      this.updateHoverFromClientX(pe.clientX);
    });
    this.addListener(this.canvas, "pointerleave", () => {
      this.hoverIndex = null;
      this.draw();
    });
    this.addListener(this.canvas, "click", (ev: Event) => {
      const me = ev as MouseEvent;
      this.updateHoverFromClientX(me.clientX);
      if (this.hoverIndex !== null && this.records[this.hoverIndex]) {
        this.onStepClick?.(this.records[this.hoverIndex].step);
      }
    });
    this.addListener(
      this.canvas,
      "wheel",
      (ev: Event) => {
        const we = ev as WheelEvent;
        we.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const frac =
          rect.width > 0
            ? Math.max(0, Math.min(1, (we.clientX - rect.left) / rect.width))
            : 0.5;
        this.zoomBy(we.deltaY > 0 ? 1.25 : 0.8, frac);
      },
      { passive: false },
    );
  }

  private updateHoverFromClientX(clientX: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const padL = 62;
    const padR = 16;
    const plotW = Math.max(1, rect.width - padL - padR);
    const frac = Math.max(0, Math.min(1, (clientX - rect.left - padL) / plotW));
    const n = this.records.length;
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
    const nextSpan = Math.max(0.02, Math.min(1, span * scale));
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

  update(
    records: ComparisonStepRecord[],
    markers: {
      firstDivergenceStep: number | null;
      firstFailedInvariantStep: number | null;
    },
  ): void {
    this.records = records;
    this.firstDivergenceStep = markers.firstDivergenceStep;
    this.firstFailedInvariantStep = markers.firstFailedInvariantStep;

    const latest = records[records.length - 1];
    const nextKeys = latest
      ? Object.keys(latest.diff.measurementDiffs).sort()
      : [];
    if (nextKeys.join("|") !== this.knownMetricKeys.join("|")) {
      this.knownMetricKeys = nextKeys;
      const prev = this.selectedMetricKey;
      this.metricSelect.innerHTML = `<option value="">None</option>`;
      for (const k of nextKeys) {
        const opt = document.createElement("option");
        opt.value = k;
        opt.textContent = `Δ ${k}`;
        this.metricSelect.appendChild(opt);
      }
      if (prev && nextKeys.includes(prev)) {
        this.metricSelect.value = prev;
      } else {
        this.selectedMetricKey = "";
      }
    }

    this.renderSeriesChips();
    this.draw();
  }

  private renderSeriesChips(): void {
    this.seriesEl.innerHTML = "";
    const latest = this.records[this.records.length - 1];

    BUILTIN_SERIES.forEach((s, idx) => {
      const chip = document.createElement("label");
      chip.className = "series-chip";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = this.activeSeries.has(s.key);
      cb.dataset.diffSeriesKey = s.key;
      const sw = document.createElement("span");
      sw.className = "series-swatch";
      sw.style.background = SERIES_COLORS[idx % SERIES_COLORS.length];
      const txt = document.createElement("span");
      const val = latest ? fmtNum(s.extract(latest)) : "—";
      txt.textContent = `${s.label} (${s.unit}): ${val}`;
      chip.append(cb, sw, txt);
      this.seriesEl.appendChild(chip);
    });

    if (this.selectedMetricKey) {
      const chip = document.createElement("span");
      chip.className = "series-chip";
      const sw = document.createElement("span");
      sw.className = "series-swatch";
      sw.style.background = SERIES_COLORS[4];
      const val = latest
        ? fmtNum(latest.diff.measurementDiffs[this.selectedMetricKey])
        : "—";
      const txt = document.createElement("span");
      txt.textContent = `Δ ${this.selectedMetricKey}: ${val}`;
      chip.append(sw, txt);
      this.seriesEl.appendChild(chip);
    }
  }

  draw(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const parentW = this.canvas.parentElement?.clientWidth || 0;
    const cssW = Math.max(200, Math.floor(parentW || 320));
    const cssH = 230;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cssW, cssH);

    const padL = 62;
    const padR = 16;
    const padT = 22;
    const padB = 28;
    const plotW = Math.max(20, cssW - padL - padR);
    const plotH = Math.max(20, cssH - padT - padB);

    const n = this.records.length;
    if (n === 0) {
      ctx.fillStyle = "#64748b";
      ctx.font = "12px Inter, system-ui, sans-serif";
      ctx.fillText("Step both isolated runtimes to plot differences.", padL + 10, padT + 40);
      return;
    }

    const i0 = Math.floor(this.viewStart * Math.max(0, n - 1));
    const i1 = Math.max(i0, Math.ceil(this.viewEnd * Math.max(0, n - 1)));
    const slice = this.records.slice(i0, i1 + 1);

    interface ActiveSeries {
      label: string;
      color: string;
      values: number[];
    }
    const seriesList: ActiveSeries[] = [];
    BUILTIN_SERIES.forEach((s, idx) => {
      if (!this.activeSeries.has(s.key)) return;
      seriesList.push({
        label: s.label,
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
        values: slice.map((r) => s.extract(r)),
      });
    });
    if (this.selectedMetricKey) {
      seriesList.push({
        label: `Δ ${this.selectedMetricKey}`,
        color: SERIES_COLORS[4],
        values: slice.map(
          (r) => Math.abs(r.diff.measurementDiffs[this.selectedMetricKey] ?? 0),
        ),
      });
    }

    let yMin = 0;
    let yMax = 1e-6;
    for (const s of seriesList) {
      for (const v of s.values) {
        if (Number.isFinite(v)) {
          if (v < yMin) yMin = v;
          if (v > yMax) yMax = v;
        }
      }
    }
    if (yMax - yMin < 1e-9) {
      yMax = yMin + 1e-6;
    }
    yMax *= 1.08;

    const xForIndex = (localIdx: number): number => {
      if (slice.length <= 1) return padL;
      return padL + (localIdx / (slice.length - 1)) * plotW;
    };
    const yForVal = (v: number): number => {
      const clamped = Number.isFinite(v) ? v : yMax;
      const t = (clamped - yMin) / (yMax - yMin);
      return padT + plotH - Math.max(0, Math.min(1, t)) * plotH;
    };

    // Grid lines & Y-axis labels
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#64748b";
    ctx.font = "11px JetBrains Mono, ui-monospace, monospace";
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const y = padT + frac * plotH;
      const val = yMax - frac * (yMax - yMin);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(fmtNum(val), 4, y + 4);
    }

    // X-axis tick labels
    const firstStep = slice[0].step;
    const lastStep = slice[slice.length - 1].step;
    ctx.fillText(`step ${firstStep}`, padL, cssH - 8);
    const endLbl = `step ${lastStep}`;
    ctx.fillText(endLbl, padL + plotW - ctx.measureText(endLbl).width, cssH - 8);

    // Draw markers for firstDivergenceStep & firstFailedInvariantStep
    const drawMarker = (
      stepNum: number | null,
      color: string,
      label: string,
    ) => {
      if (stepNum === null) return;
      const localIdx = slice.findIndex((r) => r.step === stepNum);
      if (localIdx < 0) return;
      const x = xForIndex(localIdx);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = "600 10px JetBrains Mono, ui-monospace, monospace";
      const tw = ctx.measureText(label).width;
      const tx = Math.max(padL, Math.min(padL + plotW - tw - 4, x + 3));
      ctx.fillText(label, tx, padT - 6);
      ctx.restore();
    };

    drawMarker(this.firstDivergenceStep, "#d97706", `div@${this.firstDivergenceStep}`);
    drawMarker(
      this.firstFailedInvariantStep,
      "#dc2626",
      `fail@${this.firstFailedInvariantStep}`,
    );

    // Plot series polylines
    for (const s of seriesList) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < s.values.length; i++) {
        const x = xForIndex(i);
        const y = yForVal(s.values[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Hover crosshair & readout
    if (this.hoverIndex !== null && this.hoverIndex >= i0 && this.hoverIndex <= i1) {
      const localIdx = this.hoverIndex - i0;
      const rec = this.records[this.hoverIndex];
      const x = xForIndex(localIdx);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();

      const metricPart = this.selectedMetricKey
        ? ` · Δ${this.selectedMetricKey}=${fmtNum(rec.diff.measurementDiffs[this.selectedMetricKey])}`
        : "";
      this.cursorEl.textContent = `Step ${rec.step} (t=${rec.simTimeSec.toFixed(2)}s) · maxPos=${fmtNum(rec.diff.maxPositionDiffM)} m · rmsPos=${fmtNum(rec.diff.rmsPositionDiffM)} m · orient=${rec.diff.maxOrientationDiffDeg.toFixed(2)}°${metricPart}`;
    } else if (this.records.length > 0) {
      const last = this.records[this.records.length - 1];
      this.cursorEl.textContent = `Latest Step ${last.step} · maxPos=${fmtNum(last.diff.maxPositionDiffM)} m · orient=${last.diff.maxOrientationDiffDeg.toFixed(2)}°`;
    }
  }

  toCsv(): string {
    const metricKeys = this.knownMetricKeys;
    const headers = [
      "step",
      "sim_time_sec",
      "max_pos_diff_m",
      "rms_pos_diff_m",
      "max_orient_diff_deg",
      "max_vel_diff_mps",
      "max_metric_diff",
      "worst_body_id",
      "baseline_passed",
      "candidate_passed",
      ...metricKeys.map((k) => `delta_${k}`),
    ];
    const lines = [headers.join(",")];
    for (const r of this.records) {
      const row = [
        r.step,
        r.simTimeSec.toFixed(6),
        r.diff.maxPositionDiffM,
        r.diff.rmsPositionDiffM,
        r.diff.maxOrientationDiffDeg,
        r.diff.maxVelocityDiffMps,
        r.diff.maxMeasurementDiff,
        r.diff.worstBodyId ?? "",
        r.baseline.allInvariantsPassed,
        r.candidate.allInvariantsPassed,
        ...metricKeys.map((k) => r.diff.measurementDiffs[k] ?? ""),
      ];
      lines.push(row.join(","));
    }
    return lines.join("\n") + "\n";
  }

  private downloadCsv(): void {
    const csv = this.toCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gearbox3d-compare-diff.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  getResourceCounts(): { listeners: number; observers: number } {
    return {
      listeners: this.listenerCleanups.length,
      observers: this.observers.length,
    };
  }

  dispose(): void {
    for (const cleanup of this.listenerCleanups) cleanup();
    this.listenerCleanups.length = 0;
    for (const obs of this.observers) obs.disconnect();
    this.observers.length = 0;
    this.records = [];
  }
}
