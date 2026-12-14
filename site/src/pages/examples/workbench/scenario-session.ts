import type {
  RenderMode,
  ViewportOverlays,
  ViewportRenderer,
} from "../../../renderer/viewport-renderer.js";
import type { LoadedEngineResult } from "../../../runner/engine-loader.js";
import type {
  ReproReportV1,
  ReproVerificationResult,
} from "../../../runner/repro-report.js";
import type { DiagnosticSnapshot } from "../../../runner/rewind-buffer.js";
import {
  ScenarioRunner,
  type FirstFailureRecord,
} from "../../../runner/scenario-runner.js";
import { getScenario, listScenarios } from "../../../scenarios/registry.js";
import type {
  ParameterValue,
  ScenarioDefinition,
  StepInputAction,
} from "../../../scenarios/types.js";
import {
  buildExamplesSearchParams,
  writeExamplesUrlState,
  type ExamplesUrlState,
  type LowerPanelTab,
} from "../../../shell/url-state.js";
import type { ExamplesDom } from "../dom.js";

export interface LoadScenarioOptions {
  presetId?: string;
  seed?: number;
  autoSteps?: number;
  cameraId?: string;
  bodyId?: number | null;
  params?: Record<string, ParameterValue>;
  preservePaused?: boolean;
}

export type DiagnosticOverlayKey =
  | "contacts"
  | "islands"
  | "bvhBounds"
  | "inertiaAxes"
  | "submergedVolumes"
  | "aerodynamics";

export interface AdoptReplayedRunnerArgs {
  report: ReproReportV1;
  scenario: ScenarioDefinition;
  verification: ReproVerificationResult;
  replayedRunner: ScenarioRunner;
}

export interface ScenarioSessionOptions {
  dom: ExamplesDom;
  loaded: LoadedEngineResult;
  initialUrl: ExamplesUrlState;
  viewport: ViewportRenderer;
  getPauseOnFailure: () => boolean;
  setPaused: (on: boolean) => void;
  markDirty: () => void;
  clearDirty: () => void;
  onBeforeLoad: () => { wasPaused: boolean };
  onActiveScenarioChanged: (scenarioId: string) => void;
  onSelectedBodyChanged: (bodyId: number | null) => void;
  onRefreshBodyInspector: () => void;
  onScenarioHydrated: (
    scenario: ScenarioDefinition,
    params: Record<string, ParameterValue>,
  ) => void;
  onRenderModeChanged: (mode: RenderMode) => void;
  renderAllUi: () => void;
}

export class ScenarioSession {
  private readonly dom: ExamplesDom;
  private readonly loaded: LoadedEngineResult;
  private readonly viewport: ViewportRenderer;
  private readonly getPauseOnFailure: () => boolean;
  private readonly setPaused: (on: boolean) => void;
  private readonly markDirty: () => void;
  private readonly clearDirty: () => void;
  private readonly onBeforeLoad: () => { wasPaused: boolean };
  private readonly onActiveScenarioChanged: (scenarioId: string) => void;
  private readonly onSelectedBodyChanged: (bodyId: number | null) => void;
  private readonly onRefreshBodyInspector: () => void;
  private readonly onScenarioHydrated: (
    scenario: ScenarioDefinition,
    params: Record<string, ParameterValue>,
  ) => void;
  private readonly onRenderModeChanged: (mode: RenderMode) => void;
  private readonly renderAllUi: () => void;

  private readonly allScenarios: ScenarioDefinition[];
  private activeScenario: ScenarioDefinition;
  private activeCameraId: string;
  private activeLowerTab: LowerPanelTab;
  private selectedBodyId: number | null;
  private followBodyId: number | null = null;
  private paramOverrides: Record<string, ParameterValue>;
  private diagnosticsExplicitlyPinned = false;
  private runner: ScenarioRunner | null = null;

  constructor(options: ScenarioSessionOptions) {
    this.dom = options.dom;
    this.loaded = options.loaded;
    this.viewport = options.viewport;
    this.getPauseOnFailure = options.getPauseOnFailure;
    this.setPaused = options.setPaused;
    this.markDirty = options.markDirty;
    this.clearDirty = options.clearDirty;
    this.onBeforeLoad = options.onBeforeLoad;
    this.onActiveScenarioChanged = options.onActiveScenarioChanged;
    this.onSelectedBodyChanged = options.onSelectedBodyChanged;
    this.onRefreshBodyInspector = options.onRefreshBodyInspector;
    this.onScenarioHydrated = options.onScenarioHydrated;
    this.onRenderModeChanged = options.onRenderModeChanged;
    this.renderAllUi = options.renderAllUi;

    const { initialUrl } = options;
    this.allScenarios = listScenarios();
    this.activeScenario =
      getScenario(initialUrl.scenarioId) ?? this.allScenarios[0];
    this.activeCameraId = initialUrl.camera ?? this.activeScenario.camera.id;
    this.activeLowerTab = initialUrl.tab;
    this.selectedBodyId = initialUrl.body ?? null;
    this.paramOverrides = { ...(initialUrl.params ?? {}) };
  }

  loadScenario(scenarioId: string, opts: LoadScenarioOptions = {}): void {
    const scenario = getScenario(scenarioId);
    if (!scenario) return;

    const { wasPaused } = this.onBeforeLoad();
    this.diagnosticsExplicitlyPinned = false;
    this.activeScenario = scenario;
    this.onActiveScenarioChanged(scenario.id);
    this.populatePresets(scenario, opts.presetId);
    const chosenPresetId = this.dom.presetSelect.value;
    const presetObj =
      scenario.presets.find((p) => p.id === chosenPresetId) ??
      scenario.presets[0];
    const seed = opts.seed ?? presetObj.seed;
    this.dom.seedInput.value = String(seed);
    this.paramOverrides = opts.params ? { ...opts.params } : {};

    this.dom.titleEl.textContent = scenario.title;
    this.dom.summaryEl.textContent = scenario.summary;

    if (this.runner) {
      this.runner.dispose();
      this.runner = null;
    }

    const defOv = scenario.defaultOverlays;
    const initialDiag = Boolean(
      defOv?.contacts ||
        defOv?.islands ||
        defOv?.bvhBounds ||
        defOv?.inertiaAxes ||
        defOv?.submergedVolumes ||
        defOv?.aerodynamics,
    );

    this.runner = new ScenarioRunner(this.loaded.engine, scenario, {
      presetId: chosenPresetId,
      seed,
      params:
        Object.keys(this.paramOverrides).length > 0
          ? this.paramOverrides
          : undefined,
      captureEvents: true,
      pauseOnFirstFailure: this.getPauseOnFailure(),
      enableDiagnostics: initialDiag,
      historyCapacity: 600,
    });
    this.runner.init();

    // Sync default overlays per scenario (all 6 diagnostic overlays default false)
    if (this.dom.axesCheck) {
      this.dom.axesCheck.checked = Boolean(defOv?.bodyAxes ?? false);
    }
    if (this.dom.jointsCheck) {
      this.dom.jointsCheck.checked = defOv?.jointAnchors ?? true;
    }
    if (this.dom.waterCheck) {
      this.dom.waterCheck.checked = defOv?.waterPlane ?? true;
    }
    if (this.dom.sleepTintCheck) {
      this.dom.sleepTintCheck.checked = defOv?.sleepingState ?? true;
    }
    if (this.dom.ovContactsCheck) {
      this.dom.ovContactsCheck.checked = Boolean(defOv?.contacts ?? false);
    }
    if (this.dom.ovIslandsCheck) {
      this.dom.ovIslandsCheck.checked = Boolean(defOv?.islands ?? false);
    }
    if (this.dom.ovBvhCheck) {
      this.dom.ovBvhCheck.checked = Boolean(defOv?.bvhBounds ?? false);
    }
    if (this.dom.ovInertiaCheck) {
      this.dom.ovInertiaCheck.checked = Boolean(defOv?.inertiaAxes ?? false);
    }
    if (this.dom.ovBuoyancyCheck) {
      this.dom.ovBuoyancyCheck.checked = Boolean(
        defOv?.submergedVolumes ?? false,
      );
    }
    if (this.dom.ovAeroCheck) {
      this.dom.ovAeroCheck.checked = Boolean(defOv?.aerodynamics ?? false);
    }

    this.viewport.setOverlays({
      bodyAxes: this.dom.axesCheck?.checked ?? false,
      wireframe: this.dom.wireCheck?.checked ?? false,
      showJoints: this.dom.jointsCheck?.checked ?? true,
      showWater: this.dom.waterCheck?.checked ?? true,
      sleepingState: this.dom.sleepTintCheck?.checked ?? true,
      grid: this.dom.gridCheck?.checked ?? true,
      queryHits: Boolean(defOv?.queryHits ?? false),
      contacts: this.dom.ovContactsCheck?.checked ?? false,
      islands: this.dom.ovIslandsCheck?.checked ?? false,
      bvhBounds: this.dom.ovBvhCheck?.checked ?? false,
      inertiaAxes: this.dom.ovInertiaCheck?.checked ?? false,
      submergedVolumes: this.dom.ovBuoyancyCheck?.checked ?? false,
      aerodynamics: this.dom.ovAeroCheck?.checked ?? false,
    });

    this.viewport.setScenario(this.runner);
    this.populateCameraPresets(scenario, opts.cameraId);
    this.viewport.resize(
      this.dom.canvas.clientWidth || 720,
      this.dom.canvas.clientHeight || 420,
    );

    this.setFollowBody(null);
    this.setSelectedBody(opts.bodyId ?? null, false);

    this.onScenarioHydrated(scenario, this.runner.getConfig().params);

    if (opts.autoSteps !== undefined && opts.autoSteps > 0) {
      this.runner.stepMany(opts.autoSteps);
      this.setPaused(true);
    } else if (opts.preservePaused) {
      this.setPaused(wasPaused);
    } else {
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      this.setPaused(reducedMotion);
    }

    const renderMs = this.viewport.render(1.0);
    this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
    this.clearDirty();
    this.syncUrlState();
  }

  adoptReplayedRunner(args: AdoptReplayedRunnerArgs): void {
    const { report, scenario, verification, replayedRunner } = args;
    if (this.runner) {
      this.runner.dispose();
    }
    this.runner = replayedRunner;
    this.diagnosticsExplicitlyPinned = report.settings.diagnosticsEnabled;

    this.activeScenario = scenario;
    this.onActiveScenarioChanged(scenario.id);
    this.populatePresets(scenario, report.scenario.presetId);
    this.dom.seedInput.value = String(report.seed);
    this.paramOverrides = { ...report.settings.params };
    this.dom.titleEl.textContent = scenario.title;
    this.dom.summaryEl.textContent = scenario.summary;

    if (report.renderMode) {
      this.viewport.setMode(report.renderMode);
      this.onRenderModeChanged(report.renderMode);
    }

    this.viewport.setScenario(this.runner);
    this.populateCameraPresets(scenario, report.cameraPresetId);
    this.viewport.resize(
      this.dom.canvas.clientWidth || 720,
      this.dom.canvas.clientHeight || 420,
    );

    this.setFollowBody(null);
    this.setSelectedBody(
      report.selectedBodyId ??
        verification.runnerSummary.firstFailure?.affectedBodyIds[0] ??
        null,
      false,
    );

    this.onScenarioHydrated(scenario, this.runner.getConfig().params);

    this.setPaused(true);
    const renderMs = this.viewport.render(1.0);
    this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.clearDirty();
    this.renderAllUi();
  }

  selectCameraPreset(cameraId: string): void {
    const presets = this.activeScenario.cameraPresets?.length
      ? this.activeScenario.cameraPresets
      : [this.activeScenario.camera];
    const found = presets.find((c) => c.id === cameraId);
    if (found) {
      this.activeCameraId = found.id;
      this.setFollowBody(null);
      this.viewport.setCameraPreset(found);
      this.markDirty();
      this.syncUrlState();
    }
  }

  setOverlays(partial: Partial<ViewportOverlays>): void {
    this.viewport.setOverlays(partial);
    this.markDirty();
  }

  setDiagnosticOverlay(key: DiagnosticOverlayKey, enabled: boolean): void {
    const ov = this.viewport.getOverlays();
    const nextOverlays: Partial<ViewportOverlays> = { [key]: enabled };
    const anyActive =
      (key === "contacts" ? enabled : ov.contacts) ||
      (key === "islands" ? enabled : ov.islands) ||
      (key === "bvhBounds" ? enabled : ov.bvhBounds) ||
      (key === "inertiaAxes" ? enabled : ov.inertiaAxes) ||
      (key === "submergedVolumes" ? enabled : ov.submergedVolumes) ||
      (key === "aerodynamics" ? enabled : ov.aerodynamics);

    if (anyActive) {
      this.runner?.setDiagnosticsEnabled(true);
    } else if (!this.diagnosticsExplicitlyPinned) {
      this.runner?.setDiagnosticsEnabled(false);
    }
    this.viewport.setOverlays(nextOverlays);
    this.viewport.render(1.0);
    this.clearDirty();
    this.renderAllUi();
  }

  setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnosticsExplicitlyPinned = enabled;
    this.runner?.setDiagnosticsEnabled(enabled);
    this.viewport.render(1.0);
    this.renderAllUi();
  }

  getDiagnosticsSnapshot(): DiagnosticSnapshot | null {
    return this.runner?.getDiagnosticsSnapshot() ?? null;
  }

  setSelectedBody(bodyId: number | null, syncUrl = true): void {
    this.selectedBodyId = bodyId;
    this.viewport.setSelectedBody(bodyId);
    this.onSelectedBodyChanged(bodyId);
    if (bodyId === null && this.followBodyId !== null) {
      this.setFollowBody(null);
    }
    this.markDirty();
    if (syncUrl) this.syncUrlState();
  }

  setFollowBody(bodyId: number | null): void {
    this.followBodyId = bodyId;
    this.viewport.setFollowBody(bodyId);
    this.dom.followBtn?.setAttribute("aria-pressed", String(bodyId !== null));
    if (this.dom.followBtn) {
      this.dom.followBtn.textContent =
        bodyId !== null ? `Following #${bodyId}` : "Follow";
    }
    this.markDirty();
  }

  toggleFollowSelected(): void {
    if (this.followBodyId !== null) {
      this.setFollowBody(null);
    } else if (this.selectedBodyId !== null) {
      this.setFollowBody(this.selectedBodyId);
    }
    this.onRefreshBodyInspector();
  }

  validateFollowBodyExists(): void {
    if (
      this.followBodyId !== null &&
      this.runner &&
      !this.runner.inspectBody(this.followBodyId)
    ) {
      this.setFollowBody(null);
    }
  }

  setActiveLowerTab(tab: LowerPanelTab, syncUrl: boolean): void {
    this.activeLowerTab = tab;
    if (syncUrl) this.syncUrlState();
  }

  setParamOverride(key: string, value: ParameterValue): void {
    this.paramOverrides = { ...this.paramOverrides, [key]: value };
  }

  buildShareUrl(): string {
    const qs = buildExamplesSearchParams({
      scenarioId: this.activeScenario.id,
      presetId: this.dom.presetSelect.value,
      seed: Number(this.dom.seedInput.value) || this.activeScenario.defaultSeed,
      mode: this.viewport.getMode(),
      camera: this.activeCameraId,
      tab: this.activeLowerTab,
      body: this.selectedBodyId,
      params:
        Object.keys(this.paramOverrides).length > 0
          ? this.paramOverrides
          : undefined,
    });
    return new URL(qs, window.location.href).href;
  }

  syncUrlState(): void {
    writeExamplesUrlState({
      scenarioId: this.activeScenario.id,
      presetId: this.dom.presetSelect.value,
      seed: Number(this.dom.seedInput.value) || this.activeScenario.defaultSeed,
      mode: this.viewport.getMode(),
      camera: this.activeCameraId,
      tab: this.activeLowerTab,
      body: this.selectedBodyId,
      params:
        Object.keys(this.paramOverrides).length > 0
          ? this.paramOverrides
          : undefined,
    });
  }

  getActiveScenario(): ScenarioDefinition {
    return this.activeScenario;
  }

  getAllScenarios(): ScenarioDefinition[] {
    return this.allScenarios;
  }

  getRunner(): ScenarioRunner | null {
    return this.runner;
  }

  getSelectedBodyId(): number | null {
    return this.selectedBodyId;
  }

  getFollowBodyId(): number | null {
    return this.followBodyId;
  }

  getActiveCameraId(): string {
    return this.activeCameraId;
  }

  getCurrentPresetId(): string {
    return this.runner?.getConfig().presetId ?? this.dom.presetSelect.value;
  }

  getCurrentSeed(): number {
    return this.runner?.getConfig().seed ?? Number(this.dom.seedInput.value);
  }

  getParamOverrides(): Record<string, ParameterValue> {
    return this.paramOverrides;
  }

  enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): StepInputAction | null {
    if (!this.runner) return null;
    const scheduled = this.runner.enqueueAction(action);
    this.renderAllUi();
    return scheduled;
  }

  getFirstFailure(): FirstFailureRecord | null {
    return this.runner?.getFirstFailure() ?? null;
  }

  dispose(): void {
    this.runner?.dispose();
    this.runner = null;
  }

  private populatePresets(
    scenario: ScenarioDefinition,
    selectedId?: string,
  ): void {
    this.dom.presetSelect.innerHTML = "";
    for (const p of scenario.presets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.isReference ? `${p.label} ★` : p.label;
      this.dom.presetSelect.append(opt);
    }
    const valid = scenario.presets.some((p) => p.id === selectedId)
      ? selectedId!
      : scenario.referencePresetId;
    this.dom.presetSelect.value = valid;
  }

  private populateCameraPresets(
    scenario: ScenarioDefinition,
    preferredId?: string,
  ): void {
    if (!this.dom.cameraSelect) return;
    const presets = scenario.cameraPresets?.length
      ? scenario.cameraPresets
      : [scenario.camera];
    this.dom.cameraSelect.innerHTML = "";
    for (const cam of presets) {
      const opt = document.createElement("option");
      opt.value = cam.id;
      opt.textContent = cam.label;
      this.dom.cameraSelect.append(opt);
    }
    const chosen = presets.find((c) => c.id === preferredId) ?? presets[0];
    this.dom.cameraSelect.value = chosen.id;
    this.activeCameraId = chosen.id;
    this.viewport.setCameraPreset(chosen);
  }
}
