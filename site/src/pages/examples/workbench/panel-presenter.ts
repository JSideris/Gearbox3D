import type {
  InteractionMode,
  PickResult,
  RenderMode,
} from "../../../renderer/viewport-renderer.js";
import type { ReproVerificationResult } from "../../../runner/repro-report.js";
import type { ScenarioRunner } from "../../../runner/scenario-runner.js";
import type {
  ParameterValue,
  ScenarioDefinition,
} from "../../../scenarios/types.js";
import { ChartsPanel } from "../../../ui/charts-panel.js";
import { EventsPanel } from "../../../ui/events-panel.js";
import { BodyInspectorPanel } from "../../../ui/inspector.js";
import { ViewportManipulator } from "../../../ui/manipulator.js";
import { RegressionPanel } from "../../../ui/regression-panel.js";
import { ScenarioSidebar } from "../../../ui/sidebar.js";
import { SourcePanel } from "../../../ui/source-panel.js";
import { TimelinePanel } from "../../../ui/timeline-panel.js";
import { WorldControlsPanel } from "../../../ui/world-controls.js";
import type { ExamplesDom } from "../dom.js";

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMetric(value: number): string {
  if (!Number.isFinite(value)) return "NaN";
  if (Math.abs(value) >= 100 || Number.isInteger(value)) {
    return value.toFixed(Math.abs(value) >= 100 ? 1 : 0);
  }
  return value.toFixed(4);
}

export interface WorkbenchUiSnapshot {
  runner: ScenarioRunner;
  rewindStep: number | null;
  pauseOnFail: boolean;
  reproVerification: ReproVerificationResult | null;
  reproImportError: string | null;
}

export interface WorkbenchPanelPresenterOptions {
  dom: ExamplesDom;
  allScenarios: ScenarioDefinition[];
  getRunner: () => ScenarioRunner | null;
  getActiveScenario: () => ScenarioDefinition;
  getFollowBodyId: () => number | null;
  getRewindStep: () => number | null;
  onSelectScenario: (id: string) => void;
  onSelectBody: (bodyId: number | null) => void;
  onFollowToggle: (bodyId: number) => void;
  onInteractionModeChanged: (mode: InteractionMode) => void;
  onActionMutated: (opts?: { resumeIfPaused?: boolean; flush?: boolean }) => void;
  onScenarioParamChange: (key: string, value: ParameterValue) => void;
  onReplayActions: () => void;
  onClearActions: () => void;
  onTogglePauseOnFail: (enabled: boolean) => void;
  onRewindTo: (step: number) => void;
  onResumeReplayFromRewind: () => void;
  onReturnToLive: () => void;
  onExportReproJson: () => void;
  buildReproUrl: () => {
    url: string;
    token: string;
    tooLarge: boolean;
    byteLength: number;
  };
  onImportReproInput: (text: string) => { ok: boolean; error?: string };
  onBeforePanelRefresh: () => void;
  renderAllUi: () => void;
}

export class WorkbenchPanelPresenter {
  private readonly dom: ExamplesDom;
  private readonly onBeforePanelRefresh: () => void;
  private readonly sidebar: ScenarioSidebar;
  private readonly chartsPanel: ChartsPanel;
  private readonly sourcePanel: SourcePanel;
  private readonly timelinePanel: TimelinePanel;
  private readonly eventsPanel: EventsPanel;
  private readonly manipulator: ViewportManipulator;
  private readonly bodyInspector: BodyInspectorPanel;
  private readonly worldControls: WorldControlsPanel;
  private readonly regressionPanel: RegressionPanel;

  constructor(options: WorkbenchPanelPresenterOptions) {
    this.dom = options.dom;
    this.onBeforePanelRefresh = options.onBeforePanelRefresh;

    this.sidebar = new ScenarioSidebar({
      scenarios: options.allScenarios,
      searchInput: this.dom.searchInput,
      categoryContainer: this.dom.categoriesEl,
      listContainer: this.dom.scenarioListEl,
      sceneSelect: this.dom.sceneSelect,
      onSelectScenario: (id) => {
        if (this.dom.banner) this.dom.banner.hidden = true;
        options.onSelectScenario(id);
      },
    });

    this.chartsPanel = new ChartsPanel({
      container: this.dom.chartsTabEl,
      onUnpinMetric: (key) => {
        options.getRunner()?.unpinBodyMetric(key);
        options.renderAllUi();
      },
      onExportCsv: () => {
        const runner = options.getRunner();
        if (!runner) return;
        runner
          .getTelemetry()
          .downloadCsv(
            `${options.getActiveScenario().id}-step-${runner.getStep()}.csv`,
          );
      },
    });

    this.sourcePanel = new SourcePanel(this.dom.sourceTabEl);

    this.timelinePanel = new TimelinePanel({
      container: this.dom.timelineTabEl,
      onReplayActions: () => options.onReplayActions(),
      onClearActions: () => options.onClearActions(),
    });

    this.eventsPanel = new EventsPanel(this.dom.eventsTabEl);

    this.manipulator = new ViewportManipulator({
      toolButtons: this.dom.toolButtons,
      strengthInput: this.dom.toolStrengthInput,
      spawnShapeSelect: this.dom.spawnShapeSelect,
      spawnNowBtn: this.dom.spawnNowBtn,
      getRunner: options.getRunner,
      onModeChanged: options.onInteractionModeChanged,
      onSelectBody: options.onSelectBody,
      onActionMutated: options.onActionMutated,
    });

    this.bodyInspector = new BodyInspectorPanel({
      container: this.dom.bodyInspEl,
      getRunner: options.getRunner,
      onSelectBody: options.onSelectBody,
      onFollowToggle: options.onFollowToggle,
      isFollowingBody: (id) => options.getFollowBodyId() === id,
      onPinMetric: (bodyId, quantity) => {
        options.getRunner()?.pinBodyMetric(bodyId, quantity);
        options.renderAllUi();
      },
      onActionMutated: options.onActionMutated,
    });

    this.worldControls = new WorldControlsPanel({
      container: this.dom.worldCtrlEl,
      getRunner: options.getRunner,
      onScenarioParamChange: options.onScenarioParamChange,
      onActionMutated: options.onActionMutated,
    });

    this.regressionPanel = new RegressionPanel(
      {
        pauseOnFailCheck: this.dom.pauseOnFailCheck,
        stepBack1Btn: this.dom.stepBack1Btn,
        stepBack10Btn: this.dom.stepBack10Btn,
        rewindSlider: this.dom.rewindSlider,
        rewindStatus: this.dom.rewindStatus,
        resumeReplayBtn: this.dom.resumeReplayBtn,
        returnLiveBtn: this.dom.returnLiveBtn,
        exportReproJsonBtn: this.dom.exportReproJsonBtn,
        copyReproUrlBtn: this.dom.copyReproUrlBtn,
        importReproBtn: this.dom.importReproBtn,
        importDrawer: this.dom.importDrawer,
        importText: this.dom.importText,
        importFile: this.dom.importFile,
        importApplyBtn: this.dom.importApplyBtn,
        importError: this.dom.importError,
        failureBanner: this.dom.failureBanner,
      },
      {
        onTogglePauseOnFail: options.onTogglePauseOnFail,
        onStepBack: (delta) => {
          const runner = options.getRunner();
          if (!runner) return;
          const range = runner.getRewindRange();
          const cur = options.getRewindStep() ?? runner.getStep();
          const target = Math.max(range.minStep, cur - delta);
          options.onRewindTo(target);
        },
        onScrubRewind: options.onRewindTo,
        onResumeReplayFromRewind: options.onResumeReplayFromRewind,
        onReturnToLive: options.onReturnToLive,
        onExportReproJson: options.onExportReproJson,
        onCopyReproUrl: async () => {
          const { url, tooLarge } = options.buildReproUrl();
          let copied = false;
          try {
            await navigator.clipboard.writeText(url);
            copied = true;
          } catch {
            copied = false;
          }
          return { copied, tooLarge };
        },
        onImportReproInput: options.onImportReproInput,
        onInspectBody: (bodyId) => {
          options.onSelectBody(bodyId);
          options.renderAllUi();
        },
      },
    );
  }

  handlePickBody(hit: PickResult): void {
    this.manipulator.handlePickBody(hit);
  }

  handleDragStart(hit: PickResult): boolean {
    return this.manipulator.handleDragStart(hit);
  }

  handleDragMove(worldPoint: { x: number; y: number; z: number }): void {
    this.manipulator.handleDragMove(worldPoint);
  }

  endDrag(): void {
    this.manipulator.endDrag();
  }

  handleCanvasClickPoint(
    worldPoint: { x: number; y: number; z: number },
    hit: PickResult | null,
  ): void {
    this.manipulator.handleCanvasClickPoint(worldPoint, hit);
  }

  setActiveScenario(scenarioId: string): void {
    this.sidebar.setActiveScenario(scenarioId);
  }

  setSelectedBody(bodyId: number | null): void {
    this.bodyInspector.setSelectedBody(bodyId);
  }

  refreshBodyInspector(): void {
    this.bodyInspector.refresh();
  }

  drawCharts(): void {
    this.chartsPanel.draw();
  }

  resetForScenario(
    scenario: ScenarioDefinition,
    params: Record<string, ParameterValue>,
  ): void {
    this.chartsPanel.resetForScenario();
    this.sourcePanel.setScenario(scenario);
    this.timelinePanel.reset();
    this.eventsPanel.reset();
    this.worldControls.render(scenario, params);
  }

  updateModeButtons(mode: RenderMode): void {
    for (const btn of this.dom.modeButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
    }
  }

  renderAllUi(snapshot: WorkbenchUiSnapshot): void {
    const {
      runner,
      rewindStep,
      pauseOnFail,
      reproVerification,
      reproImportError,
    } = snapshot;
    const summary = runner.getTelemetry().getSummary();
    const latest = runner.getTelemetry().getLatest();
    const step = runner.getStep();
    const refValid = runner.isReferenceValid();

    if (this.dom.refBadge) {
      this.dom.refBadge.textContent = refValid
        ? "Reference Valid"
        : "Reference Modified";
      this.dom.refBadge.className = `badge ${refValid ? "badge-pass" : "badge-warn"}`;
    }

    const activeCount = Math.max(
      0,
      (latest?.bodyCount ?? 0) - (latest?.sleepingCount ?? 0),
    );

    this.dom.telemetryEl.innerHTML = `
      <div class="stat-cell"><span>Step</span><strong data-metric="step">${step}</strong></div>
      <div class="stat-cell"><span>Sim Time</span><strong data-metric="simTime">${(latest?.simTimeSec ?? 0).toFixed(2)} s</strong></div>
      <div class="stat-cell"><span>Physics</span><strong data-metric="physics">${(latest?.physicsStepMs ?? 0).toFixed(3)} ms</strong></div>
      <div class="stat-cell"><span>Render</span><strong data-metric="render">${(latest?.renderMs ?? 0).toFixed(3)} ms</strong></div>
      <div class="stat-cell"><span>FPS</span><strong data-metric="fps">${summary.fps.toFixed(1)}</strong></div>
      <div class="stat-cell"><span>WASM Heap</span><strong data-metric="wasm">${formatBytesMb(summary.wasmHeapBytes)}</strong></div>
      <div class="stat-cell"><span>World Mem</span><strong data-metric="world">${formatBytesMb(summary.worldEstimatedBytes)}</strong></div>
      <div class="stat-cell"><span>Bodies</span><strong>${activeCount} / ${latest?.sleepingCount ?? 0} zzz</strong></div>
    `;

    const invariants = runner.getAllInvariants();
    if (this.dom.invSummaryEl) {
      const allPass =
        invariants.length > 0 && invariants.every((i) => i.passed);
      const anyFail = invariants.some((i) => !i.passed);
      this.dom.invSummaryEl.textContent = anyFail
        ? "Failed"
        : allPass
          ? `${invariants.length} Passed`
          : "Pending";
      this.dom.invSummaryEl.className = `badge ${anyFail ? "badge-fail" : allPass ? "badge-pass" : ""}`;
    }

    if (invariants.length === 0) {
      this.dom.invariantsEl.innerHTML =
        '<div class="inv-row"><span>No invariants evaluated yet</span></div>';
    } else {
      this.dom.invariantsEl.innerHTML = invariants
        .map(
          (inv) => `
          <div class="inv-row ${inv.passed ? "pass" : "fail"}">
            <span class="badge ${inv.passed ? "badge-pass" : "badge-fail"}">${inv.passed ? "PASS" : "FAIL"}</span>
            <span>${inv.label}</span>
            <code>${formatMetric(inv.observed)}${inv.unit ? " " + inv.unit : ""} (expected ${inv.expected}) @ step ${inv.step}</code>
          </div>`,
        )
        .join("");
    }

    this.onBeforePanelRefresh();

    this.bodyInspector.refresh();
    this.chartsPanel.update(
      runner.getTelemetry().getSamples(),
      runner.getPinnedMetrics(),
    );
    this.timelinePanel.update(runner.getActions());
    this.eventsPanel.update(runner.getEvents());
    this.regressionPanel.update({
      currentStep: step,
      rewindStep,
      rewindRange: runner.getRewindRange(),
      pauseOnFail,
      firstFailure: runner.getFirstFailure(),
      reproVerification,
      reproImportError,
    });
  }
}
