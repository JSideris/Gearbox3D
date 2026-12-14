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
import { ScenarioRunner } from "../../runner/scenario-runner.js";
import { getScenario, listScenarios } from "../../scenarios/registry.js";
import type {
  ParameterValue,
  ScenarioDefinition,
} from "../../scenarios/types.js";
import {
  buildExamplesSearchParams,
  writeExamplesUrlState,
  type ExamplesUrlState,
  type LowerPanelTab,
} from "../../shell/url-state.js";
import { ChartsPanel } from "../../ui/charts-panel.js";
import { EventsPanel } from "../../ui/events-panel.js";
import { BodyInspectorPanel } from "../../ui/inspector.js";
import { ViewportManipulator } from "../../ui/manipulator.js";
import { ScenarioSidebar } from "../../ui/sidebar.js";
import { SourcePanel } from "../../ui/source-panel.js";
import { TimelinePanel } from "../../ui/timeline-panel.js";
import { WorldControlsPanel } from "../../ui/world-controls.js";
import { WorkbenchChrome, type ExamplesDom } from "./dom.js";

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

export interface LoadScenarioOptions {
  presetId?: string;
  seed?: number;
  autoSteps?: number;
  cameraId?: string;
  bodyId?: number | null;
  params?: Record<string, ParameterValue>;
  preservePaused?: boolean;
}

export interface ExamplesWorkbenchOptions {
  dom: ExamplesDom;
  loaded: LoadedEngineResult;
  initialUrl: ExamplesUrlState;
}

export class ExamplesWorkbench {
  public readonly chrome: WorkbenchChrome;

  private readonly dom: ExamplesDom;
  private readonly loaded: LoadedEngineResult;
  private readonly allScenarios: ScenarioDefinition[];
  private readonly sidebar: ScenarioSidebar;
  private readonly chartsPanel: ChartsPanel;
  private readonly sourcePanel: SourcePanel;
  private readonly timelinePanel: TimelinePanel;
  private readonly eventsPanel: EventsPanel;
  private readonly manipulator: ViewportManipulator;
  private readonly bodyInspector: BodyInspectorPanel;
  private readonly worldControls: WorldControlsPanel;
  private readonly viewport: ViewportRenderer;
  private readonly cleanups: Array<() => void> = [];

  private runner: ScenarioRunner | null = null;
  private activeScenario: ScenarioDefinition;
  private activeCameraId: string;
  private activeLowerTab: LowerPanelTab;
  private selectedBodyId: number | null;
  private followBodyId: number | null = null;
  private paramOverrides: Record<string, ParameterValue>;
  private speedMultiplier = 1;
  private paused = false;
  private dirty = true;
  private visible = true;
  private rafId = 0;
  private lastRenderUi = 0;
  private elapsed = 0;

  constructor(options: ExamplesWorkbenchOptions) {
    this.dom = options.dom;
    this.loaded = options.loaded;
    const { initialUrl } = options;
    const { runtime } = this.loaded;

    this.allScenarios = listScenarios();
    this.activeScenario =
      getScenario(initialUrl.scenarioId) ?? this.allScenarios[0];
    this.activeCameraId = initialUrl.camera ?? this.activeScenario.camera.id;
    this.activeLowerTab = initialUrl.tab;
    this.selectedBodyId = initialUrl.body ?? null;
    this.paramOverrides = { ...(initialUrl.params ?? {}) };

    this.dom.runtimeBadge.textContent = `${runtime.actualMode.toUpperCase()} · ${runtime.crossOriginIsolated ? "COI" : "Standard"}`;

    if (initialUrl.unknownSceneId && this.dom.banner) {
      this.dom.banner.hidden = false;
      this.dom.banner.textContent = `Unknown scenario "${initialUrl.unknownSceneId}" requested in URL. Showing "${getScenario(initialUrl.scenarioId)?.title ?? initialUrl.scenarioId}" instead.`;
    }

    this.chrome = new WorkbenchChrome({
      dom: this.dom,
      onViewportResizeNeeded: () => this.resizeViewport(),
      onLowerTabChanged: (tab, syncUrl) => {
        this.activeLowerTab = tab;
        if (tab === "charts") {
          requestAnimationFrame(() => this.chartsPanel.draw());
        }
        if (syncUrl) this.syncUrlState();
      },
    });

    // --- UI Sub-Panels ---
    this.sidebar = new ScenarioSidebar({
      scenarios: this.allScenarios,
      searchInput: this.dom.searchInput,
      categoryContainer: this.dom.categoriesEl,
      listContainer: this.dom.scenarioListEl,
      sceneSelect: this.dom.sceneSelect,
      onSelectScenario: (id) => {
        if (this.dom.banner) this.dom.banner.hidden = true;
        this.chrome.closeDrawers();
        this.loadScenario(id);
      },
    });

    this.chartsPanel = new ChartsPanel({
      container: this.dom.chartsTabEl,
      onUnpinMetric: (key) => {
        this.runner?.unpinBodyMetric(key);
        this.renderAllUi();
      },
      onExportCsv: () => {
        if (!this.runner) return;
        this.runner
          .getTelemetry()
          .downloadCsv(
            `${this.activeScenario.id}-step-${this.runner.getStep()}.csv`,
          );
      },
    });

    this.sourcePanel = new SourcePanel(this.dom.sourceTabEl);

    this.timelinePanel = new TimelinePanel({
      container: this.dom.timelineTabEl,
      onReplayActions: () => {
        if (!this.runner) return;
        const recorded = this.runner.getActions();
        const targetStep = this.runner.getStep();
        this.setPaused(true);
        this.runner.replayActions(recorded, targetStep);
        this.viewport.setScenario(this.runner);
        this.viewport.setSelectedBody(this.selectedBodyId);
        this.viewport.setFollowBody(this.followBodyId);
        const renderMs = this.viewport.render(1.0);
        this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
        this.renderAllUi();
      },
      onClearActions: () => {
        this.loadScenario(this.activeScenario.id, {
          presetId: this.dom.presetSelect.value,
          seed: Number(this.dom.seedInput.value) || this.activeScenario.defaultSeed,
          params: this.paramOverrides,
        });
      },
    });

    this.eventsPanel = new EventsPanel(this.dom.eventsTabEl);

    this.manipulator = new ViewportManipulator({
      toolButtons: this.dom.toolButtons,
      strengthInput: this.dom.toolStrengthInput,
      spawnShapeSelect: this.dom.spawnShapeSelect,
      spawnNowBtn: this.dom.spawnNowBtn,
      getRunner: () => this.runner,
      onModeChanged: (mode) => this.viewport.setInteractionMode(mode),
      onSelectBody: (id) => this.setSelectedBody(id),
      onActionMutated: (opts) => this.handleActionMutated(opts),
    });

    this.bodyInspector = new BodyInspectorPanel({
      container: this.dom.bodyInspEl,
      getRunner: () => this.runner,
      onSelectBody: (id) => this.setSelectedBody(id),
      onFollowToggle: (id) => {
        this.setFollowBody(this.followBodyId === id ? null : id);
      },
      isFollowingBody: (id) => this.followBodyId === id,
      onPinMetric: (bodyId, quantity) => {
        this.runner?.pinBodyMetric(bodyId, quantity);
        this.renderAllUi();
      },
      onActionMutated: (opts) => this.handleActionMutated(opts),
    });

    this.worldControls = new WorldControlsPanel({
      container: this.dom.worldCtrlEl,
      getRunner: () => this.runner,
      onScenarioParamChange: (key, value) => {
        this.paramOverrides = { ...this.paramOverrides, [key]: value };
        this.loadScenario(this.activeScenario.id, {
          presetId: this.dom.presetSelect.value,
          seed:
            Number(this.dom.seedInput.value) || this.activeScenario.defaultSeed,
          params: this.paramOverrides,
        });
      },
      onActionMutated: (opts) => this.handleActionMutated(opts),
    });

    // --- Unified Three.js Viewport ---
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
      onPickBody: (hit) => this.manipulator.handlePickBody(hit),
      onDragStart: (hit) => this.manipulator.handleDragStart(hit),
      onDragMove: (pt) => this.manipulator.handleDragMove(pt),
      onDragEnd: () => this.manipulator.endDrag(),
      onCanvasClickPoint: (pt, hit) =>
        this.manipulator.handleCanvasClickPoint(pt, hit),
      onVisibilityChange: (v) => {
        this.visible = v;
      },
      onCameraDirty: () => {
        this.dirty = true;
      },
    });
  }

  registerCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  startInitialLoad(initialUrl: ExamplesUrlState): void {
    this.updateModeButtons(initialUrl.mode);
    this.chrome.setLowerTab(initialUrl.tab, false);
    this.loadScenario(initialUrl.scenarioId, {
      presetId: initialUrl.presetId,
      seed: initialUrl.seed,
      autoSteps: initialUrl.steps,
      cameraId: initialUrl.camera,
      bodyId: initialUrl.body,
      params: initialUrl.params,
    });
    this.startLoop();
  }

  resizeViewport(): void {
    this.viewport.resize(
      this.dom.canvas.clientWidth || 720,
      this.dom.canvas.clientHeight || 420,
    );
    this.dirty = true;
  }

  loadScenario(scenarioId: string, opts: LoadScenarioOptions = {}): void {
    const scenario = getScenario(scenarioId);
    if (!scenario) return;

    this.elapsed = 0;
    const wasPaused = this.paused;
    this.activeScenario = scenario;
    this.sidebar.setActiveScenario(scenario.id);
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

    this.runner = new ScenarioRunner(this.loaded.engine, scenario, {
      presetId: chosenPresetId,
      seed,
      params:
        Object.keys(this.paramOverrides).length > 0
          ? this.paramOverrides
          : undefined,
      captureEvents: true,
    });
    this.runner.init();

    // Sync default overlays per scenario
    const defOv = scenario.defaultOverlays;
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

    this.viewport.setOverlays({
      bodyAxes: this.dom.axesCheck?.checked ?? false,
      wireframe: this.dom.wireCheck?.checked ?? false,
      showJoints: this.dom.jointsCheck?.checked ?? true,
      showWater: this.dom.waterCheck?.checked ?? true,
      sleepingState: this.dom.sleepTintCheck?.checked ?? true,
      grid: this.dom.gridCheck?.checked ?? true,
    });

    this.viewport.setScenario(this.runner);
    this.populateCameraPresets(scenario, opts.cameraId);
    this.viewport.resize(
      this.dom.canvas.clientWidth || 720,
      this.dom.canvas.clientHeight || 420,
    );

    this.setFollowBody(null);
    this.setSelectedBody(opts.bodyId ?? null, false);

    this.chartsPanel.resetForScenario();
    this.sourcePanel.setScenario(scenario);
    this.timelinePanel.reset();
    this.eventsPanel.reset();
    this.worldControls.render(scenario, this.runner.getConfig().params);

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
    this.dirty = false;
    this.syncUrlState();
  }

  setMode(mode: RenderMode, syncUrl = true): void {
    this.viewport.setMode(mode);
    this.updateModeButtons(mode);
    const renderMs = this.viewport.render(1.0);
    this.runner?.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
    if (syncUrl) this.syncUrlState();
  }

  getMode(): RenderMode {
    return this.viewport.getMode();
  }

  setPaused(on: boolean): void {
    this.paused = on;
    this.dom.playBtn.textContent = on ? "Play" : "Pause";
    this.dom.playBtn.setAttribute("aria-pressed", String(!on));
    this.dom.statusEl.textContent = on ? "Paused" : "Live";
    this.dom.statusEl.classList.toggle("live", !on);
  }

  togglePaused(): void {
    this.setPaused(!this.paused);
  }

  isPaused(): boolean {
    return this.paused;
  }

  stepManual(count: number): void {
    if (!this.runner) return;
    this.setPaused(true);
    if (count === 1) this.runner.stepOnce();
    else this.runner.stepMany(count);
    const renderMs = this.viewport.render(1.0);
    this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
  }

  stepTo(targetStep: number) {
    if (!this.runner) {
      throw new Error("ScenarioRunner not initialized");
    }
    this.setPaused(true);
    if (this.runner.getStep() > targetStep) {
      this.runner.reset();
      this.viewport.setScenario(this.runner);
    }
    const remaining = targetStep - this.runner.getStep();
    if (remaining > 0) {
      this.runner.stepMany(remaining);
    }
    const renderMs = this.viewport.render(1.0);
    this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
    return {
      step: this.runner.getStep(),
      measurements: this.runner.getLatestMeasurements(),
      invariants: this.runner.getAllInvariants(),
      bodies: this.runner.getBodyStates(),
    };
  }

  setSpeedMultiplier(val: number): void {
    this.speedMultiplier = Number.isFinite(val) && val > 0 ? val : 1;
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
      this.dirty = true;
      this.syncUrlState();
    }
  }

  setOverlays(partial: Partial<ViewportOverlays>): void {
    this.viewport.setOverlays(partial);
    this.dirty = true;
  }

  setSelectedBody(bodyId: number | null, syncUrl = true): void {
    this.selectedBodyId = bodyId;
    this.viewport.setSelectedBody(bodyId);
    this.bodyInspector.setSelectedBody(bodyId);
    if (bodyId === null && this.followBodyId !== null) {
      this.setFollowBody(null);
    }
    this.dirty = true;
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
    this.dirty = true;
  }

  toggleFollowSelected(): void {
    if (this.followBodyId !== null) {
      this.setFollowBody(null);
    } else if (this.selectedBodyId !== null) {
      this.setFollowBody(this.selectedBodyId);
    }
    this.bodyInspector.refresh();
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

  renderAllUi(): void {
    if (!this.runner) return;
    const summary = this.runner.getTelemetry().getSummary();
    const latest = this.runner.getTelemetry().getLatest();
    const step = this.runner.getStep();
    const refValid = this.runner.isReferenceValid();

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

    const invariants = this.runner.getAllInvariants();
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

    // Check if followed body was removed
    if (
      this.followBodyId !== null &&
      !this.runner.inspectBody(this.followBodyId)
    ) {
      this.setFollowBody(null);
    }

    this.bodyInspector.refresh();
    this.chartsPanel.update(
      this.runner.getTelemetry().getSamples(),
      this.runner.getPinnedMetrics(),
    );
    this.timelinePanel.update(this.runner.getActions());
    this.eventsPanel.update(this.runner.getEvents());
  }

  endDrag(): void {
    this.manipulator.endDrag();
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

  getCurrentPresetId(): string {
    return this.runner?.getConfig().presetId ?? this.dom.presetSelect.value;
  }

  getCurrentSeed(): number {
    return this.runner?.getConfig().seed ?? Number(this.dom.seedInput.value);
  }

  getParamOverrides(): Record<string, ParameterValue> {
    return this.paramOverrides;
  }

  getResourceCounts(): TrackedResourceCounts {
    return this.viewport.getTrackedResourceCounts();
  }

  dispose(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    while (this.cleanups.length > 0) {
      const cleanup = this.cleanups.pop();
      cleanup?.();
    }
    this.viewport.dispose();
    this.runner?.dispose();
  }

  private handleActionMutated(opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }): void {
    if (opts?.resumeIfPaused) {
      this.setPaused(false);
    }
    if (opts?.flush && this.runner) {
      const renderMs = this.viewport.render(1.0);
      this.runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    }
    this.dirty = true;
    this.renderAllUi();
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

  private updateModeButtons(mode: RenderMode): void {
    for (const btn of this.dom.modeButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
    }
  }

  private startLoop(): void {
    let last = performance.now();

    const frame = (now: number): void => {
      const dtFrameMs = Math.max(0.1, now - last);
      if (this.visible && !this.paused && this.runner) {
        this.elapsed += Math.min(dtFrameMs / 1000, 0.1) * this.speedMultiplier;
        const dt = this.runner.getConfig().dt;
        let stepsThisFrame = 0;
        while (this.elapsed >= dt && stepsThisFrame < 8) {
          this.runner.stepOnce();
          this.elapsed -= dt;
          stepsThisFrame++;
          this.dirty = true;
        }
        if (stepsThisFrame >= 8 && this.elapsed > dt) {
          this.elapsed = 0;
        }
      }
      if (this.visible && this.dirty) {
        const renderMs = this.viewport.render(1.0);
        this.runner?.getTelemetry().recordRenderFrame(renderMs, dtFrameMs);
        this.dirty = false;
        if (now - this.lastRenderUi > 120) {
          this.renderAllUi();
          this.lastRenderUi = now;
        }
      }
      last = now;
      this.rafId = requestAnimationFrame(frame);
    };

    this.rafId = requestAnimationFrame(frame);
  }
}
