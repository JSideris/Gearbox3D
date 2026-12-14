import type { EngineId } from "../../adapters/types.js";
import type { BenchmarkProfile } from "../../benchmarks/types.js";
import { getBenchmarkWorkload } from "../../benchmarks/workloads/index.js";
import type { BenchmarkCompareViewer } from "../../renderer/benchmark-compare-viewer.js";
import type { TrackedResourceCounts } from "../../renderer/types.js";
import type { CameraPreset } from "../../scenarios/types.js";
import { getSelectedEngines } from "./formal-suite-panel.js";

export interface VisualComparePanelDom {
  cmpWorkloadSel: HTMLSelectElement | null;
  cmpProfileSel: HTMLSelectElement | null;
  cmpSeedInput: HTMLInputElement | null;
  cmpCameraSel: HTMLSelectElement | null;
  cmpStartBtn: HTMLButtonElement | null;
  cmpPlayBtn: HTMLButtonElement | null;
  cmpStep1Btn: HTMLButtonElement | null;
  cmpStep10Btn: HTMLButtonElement | null;
  cmpResetBtn: HTMLButtonElement | null;
  cmpGrid: HTMLElement | null;
}

export interface VisualComparePanelCallbacks {
  onBeforeStart: () => void;
  onEnginesMutated: () => void;
}

export class VisualComparePanel {
  private compareViewer: BenchmarkCompareViewer | null = null;

  constructor(
    private readonly dom: VisualComparePanelDom,
    private readonly callbacks: VisualComparePanelCallbacks,
  ) {
    dom.cmpStartBtn?.addEventListener("click", () => {
      this.start().catch((err) => console.error(err));
    });

    dom.cmpPlayBtn?.addEventListener("click", () => {
      if (!this.compareViewer || !dom.cmpPlayBtn) return;
      if (this.compareViewer.isPlaying()) {
        this.compareViewer.pause();
        dom.cmpPlayBtn.textContent = "Play";
      } else {
        this.compareViewer.play();
        dom.cmpPlayBtn.textContent = "Pause";
      }
    });

    dom.cmpStep1Btn?.addEventListener("click", () => {
      this.compareViewer?.pause();
      if (dom.cmpPlayBtn) dom.cmpPlayBtn.textContent = "Play";
      this.compareViewer?.stepMany(1);
    });

    dom.cmpStep10Btn?.addEventListener("click", () => {
      this.compareViewer?.pause();
      if (dom.cmpPlayBtn) dom.cmpPlayBtn.textContent = "Play";
      this.compareViewer?.stepMany(10);
    });

    dom.cmpResetBtn?.addEventListener("click", () => {
      if (dom.cmpPlayBtn) dom.cmpPlayBtn.textContent = "Play";
      this.compareViewer?.reset().catch((err) => console.error(err));
    });

    dom.cmpCameraSel?.addEventListener("change", () => {
      if (!this.compareViewer || !dom.cmpWorkloadSel || !dom.cmpCameraSel) {
        return;
      }
      const workload = getBenchmarkWorkload(dom.cmpWorkloadSel.value);
      if (!workload) return;
      const base = workload.camera;
      const mode = dom.cmpCameraSel.value;
      let preset: CameraPreset = base;
      if (mode === "top") {
        preset = {
          ...base,
          id: "top",
          label: "Top-Down",
          position: [base.target[0], base.target[1] + 22, base.target[2] + 0.01],
        };
      } else if (mode === "side") {
        preset = {
          ...base,
          id: "side",
          label: "Side Elevation",
          position: [base.target[0] + 18, base.target[1] + 4, base.target[2]],
        };
      }
      this.compareViewer.setCameraPreset(preset);
    });
  }

  private async ensureViewer(): Promise<BenchmarkCompareViewer> {
    if (!this.compareViewer) {
      const mod = await import("../../renderer/benchmark-compare-viewer.js");
      this.compareViewer = new mod.BenchmarkCompareViewer(this.dom.cmpGrid!);
    }
    return this.compareViewer;
  }

  async start(opts?: {
    workloadId?: string;
    engines?: EngineId[];
    profile?: BenchmarkProfile;
    seed?: number;
  }): Promise<{ engines: EngineId[]; step: number }> {
    const { dom, callbacks } = this;
    callbacks.onBeforeStart();
    const wid =
      opts?.workloadId ?? dom.cmpWorkloadSel?.value ?? "elastic-sphere-bounce";
    const workload = getBenchmarkWorkload(wid);
    if (!workload) throw new Error(`Unknown workload: ${wid}`);
    const engines = opts?.engines ?? getSelectedEngines("cmp-engine");
    if (engines.length === 0) {
      throw new Error("Select at least one engine for visual comparison.");
    }
    const profile =
      opts?.profile ??
      ((dom.cmpProfileSel?.value as BenchmarkProfile) || "matched-workload");
    const seed =
      opts?.seed ??
      Math.max(0, Math.trunc(Number(dom.cmpSeedInput?.value) || 1));

    const viewer = await this.ensureViewer();
    const res = await viewer.start({ workload, engines, profile, seed });
    callbacks.onEnginesMutated();

    if (dom.cmpPlayBtn) {
      dom.cmpPlayBtn.disabled = false;
      dom.cmpPlayBtn.textContent = "Play";
    }
    if (dom.cmpStep1Btn) dom.cmpStep1Btn.disabled = false;
    if (dom.cmpStep10Btn) dom.cmpStep10Btn.disabled = false;
    if (dom.cmpResetBtn) dom.cmpResetBtn.disabled = false;
    return res;
  }

  step(steps: number): {
    step: number;
    perEngineSteps: Record<string, number>;
    poses: Record<string, unknown>;
  } {
    if (!this.compareViewer) {
      return { step: 0, perEngineSteps: {}, poses: {} };
    }
    return this.compareViewer.stepMany(steps);
  }

  getResourceCounts(): TrackedResourceCounts {
    return this.compareViewer
      ? this.compareViewer.getResourceCounts()
      : { geometries: 0, materials: 0, textures: 0, listeners: 0, observers: 0 };
  }

  dispose(): void {
    const { dom } = this;
    if (this.compareViewer) {
      this.compareViewer.dispose();
    }
    if (dom.cmpPlayBtn) {
      dom.cmpPlayBtn.textContent = "Play";
      dom.cmpPlayBtn.disabled = true;
    }
    if (dom.cmpStep1Btn) dom.cmpStep1Btn.disabled = true;
    if (dom.cmpStep10Btn) dom.cmpStep10Btn.disabled = true;
    if (dom.cmpResetBtn) dom.cmpResetBtn.disabled = true;
  }
}
