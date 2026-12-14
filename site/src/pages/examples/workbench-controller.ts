import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  ViewportRenderer,
  type RenderMode,
  type TrackedResourceCounts,
  type ViewportOverlays,
} from "../../renderer/viewport-renderer.js";
import type { LoadedEngineResult } from "../../runner/engine-loader.js";
import type {
  ReproReportV1,
  ReproVerificationResult,
} from "../../runner/repro-report.js";
import type { DiagnosticSnapshot } from "../../runner/rewind-buffer.js";
import type {
  FirstFailureRecord,
  ScenarioRunner,
} from "../../runner/scenario-runner.js";
import { getScenario } from "../../scenarios/registry.js";
import type {
  ParameterValue,
  ScenarioDefinition,
  StepInputAction,
} from "../../scenarios/types.js";
import type { ExamplesUrlState } from "../../shell/url-state.js";
import { WorkbenchChrome, type ExamplesDom } from "./dom.js";
import { WorkbenchPanelPresenter } from "./workbench/panel-presenter.js";
import { PlaybackLoop } from "./workbench/playback-loop.js";
import { ReproWorkflow } from "./workbench/repro-workflow.js";
import {
  ScenarioSession,
  type DiagnosticOverlayKey,
  type LoadScenarioOptions,
} from "./workbench/scenario-session.js";

export type { LoadScenarioOptions };

export interface ExamplesWorkbenchOptions {
  dom: ExamplesDom;
  loaded: LoadedEngineResult;
  initialUrl: ExamplesUrlState;
}

export class ExamplesWorkbench {
  public readonly chrome: WorkbenchChrome;

  private readonly dom: ExamplesDom;
  private readonly viewport: ViewportRenderer;
  private readonly playback: PlaybackLoop;
  private readonly session: ScenarioSession;
  private readonly repro: ReproWorkflow;
  private readonly panels: WorkbenchPanelPresenter;
  private readonly cleanups: Array<() => void> = [];

  constructor(options: ExamplesWorkbenchOptions) {
    this.dom = options.dom;
    const { initialUrl, loaded } = options;
    const { runtime } = loaded;

    this.dom.runtimeBadge.textContent = `${runtime.actualMode.toUpperCase()} · ${runtime.crossOriginIsolated ? "COI" : "Standard"}`;

    if (initialUrl.unknownSceneId && this.dom.banner) {
      this.dom.banner.hidden = false;
      this.dom.banner.textContent = `Unknown scenario "${initialUrl.unknownSceneId}" requested in URL. Showing "${getScenario(initialUrl.scenarioId)?.title ?? initialUrl.scenarioId}" instead.`;
    }

    this.chrome = new WorkbenchChrome({
      dom: this.dom,
      onViewportResizeNeeded: () => this.resizeViewport(),
      onLowerTabChanged: (tab, syncUrl) => {
        if (tab === "charts") {
          requestAnimationFrame(() => this.panels.drawCharts());
        }
        this.session.setActiveLowerTab(tab, syncUrl);
      },
    });

    this.viewport = new ViewportRenderer({
      THREE,
      canvas: this.dom.canvas,
      RoundedBoxGeometry,
      RoomEnvironment,
      mode: initialUrl.mode,
      overlays: {
        bodyAxes: false,
        wireframe: false,
        showWater: true,
        showJoints: true,
        grid: true,
        sleepingState: true,
        selectionHighlight: true,
      },
      onPickBody: (hit) => this.panels.handlePickBody(hit),
      onDragStart: (hit) => this.panels.handleDragStart(hit),
      onDragMove: (pt) => this.panels.handleDragMove(pt),
      onDragEnd: () => this.panels.endDrag(),
      onCanvasClickPoint: (pt, hit) =>
        this.panels.handleCanvasClickPoint(pt, hit),
      onVisibilityChange: (visible) => this.playback.setVisible(visible),
      onCameraDirty: () => this.playback.markDirty(),
    });

    this.playback = new PlaybackLoop({
      dom: this.dom,
      viewport: this.viewport,
      getRunner: () => this.session.getRunner(),
      getSelectedBodyId: () => this.session.getSelectedBodyId(),
      getFollowBodyId: () => this.session.getFollowBodyId(),
      renderAllUi: () => this.renderAllUi(),
    });

    this.session = new ScenarioSession({
      dom: this.dom,
      loaded,
      initialUrl,
      viewport: this.viewport,
      getPauseOnFailure: () => this.playback.getPauseOnFailure(),
      setPaused: (on) => this.playback.setPaused(on),
      markDirty: () => this.playback.markDirty(),
      clearDirty: () => this.playback.clearDirty(),
      onBeforeLoad: () => {
        this.playback.resetAccumulator();
        const wasPaused = this.playback.isPaused();
        this.playback.clearRewindState();
        this.repro.clearStatus();
        return { wasPaused };
      },
      onActiveScenarioChanged: (scenarioId) =>
        this.panels.setActiveScenario(scenarioId),
      onSelectedBodyChanged: (bodyId) => this.panels.setSelectedBody(bodyId),
      onRefreshBodyInspector: () => this.panels.refreshBodyInspector(),
      onScenarioHydrated: (scenario, params) =>
        this.panels.resetForScenario(scenario, params),
      onRenderModeChanged: (mode) => this.panels.updateModeButtons(mode),
      renderAllUi: () => this.renderAllUi(),
    });

    this.repro = new ReproWorkflow({
      loaded,
      viewport: this.viewport,
      getRunner: () => this.session.getRunner(),
      getSelectedBodyId: () => this.session.getSelectedBodyId(),
      getActiveCameraId: () => this.session.getActiveCameraId(),
      clearRewindState: () => this.playback.clearRewindState(),
      adoptReplayedRunner: (args) => this.session.adoptReplayedRunner(args),
      loadScenario: (scenarioId, opts) =>
        this.session.loadScenario(scenarioId, opts),
      renderAllUi: () => this.renderAllUi(),
    });

    this.panels = new WorkbenchPanelPresenter({
      dom: this.dom,
      allScenarios: this.session.getAllScenarios(),
      getRunner: () => this.session.getRunner(),
      getActiveScenario: () => this.session.getActiveScenario(),
      getFollowBodyId: () => this.session.getFollowBodyId(),
      getRewindStep: () => this.playback.getRewindStep(),
      onSelectScenario: (id) => {
        this.chrome.closeDrawers();
        this.loadScenario(id);
      },
      onSelectBody: (id) => this.setSelectedBody(id),
      onFollowToggle: (id) =>
        this.setFollowBody(this.session.getFollowBodyId() === id ? null : id),
      onInteractionModeChanged: (mode) =>
        this.viewport.setInteractionMode(mode),
      onActionMutated: (opts) => this.handleActionMutated(opts),
      onScenarioParamChange: (key, value) => {
        this.session.setParamOverride(key, value);
        const active = this.session.getActiveScenario();
        this.loadScenario(active.id, {
          presetId: this.dom.presetSelect.value,
          seed: Number(this.dom.seedInput.value) || active.defaultSeed,
          params: this.session.getParamOverrides(),
        });
      },
      onReplayActions: () => this.playback.replayRecordedActions(),
      onClearActions: () => {
        const active = this.session.getActiveScenario();
        this.loadScenario(active.id, {
          presetId: this.dom.presetSelect.value,
          seed: Number(this.dom.seedInput.value) || active.defaultSeed,
          params: this.session.getParamOverrides(),
        });
      },
      onTogglePauseOnFail: (enabled) => this.setPauseOnFailure(enabled),
      onRewindTo: (step) => this.rewindTo(step),
      onResumeReplayFromRewind: () => this.resumeFromRewind(),
      onReturnToLive: () => this.exitVisualRewind(true),
      onExportReproJson: () => this.downloadReproJson(),
      buildReproUrl: () => this.buildReproUrl(),
      onImportReproInput: (text) => this.importReproText(text),
      onBeforePanelRefresh: () => this.session.validateFollowBodyExists(),
      renderAllUi: () => this.renderAllUi(),
    });
  }

  registerCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  startInitialLoad(initialUrl: ExamplesUrlState): void {
    this.panels.updateModeButtons(initialUrl.mode);
    this.chrome.setLowerTab(initialUrl.tab, false);
    this.repro.loadInitialUrl(initialUrl);
    this.playback.startLoop();
  }

  resizeViewport(): void {
    this.viewport.resize(
      this.dom.canvas.clientWidth || 720,
      this.dom.canvas.clientHeight || 420,
    );
    this.playback.markDirty();
  }

  loadScenario(scenarioId: string, opts: LoadScenarioOptions = {}): void {
    this.session.loadScenario(scenarioId, opts);
  }

  setMode(mode: RenderMode, syncUrl = true): void {
    this.viewport.setMode(mode);
    this.panels.updateModeButtons(mode);
    const renderMs = this.viewport.render(1.0);
    this.session.getRunner()?.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
    if (syncUrl) this.syncUrlState();
  }

  getMode(): RenderMode {
    return this.viewport.getMode();
  }

  setPaused(on: boolean): void {
    this.playback.setPaused(on);
  }

  togglePaused(): void {
    this.playback.togglePaused();
  }

  isPaused(): boolean {
    return this.playback.isPaused();
  }

  stepManual(count: number): void {
    this.playback.stepManual(count);
  }

  stepTo(targetStep: number) {
    return this.playback.stepTo(targetStep);
  }

  setSpeedMultiplier(val: number): void {
    this.playback.setSpeedMultiplier(val);
  }

  selectCameraPreset(cameraId: string): void {
    this.session.selectCameraPreset(cameraId);
  }

  setOverlays(partial: Partial<ViewportOverlays>): void {
    this.session.setOverlays(partial);
  }

  setDiagnosticOverlay(key: DiagnosticOverlayKey, enabled: boolean): void {
    this.session.setDiagnosticOverlay(key, enabled);
  }

  setDiagnosticsEnabled(enabled: boolean): void {
    this.session.setDiagnosticsEnabled(enabled);
  }

  getDiagnosticsSnapshot(): DiagnosticSnapshot | null {
    return this.session.getDiagnosticsSnapshot();
  }

  setPauseOnFailure(enabled: boolean): void {
    this.playback.setPauseOnFailure(enabled);
  }

  getFirstFailure(): FirstFailureRecord | null {
    return this.session.getFirstFailure();
  }

  enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): StepInputAction | null {
    return this.session.enqueueAction(action);
  }

  rewindTo(step: number): boolean {
    return this.playback.rewindTo(step);
  }

  exitVisualRewind(rerender = true): void {
    this.playback.exitVisualRewind(rerender);
  }

  resumeFromRewind(): void {
    this.playback.resumeFromRewind();
  }

  getRewindState() {
    return this.playback.getRewindState();
  }

  exportReproReport(): ReproReportV1 | null {
    return this.repro.exportReproReport();
  }

  buildReproUrl() {
    return this.repro.buildReproUrl();
  }

  downloadReproJson(): void {
    this.repro.downloadReproJson();
  }

  importReproText(text: string): { ok: boolean; error?: string } {
    return this.repro.importReproText(text);
  }

  importReproReport(
    reportInput: ReproReportV1 | unknown,
  ): { ok: boolean; error?: string; verification?: ReproVerificationResult } {
    return this.repro.importReproReport(reportInput);
  }

  getReproVerification(): ReproVerificationResult | null {
    return this.repro.getReproVerification();
  }

  setSelectedBody(bodyId: number | null, syncUrl = true): void {
    this.session.setSelectedBody(bodyId, syncUrl);
  }

  setFollowBody(bodyId: number | null): void {
    this.session.setFollowBody(bodyId);
  }

  toggleFollowSelected(): void {
    this.session.toggleFollowSelected();
  }

  buildShareUrl(): string {
    return this.session.buildShareUrl();
  }

  syncUrlState(): void {
    this.session.syncUrlState();
  }

  renderAllUi(): void {
    const runner = this.session.getRunner();
    if (!runner) return;
    this.panels.renderAllUi({
      runner,
      rewindStep: this.playback.getRewindStep(),
      pauseOnFail: this.playback.getPauseOnFailure(),
      reproVerification: this.repro.getReproVerification(),
      reproImportError: this.repro.getReproImportError(),
    });
  }

  endDrag(): void {
    this.panels.endDrag();
  }

  getActiveScenario(): ScenarioDefinition {
    return this.session.getActiveScenario();
  }

  getAllScenarios(): ScenarioDefinition[] {
    return this.session.getAllScenarios();
  }

  getRunner(): ScenarioRunner | null {
    return this.session.getRunner();
  }

  getSelectedBodyId(): number | null {
    return this.session.getSelectedBodyId();
  }

  getCurrentPresetId(): string {
    return this.session.getCurrentPresetId();
  }

  getCurrentSeed(): number {
    return this.session.getCurrentSeed();
  }

  getParamOverrides(): Record<string, ParameterValue> {
    return this.session.getParamOverrides();
  }

  getResourceCounts(): TrackedResourceCounts {
    return this.viewport.getTrackedResourceCounts();
  }

  dispose(): void {
    this.playback.stop();
    while (this.cleanups.length > 0) {
      const cleanup = this.cleanups.pop();
      cleanup?.();
    }
    this.viewport.dispose();
    this.session.dispose();
  }

  private handleActionMutated(opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }): void {
    if (opts?.resumeIfPaused) {
      this.setPaused(false);
    }
    const runner = this.session.getRunner();
    if (opts?.flush && runner) {
      const renderMs = this.viewport.render(1.0);
      runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    }
    this.playback.markDirty();
    this.renderAllUi();
  }
}
