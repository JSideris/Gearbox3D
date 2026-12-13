export interface TelemetrySample {
  step: number;
  simTimeSec: number;
  physicsStepMs: number;
  renderMs: number;
  fps: number;
  wasmHeapBytes: number;
  worldEstimatedBytes: number;
  jsHeapUsedBytes: number | null;
  bodyCount: number;
  fixtureCount: number;
  sleepingCount: number;
  measurements: Record<string, number>;
}

export interface TelemetrySummary {
  sampleCount: number;
  timerResolutionUs: number;
  crossOriginIsolated: boolean;
  physicsMedianMs: number;
  physicsP95Ms: number;
  physicsMeanMs: number;
  renderMedianMs: number;
  renderP95Ms: number;
  renderMeanMs: number;
  fps: number;
  wasmHeapBytes: number;
  worldEstimatedBytes: number;
  jsHeapUsedBytes: number | null;
}

export interface TelemetryRecorderConfig {
  /** Maximum samples retained in the ring buffer (default 3600; Infinity for unbounded). */
  maxSamples?: number;
}

export interface StepTelemetryInput {
  step: number;
  simTimeSec: number;
  physicsStepMs: number;
  renderMs?: number;
  fps?: number;
  wasmHeapBytes: number;
  worldEstimatedBytes: number;
  bodyCount: number;
  fixtureCount: number;
  sleepingCount: number;
  measurements: Record<string, number>;
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize?: number;
  };
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function probeTimerResolutionUs(): number {
  const start = nowMs();
  let minDelta = Infinity;
  let prev = start;
  for (let i = 0; i < 4000; i++) {
    const cur = nowMs();
    const diff = cur - prev;
    if (diff > 0 && diff < minDelta) {
      minDelta = diff;
      if (minDelta <= 0.005) break;
    }
    prev = cur;
    if (cur - start > 2.0) break;
  }
  return Number.isFinite(minDelta) ? minDelta * 1000 : 1000;
}

function getJsHeapUsedBytes(): number | null {
  if (typeof performance === "undefined") return null;
  const mem = (performance as PerformanceWithMemory).memory;
  if (mem && typeof mem.usedJSHeapSize === "number") {
    return mem.usedJSHeapSize;
  }
  return null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * p)),
  );
  return sorted[idx];
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatNumber(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "";
  return String(n);
}

let cachedTimerResolutionUs: number | null = null;

export class TelemetryRecorder {
  private readonly maxSamples: number;
  private readonly timerResolutionUs: number;
  private readonly crossOriginIsolated: boolean;
  private samples: TelemetrySample[] = [];
  private renderTimesMs: number[] = [];
  private lastRenderMs = 0;
  private smoothedFps = 0;

  constructor(config: TelemetryRecorderConfig = {}) {
    this.maxSamples =
      config.maxSamples !== undefined && config.maxSamples > 0
        ? config.maxSamples
        : 3600;
    if (cachedTimerResolutionUs === null) {
      cachedTimerResolutionUs = probeTimerResolutionUs();
    }
    this.timerResolutionUs = cachedTimerResolutionUs;
    this.crossOriginIsolated = Boolean(
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated,
    );
  }

  recordStep(input: StepTelemetryInput): TelemetrySample {
    const sample: TelemetrySample = {
      step: input.step,
      simTimeSec: input.simTimeSec,
      physicsStepMs: Math.max(0, input.physicsStepMs),
      renderMs: Math.max(0, input.renderMs ?? this.lastRenderMs),
      fps: Math.max(0, input.fps ?? this.smoothedFps),
      wasmHeapBytes: input.wasmHeapBytes,
      worldEstimatedBytes: input.worldEstimatedBytes,
      jsHeapUsedBytes: getJsHeapUsedBytes(),
      bodyCount: input.bodyCount,
      fixtureCount: input.fixtureCount,
      sleepingCount: input.sleepingCount,
      measurements: { ...input.measurements },
    };

    if (this.samples.length >= this.maxSamples) {
      this.samples.shift();
    }
    this.samples.push(sample);
    return sample;
  }

  recordRenderFrame(renderMs: number, frameDeltaMs?: number): void {
    const safeRenderMs = Math.max(0, renderMs);
    this.lastRenderMs = safeRenderMs;
    if (this.renderTimesMs.length >= this.maxSamples) {
      this.renderTimesMs.shift();
    }
    this.renderTimesMs.push(safeRenderMs);

    if (frameDeltaMs !== undefined && frameDeltaMs > 0) {
      const instantFps = Math.min(1000, 1000 / frameDeltaMs);
      this.smoothedFps =
        this.smoothedFps === 0
          ? instantFps
          : this.smoothedFps * 0.85 + instantFps * 0.15;
    }

    const latest = this.samples[this.samples.length - 1];
    if (latest) {
      latest.renderMs = safeRenderMs;
      latest.fps = this.smoothedFps;
    }
  }

  getSamples(): TelemetrySample[] {
    return this.samples.slice();
  }

  getLatest(): TelemetrySample | undefined {
    return this.samples[this.samples.length - 1];
  }

  getSummary(): TelemetrySummary {
    const physics = this.samples
      .filter((s) => s.step > 0)
      .map((s) => s.physicsStepMs)
      .sort((a, b) => a - b);
    const renders = (
      this.renderTimesMs.length > 0
        ? this.renderTimesMs.slice()
        : this.samples.map((s) => s.renderMs)
    ).sort((a, b) => a - b);

    const latest = this.getLatest();
    return {
      sampleCount: this.samples.length,
      timerResolutionUs: this.timerResolutionUs,
      crossOriginIsolated: this.crossOriginIsolated,
      physicsMedianMs: percentile(physics, 0.5),
      physicsP95Ms: percentile(physics, 0.95),
      physicsMeanMs: mean(physics),
      renderMedianMs: percentile(renders, 0.5),
      renderP95Ms: percentile(renders, 0.95),
      renderMeanMs: mean(renders),
      fps: this.smoothedFps,
      wasmHeapBytes: latest?.wasmHeapBytes ?? 0,
      worldEstimatedBytes: latest?.worldEstimatedBytes ?? 0,
      jsHeapUsedBytes: latest?.jsHeapUsedBytes ?? getJsHeapUsedBytes(),
    };
  }

  reset(): void {
    this.samples = [];
    this.renderTimesMs = [];
    this.lastRenderMs = 0;
    this.smoothedFps = 0;
  }

  toCsv(): string {
    const measurementKeySet = new Set<string>();
    for (const s of this.samples) {
      for (const k of Object.keys(s.measurements)) {
        measurementKeySet.add(k);
      }
    }
    const measurementKeys = Array.from(measurementKeySet).sort();

    const header = [
      "step",
      "sim_time_s",
      "physics_ms",
      "render_ms",
      "fps",
      "wasm_heap_bytes",
      "world_bytes",
      ...measurementKeys,
    ];

    const lines: string[] = [header.map(escapeCsvCell).join(",")];
    for (const s of this.samples) {
      const row = [
        String(s.step),
        formatNumber(s.simTimeSec),
        formatNumber(s.physicsStepMs),
        formatNumber(s.renderMs),
        formatNumber(s.fps),
        String(s.wasmHeapBytes),
        String(s.worldEstimatedBytes),
        ...measurementKeys.map((k) => formatNumber(s.measurements[k])),
      ];
      lines.push(row.map(escapeCsvCell).join(","));
    }
    return lines.join("\n") + "\n";
  }

  downloadCsv(filename = "gearbox3d-telemetry.csv"): void {
    if (typeof document === "undefined" || typeof Blob === "undefined") {
      return;
    }
    const blob = new Blob([this.toCsv()], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
}
