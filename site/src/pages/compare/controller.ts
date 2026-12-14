import {
  DEFAULT_ITERATION_RUNGS,
  DualBuildOrchestrator,
  runIterationSweepMatrix,
} from "../../compare/dual-runner.js";
import {
  IframeRuntimeClient,
  getActiveRuntimeIframeCount,
} from "../../compare/iframe-runtime-client.js";
import {
  isComparisonMode,
  type ComparisonMode,
  type ComparisonStepRecord,
  type ComparisonSummary,
  type DualComparisonRequest,
  type SweepReportV1,
} from "../../compare/types.js";
import {
  DualBuildCompareViewer,
  type CompareViewMode,
} from "../../renderer/dual-build-compare-viewer.js";
import { getScenario } from "../../scenarios/registry.js";
import type { StepInputAction } from "../../scenarios/types.js";
import { initSiteNavigation } from "../../shell/navigation.js";
import type { GearboxCompareTestHook } from "../../types/globals.js";
import { DiffChartsPanel } from "../../ui/diff-charts.js";
import {
  BuildCatalog,
  copyCompareShareUrl,
  exportCandidateReproFile,
  hydrateRequestFromSearch,
  readConfigFromControls,
  syncControlsAndNormalizeRequest,
} from "./config-and-builds.js";
import {
  applyModeUiDefaults,
  populateBuildSelectors,
  populateScenarioAndTagDropdowns,
  queryCompareDom,
  renderComparisonStatus,
  renderIterationLadderResults,
  syncPresetsForScenario,
  type CompareDom,
} from "./dom.js";
import { SweepPanelController } from "./sweep-panel.js";

export class ComparePageController {
  private readonly dom: CompareDom;
  private readonly catalog: BuildCatalog;
  private readonly viewer: DualBuildCompareViewer;
  private readonly diffCharts: DiffChartsPanel;
  private readonly sweepPanel: SweepPanelController;
  private readonly listenerCleanups: Array<() => void> = [];

  private orchestrator: DualBuildOrchestrator | null = null;
  private baseClient: IframeRuntimeClient | null = null;
  private candClient: IframeRuntimeClient | null = null;
  private activeSummary: ComparisonSummary | null = null;
  private activeRequest: DualComparisonRequest | null = null;
  private gravityToggled = false;
  private playing = false;
  private playTimer: ReturnType<typeof setTimeout> | null = null;
  private ready = false;
  private disposed = false;

  constructor() {
    this.dom = queryCompareDom();
    this.catalog = new BuildCatalog();
    this.viewer = new DualBuildCompareViewer(this.dom.viewerContainer);
    this.diffCharts = new DiffChartsPanel({
      container: this.dom.diffChartsContainer,
      onStepClick: (step) => this.scrubToStep(step),
    });
    this.sweepPanel = new SweepPanelController({
      dom: this.dom,
      catalog: this.catalog,
      getCurrentRequest: () => readConfigFromControls(this.dom, this.catalog),
      onOpenComparison: (req, opts) => this.startComparison(req, opts),
    });
  }

  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
  ): void {
    target.addEventListener(type, handler);
    this.listenerCleanups.push(() => target.removeEventListener(type, handler));
  }

  async boot(): Promise<void> {
    initSiteNavigation("compare");
    await this.catalog.loadManifest();
    populateScenarioAndTagDropdowns(this.dom);
    populateBuildSelectors(
      this.dom,
      this.catalog.getManifestEntries(),
      this.catalog.getLocalBlobs(),
    );
    this.bindUiEvents();
    this.installTestHook();

    // Hydrate from URL query params or default to KRB ablation on spinning-oblique-bounce
    const { request, autoJumpToFirstFailure } = hydrateRequestFromSearch(
      this.dom,
      this.catalog,
      window.location.search,
    );
    await this.startComparison(request, { autoJumpToFirstFailure });
    this.ready = true;
  }

  private bindUiEvents(): void {
    this.addListener(this.dom.modeSel, "change", () => {
      if (isComparisonMode(this.dom.modeSel.value)) {
        applyModeUiDefaults(this.dom, this.dom.modeSel.value);
      }
    });

    this.addListener(this.dom.sceneSel, "change", () => {
      syncPresetsForScenario(this.dom, this.dom.sceneSel.value);
    });

    this.addListener(this.dom.presetSel, "change", () => {
      const sc = getScenario(this.dom.sceneSel.value);
      const p = sc?.presets.find((pr) => pr.id === this.dom.presetSel.value);
      if (p) {
        this.dom.seedInput.value = String(p.seed);
        this.dom.stepsInput.value = String(p.targetSteps);
      }
    });

    const handleFileUpload = async (
      input: HTMLInputElement,
      targetSelect: HTMLSelectElement,
      prefix: string,
    ) => {
      const file = input.files?.[0];
      if (!file) return;
      const id = await this.catalog.registerLocalUpload(file, prefix);
      populateBuildSelectors(
        this.dom,
        this.catalog.getManifestEntries(),
        this.catalog.getLocalBlobs(),
      );
      targetSelect.value = id;
    };

    this.addListener(this.dom.baseFileInput, "change", () => {
      void handleFileUpload(
        this.dom.baseFileInput,
        this.dom.baseBuildSel,
        "local-base",
      );
    });
    this.addListener(this.dom.candFileInput, "change", () => {
      void handleFileUpload(
        this.dom.candFileInput,
        this.dom.candBuildSel,
        "local-cand",
      );
    });

    this.addListener(this.dom.applyBtn, "click", () => {
      void this.startComparison(readConfigFromControls(this.dom, this.catalog));
    });

    this.addListener(this.dom.ladderBtn, "click", () => {
      void this.runIterationLadder();
    });

    this.addListener(this.dom.viewSplitBtn, "click", () =>
      this.setViewMode("split"),
    );
    this.addListener(this.dom.viewGhostBtn, "click", () =>
      this.setViewMode("ghost"),
    );

    this.addListener(this.dom.cameraSel, "change", () => {
      const desc = this.orchestrator?.getSceneDescriptor();
      const cam = desc?.cameraPresets.find(
        (c) => c.id === this.dom.cameraSel.value,
      );
      if (cam) this.viewer.setCameraPreset(cam);
    });

    this.addListener(this.dom.playBtn, "click", () => {
      if (this.playing) this.pause();
      else this.play();
    });
    this.addListener(
      this.dom.step1Btn,
      "click",
      () => void this.stepComparison(1),
    );
    this.addListener(
      this.dom.step10Btn,
      "click",
      () => void this.stepComparison(10),
    );
    this.addListener(
      this.dom.step100Btn,
      "click",
      () => void this.stepComparison(100),
    );
    this.addListener(this.dom.resetBtn, "click", () => {
      if (this.activeRequest) {
        void this.startComparison(this.activeRequest);
      }
    });
    this.addListener(this.dom.jumpFailBtn, "click", () => {
      this.jumpToFirstFailure();
    });

    this.addListener(this.dom.scrubber, "input", () => {
      this.pause();
      this.scrubToStep(Number(this.dom.scrubber.value) || 0);
    });

    this.addListener(this.dom.impulseBtn, "click", () => {
      const desc = this.orchestrator?.getSceneDescriptor();
      const dyn = desc?.bodies.find((b) => b.isDynamic);
      if (!dyn) return;
      void this.enqueueSharedAction({
        type: "impulse",
        payload: { bodyId: dyn.id, jx: 4.5, jy: 2.0, jz: 0 },
      });
    });

    this.addListener(this.dom.gravityBtn, "click", () => {
      this.gravityToggled = !this.gravityToggled;
      void this.enqueueSharedAction({
        type: "setGravity",
        payload: { x: 0, y: this.gravityToggled ? -2.0 : -9.81, z: 0 },
      });
    });

    this.addListener(this.dom.exportReproBtn, "click", () => {
      if (!this.orchestrator || !this.activeSummary) return;
      void exportCandidateReproFile(this.orchestrator, this.activeSummary);
    });
    this.addListener(this.dom.copyUrlBtn, "click", () => {
      if (!this.orchestrator || !this.activeSummary) return;
      void copyCompareShareUrl(this.dom, this.orchestrator, this.activeSummary);
    });

    this.addListener(this.dom.sweepFileInput, "change", async () => {
      const file = this.dom.sweepFileInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      this.dom.sweepText.value = text;
      this.loadSweepReport(text);
    });

    this.addListener(this.dom.sweepLoadBtn, "click", () => {
      this.loadSweepReport(this.dom.sweepText.value);
    });

    this.addListener(this.dom.sweepRunBtn, "click", () => {
      void this.sweepPanel.runInteractiveBrowserSweep();
    });

    this.addListener(this.dom.sweepTbody, "click", (ev: Event) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        "button[data-open-case]",
      );
      const caseId = btn?.getAttribute("data-open-case");
      if (caseId) {
        void this.openSweepCase(caseId);
      }
    });

    this.addListener(window, "pagehide", () => {
      void this.dispose();
    });
  }

  async startComparison(
    request: DualComparisonRequest,
    opts: { autoJumpToFirstFailure?: boolean } = {},
  ): Promise<ComparisonSummary> {
    this.pause();
    this.gravityToggled = false;
    this.dom.ladderCard.hidden = true;

    if (this.orchestrator) {
      await this.orchestrator.dispose();
      this.orchestrator = null;
      this.baseClient = null;
      this.candClient = null;
    }

    const normalizedReq = syncControlsAndNormalizeRequest(
      this.dom,
      this.catalog,
      request,
    );
    this.activeRequest = normalizedReq;

    this.baseClient = new IframeRuntimeClient("baseline");
    this.candClient = new IframeRuntimeClient("candidate");
    this.orchestrator = new DualBuildOrchestrator(
      this.baseClient,
      this.candClient,
    );

    const initRes = await this.orchestrator.init(normalizedReq);
    this.activeSummary = initRes.summary;

    this.viewer.setLabels(
      initRes.summary.baselineRuntime.buildLabel,
      initRes.summary.candidateRuntime.buildLabel,
    );

    if (initRes.summary.classification === "runtime-unavailable") {
      this.viewer.showUnavailable(
        initRes.summary.unavailableReason ??
          "Requested runtime is unavailable in this environment.",
      );
      this.renderStatusUi();
      return initRes.summary;
    }

    this.viewer.setScene(initRes.sceneDescriptor, initRes.initialRecord, false);
    this.renderStatusUi();

    if (opts.autoJumpToFirstFailure) {
      const target = Math.max(1, initRes.summary.targetSteps);
      await this.stepComparison(target, { stopOnFailure: true });
      this.jumpToFirstFailure();
    }

    return this.activeSummary!;
  }

  async stepComparison(
    count: number,
    opts?: { stopOnFailure?: boolean },
  ): Promise<ComparisonStepRecord | null> {
    if (!this.orchestrator) return null;
    const rec = await this.orchestrator.step(count, opts);
    this.activeSummary = this.orchestrator.getSummary();
    if (rec) {
      this.viewer.updateStep(rec);
    }
    this.renderStatusUi();
    return rec;
  }

  async enqueueSharedAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction | null> {
    if (!this.orchestrator) return null;
    return this.orchestrator.enqueueSharedAction(action);
  }

  scrubToStep(step: number): void {
    if (!this.orchestrator) return;
    const rec = this.orchestrator.getRecordAtStep(step);
    if (!rec) return;
    this.viewer.updateStep(rec);
    this.dom.scrubber.value = String(rec.step);
    const maxStep = this.orchestrator.getCurrentTick();
    this.dom.stepReadout.textContent = `${rec.step} / ${maxStep}`;
  }

  jumpToFirstFailure(): {
    jumped: boolean;
    step: number | null;
    failedChecks: Array<{ id: string; label: string; step: number }>;
  } {
    if (!this.orchestrator || !this.activeSummary) {
      return { jumped: false, step: null, failedChecks: [] };
    }
    const failStep = this.activeSummary.firstFailedInvariantStep;
    if (failStep === null) {
      return { jumped: false, step: null, failedChecks: [] };
    }
    this.pause();
    const rec = this.orchestrator.getRecordAtStep(failStep);
    if (!rec) {
      return { jumped: false, step: null, failedChecks: [] };
    }
    this.viewer.updateStep(rec);
    this.dom.scrubber.value = String(rec.step);
    this.dom.stepReadout.textContent = `${rec.step} / ${this.orchestrator.getCurrentTick()}`;
    const checks = [
      ...(rec.candidate.firstFailure?.failedChecks ??
        rec.candidate.failedInvariants),
      ...(rec.baseline.firstFailure?.failedChecks ??
        rec.baseline.failedInvariants),
    ].map((c) => ({ id: c.id, label: c.label, step: c.step }));
    return { jumped: true, step: rec.step, failedChecks: checks };
  }

  setViewMode(mode: CompareViewMode): void {
    this.dom.viewSplitBtn.setAttribute("aria-pressed", String(mode === "split"));
    this.dom.viewGhostBtn.setAttribute("aria-pressed", String(mode === "ghost"));
    this.viewer.setViewMode(mode);
  }

  private play(): void {
    if (this.playing || !this.orchestrator) return;
    this.playing = true;
    this.dom.playBtn.textContent = "Pause";
    this.dom.playBtn.setAttribute("aria-pressed", "true");
    const tick = async () => {
      if (!this.playing || this.disposed) return;
      await this.stepComparison(2);
      if (this.playing && !this.disposed) {
        this.playTimer = setTimeout(() => void tick(), 16);
      }
    };
    this.playTimer = setTimeout(() => void tick(), 0);
  }

  private pause(): void {
    this.playing = false;
    this.dom.playBtn.textContent = "Play";
    this.dom.playBtn.setAttribute("aria-pressed", "false");
    if (this.playTimer !== null) {
      clearTimeout(this.playTimer);
      this.playTimer = null;
    }
  }

  private renderStatusUi(): void {
    const summary = this.activeSummary;
    if (!summary) return;
    const history = this.orchestrator?.getHistory() ?? [];
    const maxStep = this.orchestrator?.getCurrentTick() ?? 0;

    renderComparisonStatus(
      this.dom,
      summary,
      maxStep,
      getActiveRuntimeIframeCount(),
    );

    this.diffCharts.update(history, {
      firstDivergenceStep: summary.firstDivergenceStep,
      firstFailedInvariantStep: summary.firstFailedInvariantStep,
    });
  }

  private async runIterationLadder(): Promise<void> {
    const req = readConfigFromControls(this.dom, this.catalog);
    this.dom.ladderBtn.disabled = true;
    this.dom.ladderBtn.textContent = "Running Ladder…";
    try {
      const results = await runIterationSweepMatrix(
        {
          scenarioId: req.scenarioId,
          presetId: req.presetId,
          seed: req.seed,
          targetSteps: Math.min(req.targetSteps ?? 180, 180),
          baselineBuild: req.baselineBuild,
          candidateBuild: req.candidateBuild,
        },
        DEFAULT_ITERATION_RUNGS,
        (side) => new IframeRuntimeClient(side),
      );
      renderIterationLadderResults(this.dom, results);
    } finally {
      this.dom.ladderBtn.disabled = false;
      this.dom.ladderBtn.textContent = "Run Iteration Ladder";
    }
  }

  loadSweepReport(input: string | SweepReportV1): SweepReportV1["summary"] {
    return this.sweepPanel.loadSweepReport(input);
  }

  async openSweepCase(caseId: string): Promise<ComparisonSummary> {
    return this.sweepPanel.openSweepCase(caseId);
  }

  getResourceCounts(): {
    geometries: number;
    materials: number;
    textures: number;
    listeners: number;
    observers: number;
    iframes: number;
  } {
    const v = this.viewer.getResourceCounts();
    const d = this.diffCharts.getResourceCounts();
    return {
      geometries: v.geometries,
      materials: v.materials,
      textures: v.textures,
      listeners: v.listeners + d.listeners + this.listenerCleanups.length,
      observers: v.observers + d.observers,
      iframes: getActiveRuntimeIframeCount(),
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.pause();

    if (this.orchestrator) {
      await this.orchestrator.dispose();
      this.orchestrator = null;
      this.baseClient = null;
      this.candClient = null;
    }

    this.viewer.dispose();
    this.diffCharts.dispose();

    for (const cleanup of this.listenerCleanups) cleanup();
    this.listenerCleanups.length = 0;

    this.catalog.revokeLocalBlobs();
  }

  private installTestHook(): void {
    const hook: GearboxCompareTestHook = {
      getState: () => {
        const s = this.activeSummary;
        return {
          ready: this.ready,
          mode: s?.mode ?? (this.dom.modeSel.value as ComparisonMode),
          scenarioId: s?.scenarioId ?? this.dom.sceneSel.value,
          presetId: s?.presetId ?? this.dom.presetSel.value,
          seed: s?.seed ?? (Number(this.dom.seedInput.value) || 0),
          step: this.orchestrator?.getCurrentTick() ?? 0,
          viewMode: this.viewer.getViewMode(),
          classification: s?.classification ?? "identical",
          firstDivergenceStep: s?.firstDivergenceStep ?? null,
          firstFailedInvariantStep: s?.firstFailedInvariantStep ?? null,
          baselineBuildHash: s?.baselineRuntime.buildHash ?? "missing",
          candidateBuildHash: s?.candidateRuntime.buildHash ?? "missing",
          iframeCount: getActiveRuntimeIframeCount(),
        };
      },
      startComparison: (opts) => this.startComparison(opts),
      step: (count) => this.stepComparison(count),
      enqueueSharedAction: (action) => this.enqueueSharedAction(action),
      jumpToFirstFailure: () => this.jumpToFirstFailure(),
      setViewMode: (mode) => this.setViewMode(mode),
      loadSweepReport: (input) => this.loadSweepReport(input),
      openSweepCase: (caseId) => this.openSweepCase(caseId),
      getDiffCsv: () => this.diffCharts.toCsv(),
      getResourceCounts: () => this.getResourceCounts(),
      dispose: () => this.dispose(),
    };
    window.__gearboxCompareTest = hook;
  }
}
