import type { EngineId } from "../../adapters/types.js";
import {
  benchmarkReportToCsv,
  serializeBenchmarkReportJson,
} from "../../benchmarks/export.js";
import { runBenchmarkSuite } from "../../benchmarks/protocol-runner.js";
import type {
  BenchmarkProfile,
  BenchmarkSuiteOptions,
  BenchmarkSuiteReportV1,
} from "../../benchmarks/types.js";
import {
  ALL_BENCHMARK_WORKLOADS,
  BENCHMARK_WORKLOADS,
  EXTENDED_BENCHMARK_WORKLOADS,
} from "../../benchmarks/workloads/index.js";
import { renderResultsView } from "./results-view.js";

export interface FormalSuitePanelDom {
  profileSel: HTMLSelectElement | null;
  modeSel: HTMLSelectElement | null;
  workloadFilterSel: HTMLSelectElement;
  trialsInput: HTMLInputElement | null;
  seedInput: HTMLInputElement | null;
  runBtn: HTMLButtonElement | null;
  cancelBtn: HTMLButtonElement | null;
  dlJsonBtn: HTMLButtonElement | null;
  dlCsvBtn: HTMLButtonElement | null;
  progressBox: HTMLElement | null;
  progressLabel: HTMLElement | null;
  progressOrder: HTMLElement | null;
  progressFill: HTMLElement | null;
  statusBanner: HTMLElement | null;
  resultsRoot: HTMLElement;
  chartWrap: HTMLElement | null;
  chartCanvas: HTMLCanvasElement | null;
}

export interface FormalSuitePanelCallbacks {
  onBeforeRun: () => void;
  onEnginesMutated: () => void;
}

export function getSelectedEngines(checkboxName: string): EngineId[] {
  const boxes = document.querySelectorAll<HTMLInputElement>(
    `input[name="${checkboxName}"]:checked`,
  );
  return Array.from(boxes).map((b) => b.value as EngineId);
}

export function resolveWorkloadFilter(filterVal: string): string[] {
  if (filterVal === "all") return BENCHMARK_WORKLOADS.map((w) => w.id);
  if (filterVal === "extended") {
    return EXTENDED_BENCHMARK_WORKLOADS.map((w) => w.id);
  }
  if (filterVal === "all-24") {
    return ALL_BENCHMARK_WORKLOADS.map((w) => w.id);
  }
  if (filterVal === "performance") {
    return BENCHMARK_WORKLOADS.filter((w) => w.category === "performance").map(
      (w) => w.id,
    );
  }
  if (filterVal === "fidelity") {
    return BENCHMARK_WORKLOADS.filter((w) => w.category === "fidelity").map(
      (w) => w.id,
    );
  }
  return [filterVal];
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class FormalSuitePanel {
  private lastReport: BenchmarkSuiteReportV1 | null = null;
  private lastCsv = "";
  private activeAbort: AbortController | null = null;

  constructor(
    private readonly dom: FormalSuitePanelDom,
    private readonly callbacks: FormalSuitePanelCallbacks,
  ) {
    dom.runBtn?.addEventListener("click", () => {
      this.execute().catch((err) => {
        if ((err as Error).name !== "AbortError") console.error(err);
      });
    });

    dom.cancelBtn?.addEventListener("click", () => {
      this.abort();
    });

    dom.dlJsonBtn?.addEventListener("click", () => {
      if (!this.lastReport) return;
      triggerDownload(
        `gearbox3d-benchmarks-${this.lastReport.profile}.json`,
        serializeBenchmarkReportJson(this.lastReport),
        "application/json",
      );
    });

    dom.dlCsvBtn?.addEventListener("click", () => {
      if (!this.lastCsv || !this.lastReport) return;
      triggerDownload(
        `gearbox3d-benchmarks-${this.lastReport.profile}.csv`,
        this.lastCsv,
        "text/csv;charset=utf-8",
      );
    });
  }

  async execute(
    overrides?: BenchmarkSuiteOptions,
  ): Promise<BenchmarkSuiteReportV1> {
    const { dom, callbacks } = this;
    callbacks.onBeforeRun();
    if (this.activeAbort) this.activeAbort.abort();
    this.activeAbort = new AbortController();

    const engines = overrides?.engines ?? getSelectedEngines("bench-engine");
    if (engines.length === 0) {
      throw new Error("Select at least one physics engine.");
    }

    const workloadIds =
      overrides?.workloadIds ??
      resolveWorkloadFilter(dom.workloadFilterSel.value || "all");
    const profile =
      overrides?.profile ??
      ((dom.profileSel?.value as BenchmarkProfile) || "matched-workload");
    const requestedMode =
      overrides?.requestedMode ??
      ((dom.modeSel?.value as "auto" | "st" | "mt") || "st");
    const trials =
      overrides?.trials ??
      Math.max(1, Math.min(10, Math.trunc(Number(dom.trialsInput?.value) || 3)));
    const seed =
      overrides?.seed ??
      Math.max(0, Math.trunc(Number(dom.seedInput?.value) || 1));

    if (dom.runBtn) dom.runBtn.disabled = true;
    if (dom.cancelBtn) dom.cancelBtn.disabled = false;
    if (dom.statusBanner) dom.statusBanner.hidden = true;
    if (dom.progressBox) dom.progressBox.hidden = false;

    try {
      const report = await runBenchmarkSuite({
        ...overrides,
        workloadIds,
        engines,
        profile,
        requestedMode,
        trials,
        seed,
        signal: overrides?.signal ?? this.activeAbort.signal,
        onProgress(ev) {
          callbacks.onEnginesMutated();
          const pct =
            ev.totalCells > 0
              ? Math.round((ev.completedCells / ev.totalCells) * 100)
              : 0;
          if (dom.progressFill) dom.progressFill.style.width = `${pct}%`;
          if (dom.progressLabel) {
            dom.progressLabel.textContent =
              ev.phase === "done"
                ? `Completed ${ev.totalCells}/${ev.totalCells} benchmark cells.`
                : `[${ev.completedCells}/${ev.totalCells}] ${ev.workloadId} · ${ev.engineId} · trial ${ev.trialIndex + 1}/${ev.totalTrials} (${ev.phase})`;
          }
          if (dom.progressOrder) {
            dom.progressOrder.textContent = `Order: ${ev.runOrderForTrial.join(" → ")}`;
          }
          overrides?.onProgress?.(ev);
        },
      });

      this.lastReport = report;
      this.lastCsv = benchmarkReportToCsv(report);
      callbacks.onEnginesMutated();
      renderResultsView(
        {
          resultsRoot: dom.resultsRoot,
          chartWrap: dom.chartWrap,
          chartCanvas: dom.chartCanvas,
        },
        report,
      );
      if (dom.dlJsonBtn) dom.dlJsonBtn.disabled = false;
      if (dom.dlCsvBtn) dom.dlCsvBtn.disabled = false;
      return report;
    } catch (err) {
      if (dom.statusBanner) {
        dom.statusBanner.hidden = false;
        dom.statusBanner.textContent =
          (err as Error).name === "AbortError"
            ? "Benchmark run cancelled."
            : `Benchmark error: ${(err as Error).message}`;
      }
      throw err;
    } finally {
      if (dom.runBtn) dom.runBtn.disabled = false;
      if (dom.cancelBtn) dom.cancelBtn.disabled = true;
      this.activeAbort = null;
    }
  }

  abort(): void {
    this.activeAbort?.abort();
  }

  getLastReport(): BenchmarkSuiteReportV1 | null {
    return this.lastReport;
  }

  getLastCsv(): string {
    return this.lastCsv;
  }
}
