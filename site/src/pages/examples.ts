import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  ViewportRenderer,
  type RenderMode,
} from "../renderer/viewport-renderer.js";
import { loadBrowserEngine } from "../runner/engine-loader.js";
import { ScenarioRunner } from "../runner/scenario-runner.js";
import { getScenario, listScenarios } from "../scenarios/registry.js";
import type {
  ParameterValue,
  ScenarioDefinition,
} from "../scenarios/types.js";
import { initSiteNavigation } from "../shell/navigation.js";
import {
  buildExamplesSearchParams,
  parseExamplesUrlState,
  writeExamplesUrlState,
  type LowerPanelTab,
} from "../shell/url-state.js";
import { ChartsPanel } from "../ui/charts-panel.js";
import { EventsPanel } from "../ui/events-panel.js";
import { BodyInspectorPanel } from "../ui/inspector.js";
import { ViewportManipulator } from "../ui/manipulator.js";
import { ScenarioSidebar } from "../ui/sidebar.js";
import { SourcePanel } from "../ui/source-panel.js";
import { TimelinePanel } from "../ui/timeline-panel.js";
import { WorldControlsPanel } from "../ui/world-controls.js";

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

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

async function startExamples(): Promise<void> {
  const workbench = document.querySelector<HTMLElement>("#ex-workbench");
  const sidebarEl = document.querySelector<HTMLElement>("#ex-sidebar");
  const inspectorEl = document.querySelector<HTMLElement>("#ex-inspector");
  const backdropEl = document.querySelector<HTMLElement>("#ex-drawer-backdrop");
  const toggleSidebarBtn = document.querySelector<HTMLButtonElement>("#ex-toggle-sidebar");
  const toggleInspectorBtn = document.querySelector<HTMLButtonElement>("#ex-toggle-inspector");
  const closeSidebarBtn = document.querySelector<HTMLButtonElement>("#ex-close-sidebar");
  const closeInspectorBtn = document.querySelector<HTMLButtonElement>("#ex-close-inspector");
  const collapseInspectorBtn = document.querySelector<HTMLButtonElement>("#ex-collapse-inspector");

  const searchInput = document.querySelector<HTMLInputElement>("#ex-search");
  const categoriesEl = document.querySelector<HTMLElement>("#ex-categories");
  const scenarioListEl = document.querySelector<HTMLElement>("#ex-scenario-list");
  const sceneSelect = document.querySelector<HTMLSelectElement>("#ex-scene");

  const canvas = document.querySelector<HTMLCanvasElement>("#ex-canvas");
  const presetSelect = document.querySelector<HTMLSelectElement>("#ex-preset");
  const seedInput = document.querySelector<HTMLInputElement>("#ex-seed");
  const randomSeedBtn = document.querySelector<HTMLButtonElement>("#ex-randomize-seed");
  const cameraSelect = document.querySelector<HTMLSelectElement>("#ex-camera-preset");
  const copyLinkBtn = document.querySelector<HTMLButtonElement>("#ex-copy-link");

  const playBtn = document.querySelector<HTMLButtonElement>("#ex-play");
  const step1Btn = document.querySelector<HTMLButtonElement>("#ex-step1");
  const step10Btn = document.querySelector<HTMLButtonElement>("#ex-step10");
  const step100Btn = document.querySelector<HTMLButtonElement>("#ex-step100");
  const speedSelect = document.querySelector<HTMLSelectElement>("#ex-speed");
  const resetBtn = document.querySelector<HTMLButtonElement>("#ex-reset");

  const followBtn = document.querySelector<HTMLButtonElement>("#ex-follow");
  const fullscreenBtn = document.querySelector<HTMLButtonElement>("#ex-fullscreen");
  const exitFullscreenBtn = document.querySelector<HTMLButtonElement>("#ex-exit-fullscreen");

  const axesCheck = document.querySelector<HTMLInputElement>("#ex-axes");
  const wireCheck = document.querySelector<HTMLInputElement>("#ex-wireframe");
  const jointsCheck = document.querySelector<HTMLInputElement>("#ex-joints");
  const waterCheck = document.querySelector<HTMLInputElement>("#ex-water");
  const sleepTintCheck = document.querySelector<HTMLInputElement>("#ex-sleep-tint");
  const gridCheck = document.querySelector<HTMLInputElement>("#ex-grid");

  const banner = document.querySelector<HTMLElement>("#ex-banner");
  const titleEl = document.querySelector<HTMLElement>("#ex-title");
  const summaryEl = document.querySelector<HTMLElement>("#ex-summary");
  const refBadge = document.querySelector<HTMLElement>("#ex-ref-badge");
  const runtimeBadge = document.querySelector<HTMLElement>("#ex-runtime");
  const statusEl = document.querySelector<HTMLElement>("#ex-status");
  const telemetryEl = document.querySelector<HTMLElement>("#ex-telemetry");
  const invariantsEl = document.querySelector<HTMLElement>("#ex-invariants");
  const invSummaryEl = document.querySelector<HTMLElement>("#ex-inv-summary");

  const chartsTabEl = document.querySelector<HTMLElement>("#ex-tab-charts");
  const sourceTabEl = document.querySelector<HTMLElement>("#ex-tab-source");
  const timelineTabEl = document.querySelector<HTMLElement>("#ex-tab-timeline");
  const eventsTabEl = document.querySelector<HTMLElement>("#ex-tab-events");

  const bodyInspEl = document.querySelector<HTMLElement>("#ex-body-inspector");
  const worldCtrlEl = document.querySelector<HTMLElement>("#ex-world-controls");

  const modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-mode]"),
  );
  const toolButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-tool]"),
  );
  const lowerTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-tab]"),
  );
  const inspTabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-insp-tab]"),
  );

  if (
    !workbench ||
    !canvas ||
    !searchInput ||
    !categoriesEl ||
    !scenarioListEl ||
    !presetSelect ||
    !seedInput ||
    !playBtn ||
    !step1Btn ||
    !step10Btn ||
    !resetBtn ||
    !titleEl ||
    !summaryEl ||
    !runtimeBadge ||
    !statusEl ||
    !telemetryEl ||
    !invariantsEl ||
    !chartsTabEl ||
    !sourceTabEl ||
    !timelineTabEl ||
    !eventsTabEl ||
    !bodyInspEl ||
    !worldCtrlEl
  ) {
    return;
  }

  const allScenarios = listScenarios();
  const initialUrl = parseExamplesUrlState(
    window.location.search,
    "seven-box-stack",
  );
  if (initialUrl.unknownSceneId && banner) {
    banner.hidden = false;
    banner.textContent = `Unknown scenario "${initialUrl.unknownSceneId}" requested in URL. Showing "${getScenario(initialUrl.scenarioId)?.title ?? initialUrl.scenarioId}" instead.`;
  }

  const { engine, runtime } = await loadBrowserEngine({ mode: "auto" });
  runtimeBadge.textContent = `${runtime.actualMode.toUpperCase()} · ${runtime.crossOriginIsolated ? "COI" : "Standard"}`;

  let runner: ScenarioRunner | null = null;
  let activeScenario: ScenarioDefinition =
    getScenario(initialUrl.scenarioId) ?? allScenarios[0];
  let activeCameraId = initialUrl.camera ?? activeScenario.camera.id;
  let activeLowerTab: LowerPanelTab = initialUrl.tab;
  let selectedBodyId: number | null = initialUrl.body ?? null;
  let followBodyId: number | null = null;
  let paramOverrides: Record<string, ParameterValue> = {
    ...(initialUrl.params ?? {}),
  };
  let speedMultiplier = 1;
  let paused = false;
  let dirty = true;
  let visible = true;
  let rafId = 0;
  let lastRenderUi = 0;
  let elapsed = 0;

  // --- Mobile Drawers & Fullscreen ---
  function closeDrawers(): void {
    sidebarEl?.classList.remove("is-open");
    inspectorEl?.classList.remove("is-open");
    toggleSidebarBtn?.setAttribute("aria-expanded", "false");
    toggleInspectorBtn?.setAttribute("aria-expanded", "false");
    if (backdropEl) backdropEl.hidden = true;
  }

  function openDrawer(which: "sidebar" | "inspector"): void {
    closeDrawers();
    if (which === "sidebar") {
      sidebarEl?.classList.add("is-open");
      toggleSidebarBtn?.setAttribute("aria-expanded", "true");
    } else {
      inspectorEl?.classList.add("is-open");
      toggleInspectorBtn?.setAttribute("aria-expanded", "true");
    }
    if (backdropEl) backdropEl.hidden = false;
  }

  toggleSidebarBtn?.addEventListener("click", () => {
    if (sidebarEl?.classList.contains("is-open")) closeDrawers();
    else openDrawer("sidebar");
  });
  toggleInspectorBtn?.addEventListener("click", () => {
    if (inspectorEl?.classList.contains("is-open")) closeDrawers();
    else openDrawer("inspector");
  });
  closeSidebarBtn?.addEventListener("click", closeDrawers);
  closeInspectorBtn?.addEventListener("click", closeDrawers);
  backdropEl?.addEventListener("click", closeDrawers);

  collapseInspectorBtn?.addEventListener("click", () => {
    const collapsed = workbench.classList.toggle("inspector-collapsed");
    collapseInspectorBtn.textContent = collapsed
      ? "Show Inspector"
      : "Hide Inspector";
    collapseInspectorBtn.setAttribute("aria-expanded", String(!collapsed));
    requestAnimationFrame(() => {
      viewport.resize(canvas.clientWidth || 720, canvas.clientHeight || 420);
      dirty = true;
    });
  });

  function setFullscreen(on: boolean): void {
    workbench!.classList.toggle("is-fullscreen", on);
    fullscreenBtn?.setAttribute("aria-pressed", String(on));
    if (exitFullscreenBtn) exitFullscreenBtn.hidden = !on;
    requestAnimationFrame(() => {
      viewport.resize(canvas!.clientWidth || 720, canvas!.clientHeight || 420);
      dirty = true;
    });
  }

  fullscreenBtn?.addEventListener("click", () => {
    setFullscreen(!workbench.classList.contains("is-fullscreen"));
  });
  exitFullscreenBtn?.addEventListener("click", () => setFullscreen(false));

  // --- Lower Tabs & Inspector Tabs ---
  function setLowerTab(tab: LowerPanelTab, syncUrl = true): void {
    activeLowerTab = tab;
    for (const btn of lowerTabButtons) {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === tab));
    }
    chartsTabEl!.hidden = tab !== "charts";
    sourceTabEl!.hidden = tab !== "source";
    timelineTabEl!.hidden = tab !== "timeline";
    eventsTabEl!.hidden = tab !== "events";
    if (tab === "charts") {
      requestAnimationFrame(() => chartsPanel.draw());
    }
    if (syncUrl) syncUrlState();
  }

  for (const btn of lowerTabButtons) {
    btn.addEventListener("click", () => {
      const t = btn.dataset.tab as LowerPanelTab | undefined;
      if (t) setLowerTab(t);
    });
  }

  for (const btn of inspTabButtons) {
    btn.addEventListener("click", () => {
      const t = btn.dataset.inspTab;
      if (!t) return;
      for (const b of inspTabButtons) {
        const active = b.dataset.inspTab === t;
        b.setAttribute("aria-selected", String(active));
        b.setAttribute("aria-pressed", String(active));
      }
      bodyInspEl.hidden = t !== "body";
      worldCtrlEl.hidden = t !== "world";
    });
  }

  // --- URL State Helper ---
  function syncUrlState(): void {
    writeExamplesUrlState({
      scenarioId: activeScenario.id,
      presetId: presetSelect!.value,
      seed: Number(seedInput!.value) || activeScenario.defaultSeed,
      mode: viewport.getMode(),
      camera: activeCameraId,
      tab: activeLowerTab,
      body: selectedBodyId,
      params:
        Object.keys(paramOverrides).length > 0 ? paramOverrides : undefined,
    });
  }

  // --- Selection & Follow ---
  function setSelectedBody(bodyId: number | null, syncUrl = true): void {
    selectedBodyId = bodyId;
    viewport.setSelectedBody(bodyId);
    bodyInspector.setSelectedBody(bodyId);
    if (bodyId === null && followBodyId !== null) {
      setFollowBody(null);
    }
    dirty = true;
    if (syncUrl) syncUrlState();
  }

  function setFollowBody(bodyId: number | null): void {
    followBodyId = bodyId;
    viewport.setFollowBody(bodyId);
    followBtn?.setAttribute("aria-pressed", String(bodyId !== null));
    if (followBtn) {
      followBtn.textContent =
        bodyId !== null ? `Following #${bodyId}` : "Follow";
    }
    dirty = true;
  }

  followBtn?.addEventListener("click", () => {
    if (followBodyId !== null) {
      setFollowBody(null);
    } else if (selectedBodyId !== null) {
      setFollowBody(selectedBodyId);
    }
    bodyInspector.refresh();
  });

  // --- UI Sub-Panels ---
  const sidebar = new ScenarioSidebar({
    scenarios: allScenarios,
    searchInput,
    categoryContainer: categoriesEl,
    listContainer: scenarioListEl,
    sceneSelect,
    onSelectScenario: (id) => {
      if (banner) banner.hidden = true;
      closeDrawers();
      loadScenario(id);
    },
  });

  const chartsPanel = new ChartsPanel({
    container: chartsTabEl,
    onUnpinMetric: (key) => {
      runner?.unpinBodyMetric(key);
      renderAllUi();
    },
    onExportCsv: () => {
      if (!runner) return;
      runner
        .getTelemetry()
        .downloadCsv(`${activeScenario.id}-step-${runner.getStep()}.csv`);
    },
  });

  const sourcePanel = new SourcePanel(sourceTabEl);

  const timelinePanel = new TimelinePanel({
    container: timelineTabEl,
    onReplayActions: () => {
      if (!runner) return;
      const recorded = runner.getActions();
      const targetStep = runner.getStep();
      setPaused(true);
      runner.replayActions(recorded, targetStep);
      viewport.setScenario(runner);
      viewport.setSelectedBody(selectedBodyId);
      viewport.setFollowBody(followBodyId);
      const renderMs = viewport.render(1.0);
      runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
      renderAllUi();
    },
    onClearActions: () => {
      loadScenario(activeScenario.id, {
        presetId: presetSelect.value,
        seed: Number(seedInput.value) || activeScenario.defaultSeed,
        params: paramOverrides,
      });
    },
  });

  const eventsPanel = new EventsPanel(eventsTabEl);

  function handleActionMutated(opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }): void {
    if (opts?.resumeIfPaused) {
      setPaused(false);
    }
    if (opts?.flush && runner) {
      const renderMs = viewport.render(1.0);
      runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    }
    dirty = true;
    renderAllUi();
  }

  const manipulator = new ViewportManipulator({
    toolButtons,
    strengthInput: document.querySelector<HTMLInputElement>("#ex-tool-strength"),
    spawnShapeSelect: document.querySelector<HTMLSelectElement>("#ex-spawn-shape"),
    spawnNowBtn: document.querySelector<HTMLButtonElement>("#ex-spawn-now"),
    getRunner: () => runner,
    onModeChanged: (mode) => viewport.setInteractionMode(mode),
    onSelectBody: (id) => setSelectedBody(id),
    onActionMutated: handleActionMutated,
  });

  const bodyInspector = new BodyInspectorPanel({
    container: bodyInspEl,
    getRunner: () => runner,
    onSelectBody: (id) => setSelectedBody(id),
    onFollowToggle: (id) => {
      setFollowBody(followBodyId === id ? null : id);
    },
    isFollowingBody: (id) => followBodyId === id,
    onPinMetric: (bodyId, quantity) => {
      runner?.pinBodyMetric(bodyId, quantity);
      renderAllUi();
    },
    onActionMutated: handleActionMutated,
  });

  const worldControls = new WorldControlsPanel({
    container: worldCtrlEl,
    getRunner: () => runner,
    onScenarioParamChange: (key, value) => {
      paramOverrides = { ...paramOverrides, [key]: value };
      loadScenario(activeScenario.id, {
        presetId: presetSelect.value,
        seed: Number(seedInput.value) || activeScenario.defaultSeed,
        params: paramOverrides,
      });
    },
    onActionMutated: handleActionMutated,
  });

  // --- Unified Three.js Viewport ---
  const viewport = new ViewportRenderer({
    THREE,
    canvas,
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
    onPickBody: (hit) => manipulator.handlePickBody(hit),
    onDragStart: (hit) => manipulator.handleDragStart(hit),
    onDragMove: (pt) => manipulator.handleDragMove(pt),
    onDragEnd: () => manipulator.endDrag(),
    onCanvasClickPoint: (pt, hit) => manipulator.handleCanvasClickPoint(pt, hit),
    onVisibilityChange: (v) => {
      visible = v;
    },
    onCameraDirty: () => {
      dirty = true;
    },
  });

  function populatePresets(
    scenario: ScenarioDefinition,
    selectedId?: string,
  ): void {
    presetSelect!.innerHTML = "";
    for (const p of scenario.presets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.isReference ? `${p.label} ★` : p.label;
      presetSelect!.append(opt);
    }
    const valid = scenario.presets.some((p) => p.id === selectedId)
      ? selectedId!
      : scenario.referencePresetId;
    presetSelect!.value = valid;
  }

  function populateCameraPresets(
    scenario: ScenarioDefinition,
    preferredId?: string,
  ): void {
    if (!cameraSelect) return;
    const presets = scenario.cameraPresets?.length
      ? scenario.cameraPresets
      : [scenario.camera];
    cameraSelect.innerHTML = "";
    for (const cam of presets) {
      const opt = document.createElement("option");
      opt.value = cam.id;
      opt.textContent = cam.label;
      cameraSelect.append(opt);
    }
    const chosen =
      presets.find((c) => c.id === preferredId) ?? presets[0];
    cameraSelect.value = chosen.id;
    activeCameraId = chosen.id;
    viewport.setCameraPreset(chosen);
  }

  function updateModeButtons(mode: RenderMode): void {
    for (const btn of modeButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
    }
  }

  function setPaused(on: boolean): void {
    paused = on;
    playBtn!.textContent = on ? "Play" : "Pause";
    playBtn!.setAttribute("aria-pressed", String(!on));
    statusEl!.textContent = on ? "Paused" : "Live";
    statusEl!.classList.toggle("live", !on);
  }

  function renderAllUi(): void {
    if (!runner) return;
    const summary = runner.getTelemetry().getSummary();
    const latest = runner.getTelemetry().getLatest();
    const step = runner.getStep();
    const refValid = runner.isReferenceValid();

    if (refBadge) {
      refBadge.textContent = refValid
        ? "Reference Valid"
        : "Reference Modified";
      refBadge.className = `badge ${refValid ? "badge-pass" : "badge-warn"}`;
    }

    const activeCount = Math.max(
      0,
      (latest?.bodyCount ?? 0) - (latest?.sleepingCount ?? 0),
    );

    telemetryEl!.innerHTML = `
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
    if (invSummaryEl) {
      const allPass =
        invariants.length > 0 && invariants.every((i) => i.passed);
      const anyFail = invariants.some((i) => !i.passed);
      invSummaryEl.textContent = anyFail
        ? "Failed"
        : allPass
          ? `${invariants.length} Passed`
          : "Pending";
      invSummaryEl.className = `badge ${anyFail ? "badge-fail" : allPass ? "badge-pass" : ""}`;
    }

    if (invariants.length === 0) {
      invariantsEl!.innerHTML =
        '<div class="inv-row"><span>No invariants evaluated yet</span></div>';
    } else {
      invariantsEl!.innerHTML = invariants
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
    if (followBodyId !== null && !runner.inspectBody(followBodyId)) {
      setFollowBody(null);
    }

    bodyInspector.refresh();
    chartsPanel.update(
      runner.getTelemetry().getSamples(),
      runner.getPinnedMetrics(),
    );
    timelinePanel.update(runner.getActions());
    eventsPanel.update(runner.getEvents());
  }

  function loadScenario(
    scenarioId: string,
    opts: {
      presetId?: string;
      seed?: number;
      autoSteps?: number;
      cameraId?: string;
      bodyId?: number | null;
      params?: Record<string, ParameterValue>;
      preservePaused?: boolean;
    } = {},
  ): void {
    const scenario = getScenario(scenarioId);
    if (!scenario) return;

    elapsed = 0;
    const wasPaused = paused;
    activeScenario = scenario;
    sidebar.setActiveScenario(scenario.id);
    populatePresets(scenario, opts.presetId);
    const chosenPresetId = presetSelect!.value;
    const presetObj =
      scenario.presets.find((p) => p.id === chosenPresetId) ??
      scenario.presets[0];
    const seed = opts.seed ?? presetObj.seed;
    seedInput!.value = String(seed);
    paramOverrides = opts.params ? { ...opts.params } : {};

    titleEl!.textContent = scenario.title;
    summaryEl!.textContent = scenario.summary;

    if (runner) {
      runner.dispose();
      runner = null;
    }

    runner = new ScenarioRunner(engine, scenario, {
      presetId: chosenPresetId,
      seed,
      params:
        Object.keys(paramOverrides).length > 0 ? paramOverrides : undefined,
      captureEvents: true,
    });
    runner.init();

    // Sync default overlays per scenario
    const defOv = scenario.defaultOverlays;
    if (axesCheck) axesCheck.checked = Boolean(defOv?.bodyAxes ?? false);
    if (jointsCheck) jointsCheck.checked = defOv?.jointAnchors ?? true;
    if (waterCheck) waterCheck.checked = defOv?.waterPlane ?? true;
    if (sleepTintCheck) sleepTintCheck.checked = defOv?.sleepingState ?? true;

    viewport.setOverlays({
      bodyAxes: axesCheck?.checked ?? false,
      wireframe: wireCheck?.checked ?? false,
      showJoints: jointsCheck?.checked ?? true,
      showWater: waterCheck?.checked ?? true,
      sleepingState: sleepTintCheck?.checked ?? true,
      grid: gridCheck?.checked ?? true,
    });

    viewport.setScenario(runner);
    populateCameraPresets(scenario, opts.cameraId);
    viewport.resize(canvas!.clientWidth || 720, canvas!.clientHeight || 420);

    setFollowBody(null);
    setSelectedBody(opts.bodyId ?? null, false);

    chartsPanel.resetForScenario();
    sourcePanel.setScenario(scenario);
    timelinePanel.reset();
    eventsPanel.reset();
    worldControls.render(scenario, runner.getConfig().params);

    if (opts.autoSteps !== undefined && opts.autoSteps > 0) {
      runner.stepMany(opts.autoSteps);
      setPaused(true);
    } else if (opts.preservePaused) {
      setPaused(wasPaused);
    } else {
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      setPaused(reducedMotion);
    }

    const renderMs = viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    renderAllUi();
    dirty = false;
    syncUrlState();
  }

  // --- Wire Controls ---
  for (const btn of modeButtons) {
    btn.onclick = () => {
      const nextMode = btn.dataset.mode as RenderMode | undefined;
      if (!nextMode) return;
      viewport.setMode(nextMode);
      updateModeButtons(nextMode);
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, 16.67);
      renderAllUi();
      syncUrlState();
    };
  }

  presetSelect.onchange = () => {
    loadScenario(activeScenario.id, { presetId: presetSelect.value });
  };

  seedInput.onchange = () => {
    const seedVal = Math.max(0, Math.trunc(Number(seedInput.value) || 0));
    loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: seedVal,
      params: paramOverrides,
      preservePaused: true,
    });
  };

  randomSeedBtn?.addEventListener("click", () => {
    const current = Number(seedInput.value) || 1;
    let next = Math.floor(Math.random() * 99999) + 1;
    if (next === current) next = current + 1;
    seedInput.value = String(next);
    loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: next,
      params: paramOverrides,
      preservePaused: true,
    });
  });

  cameraSelect?.addEventListener("change", () => {
    const presets = activeScenario.cameraPresets?.length
      ? activeScenario.cameraPresets
      : [activeScenario.camera];
    const found = presets.find((c) => c.id === cameraSelect.value);
    if (found) {
      activeCameraId = found.id;
      setFollowBody(null);
      viewport.setCameraPreset(found);
      dirty = true;
      syncUrlState();
    }
  });

  copyLinkBtn?.addEventListener("click", async () => {
    const qs = buildExamplesSearchParams({
      scenarioId: activeScenario.id,
      presetId: presetSelect.value,
      seed: Number(seedInput.value) || activeScenario.defaultSeed,
      mode: viewport.getMode(),
      camera: activeCameraId,
      tab: activeLowerTab,
      body: selectedBodyId,
      params:
        Object.keys(paramOverrides).length > 0 ? paramOverrides : undefined,
    });
    const fullUrl = new URL(qs, window.location.href).href;
    try {
      await navigator.clipboard.writeText(fullUrl);
      copyLinkBtn.textContent = "Copied!";
    } catch {
      copyLinkBtn.textContent = "Copied URL";
    }
    setTimeout(() => {
      copyLinkBtn.textContent = "Copy Link";
    }, 1500);
  });

  playBtn.onclick = () => setPaused(!paused);

  function stepManual(count: number): void {
    if (!runner) return;
    setPaused(true);
    if (count === 1) runner.stepOnce();
    else runner.stepMany(count);
    const renderMs = viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    renderAllUi();
  }

  step1Btn.onclick = () => stepManual(1);
  step10Btn.onclick = () => stepManual(10);
  step100Btn?.addEventListener("click", () => stepManual(100));

  speedSelect?.addEventListener("change", () => {
    const val = Number(speedSelect.value);
    speedMultiplier = Number.isFinite(val) && val > 0 ? val : 1;
  });

  resetBtn.onclick = () => {
    loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: Number(seedInput.value) || activeScenario.defaultSeed,
      params: paramOverrides,
      preservePaused: true,
    });
  };

  axesCheck?.addEventListener("change", () => {
    viewport.setOverlays({ bodyAxes: axesCheck.checked });
    dirty = true;
  });
  wireCheck?.addEventListener("change", () => {
    viewport.setOverlays({ wireframe: wireCheck.checked });
    dirty = true;
  });
  jointsCheck?.addEventListener("change", () => {
    viewport.setOverlays({ showJoints: jointsCheck.checked });
    dirty = true;
  });
  waterCheck?.addEventListener("change", () => {
    viewport.setOverlays({ showWater: waterCheck.checked });
    dirty = true;
  });
  sleepTintCheck?.addEventListener("change", () => {
    viewport.setOverlays({ sleepingState: sleepTintCheck.checked });
    dirty = true;
  });
  gridCheck?.addEventListener("change", () => {
    viewport.setOverlays({ grid: gridCheck.checked });
    dirty = true;
  });

  // --- Global Keyboard Shortcuts ---
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      manipulator.endDrag();
      if (workbench.classList.contains("is-fullscreen")) {
        setFullscreen(false);
      }
      closeDrawers();
      return;
    }

    if (isEditableElement(ev.target)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    if (ev.key === " ") {
      ev.preventDefault();
      setPaused(!paused);
    } else if (ev.key === "." || ev.key === ">") {
      ev.preventDefault();
      stepManual(ev.shiftKey ? 10 : 1);
    } else if (ev.key === "r" || ev.key === "R") {
      ev.preventDefault();
      resetBtn.click();
    } else if (ev.key === "f" || ev.key === "F") {
      ev.preventDefault();
      setFullscreen(!workbench.classList.contains("is-fullscreen"));
    } else if (ev.key === "g" || ev.key === "G") {
      ev.preventDefault();
      followBtn?.click();
    } else if (ev.key === "1") {
      modeButtons.find((b) => b.dataset.mode === "showcase")?.click();
    } else if (ev.key === "2") {
      modeButtons.find((b) => b.dataset.mode === "interactive")?.click();
    } else if (ev.key === "3") {
      modeButtons.find((b) => b.dataset.mode === "debug")?.click();
    }
  });

  // --- Initial Load ---
  updateModeButtons(initialUrl.mode);
  setLowerTab(initialUrl.tab, false);
  loadScenario(initialUrl.scenarioId, {
    presetId: initialUrl.presetId,
    seed: initialUrl.seed,
    autoSteps: initialUrl.steps,
    cameraId: initialUrl.camera,
    bodyId: initialUrl.body,
    params: initialUrl.params,
  });

  // --- Fixed-Timestep Render Loop with Speed Multiplier (max 8 steps/frame) ---
  let last = performance.now();

  function frame(now: number): void {
    const dtFrameMs = Math.max(0.1, now - last);
    if (visible && !paused && runner) {
      elapsed += Math.min(dtFrameMs / 1000, 0.1) * speedMultiplier;
      const dt = runner.getConfig().dt;
      let stepsThisFrame = 0;
      while (elapsed >= dt && stepsThisFrame < 8) {
        runner.stepOnce();
        elapsed -= dt;
        stepsThisFrame++;
        dirty = true;
      }
      if (stepsThisFrame >= 8 && elapsed > dt) {
        elapsed = 0;
      }
    }
    if (visible && dirty) {
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, dtFrameMs);
      dirty = false;
      if (now - lastRenderUi > 120) {
        renderAllUi();
        lastRenderUi = now;
      }
    }
    last = now;
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  // --- Deterministic Test Hook (Phase 1 Backwards-Compatible + Additive Phase 2) ---
  window.__gearboxSiteTest = {
    get scenarioId() {
      return activeScenario.id;
    },
    get presetId() {
      return runner?.getConfig().presetId ?? presetSelect.value;
    },
    get seed() {
      return runner?.getConfig().seed ?? Number(seedInput.value);
    },
    getStep() {
      return runner?.getStep() ?? 0;
    },
    stepTo(targetStep: number) {
      if (!runner) {
        throw new Error("ScenarioRunner not initialized");
      }
      setPaused(true);
      if (runner.getStep() > targetStep) {
        runner.reset();
        viewport.setScenario(runner);
      }
      const remaining = targetStep - runner.getStep();
      if (remaining > 0) {
        runner.stepMany(remaining);
      }
      const renderMs = viewport.render(1.0);
      runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
      renderAllUi();
      return {
        step: runner.getStep(),
        measurements: runner.getLatestMeasurements(),
        invariants: runner.getAllInvariants(),
        bodies: runner.getBodyStates(),
      };
    },
    setMode(mode: RenderMode) {
      viewport.setMode(mode);
      updateModeButtons(mode);
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, 16.67);
      renderAllUi();
    },
    getMode() {
      return viewport.getMode();
    },
    selectScenario(id: string) {
      loadScenario(id);
    },
    getCsv() {
      return runner?.getTelemetry().toCsv() ?? "";
    },
    getTelemetrySummary() {
      const s = runner!.getTelemetry().getSummary();
      return {
        sampleCount: s.sampleCount,
        physicsMedianMs: s.physicsMedianMs,
        physicsP95Ms: s.physicsP95Ms,
        physicsMeanMs: s.physicsMeanMs,
        renderMedianMs: s.renderMedianMs,
        renderMeanMs: s.renderMeanMs,
        fps: s.fps,
        wasmHeapBytes: s.wasmHeapBytes,
        worldEstimatedBytes: s.worldEstimatedBytes,
      };
    },
    getResourceCounts() {
      return viewport.getTrackedResourceCounts();
    },
    dispose() {
      cancelAnimationFrame(rafId);
      viewport.dispose();
      runner?.dispose();
    },
    listScenarioIds() {
      return allScenarios.map((s) => s.id);
    },
    inspectBody(bodyId: number) {
      return runner?.inspectBody(bodyId) ?? null;
    },
    getActions() {
      return runner?.getActions() ?? [];
    },
    getEvents() {
      return runner?.getEvents() ?? [];
    },
    selectBody(bodyId: number | null) {
      setSelectedBody(bodyId);
    },
    getSelectedBodyId() {
      return selectedBodyId;
    },
    isReferenceValid() {
      return runner?.isReferenceValid() ?? false;
    },
  };

  window.addEventListener(
    "pagehide",
    () => {
      cancelAnimationFrame(rafId);
      viewport.dispose();
      runner?.dispose();
    },
    { once: true },
  );
}

initSiteNavigation("examples");

startExamples().catch((error) => {
  console.error(error);
  const status = document.querySelector<HTMLElement>("#ex-status");
  if (status) status.textContent = "Error";
  const banner = document.querySelector<HTMLElement>("#ex-banner");
  if (banner) {
    banner.hidden = false;
    banner.textContent = `Unable to initialize WebGL2/WASM playground: ${(error as Error).message}`;
  }
});
