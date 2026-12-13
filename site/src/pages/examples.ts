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
import type { ScenarioDefinition } from "../scenarios/types.js";
import { initSiteNavigation } from "../shell/navigation.js";
import {
  parseExamplesUrlState,
  writeExamplesUrlState,
} from "../shell/url-state.js";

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

async function startExamples(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>("#ex-canvas");
  const sceneSelect = document.querySelector<HTMLSelectElement>("#ex-scene");
  const presetSelect = document.querySelector<HTMLSelectElement>("#ex-preset");
  const seedInput = document.querySelector<HTMLInputElement>("#ex-seed");
  const playBtn = document.querySelector<HTMLButtonElement>("#ex-play");
  const step1Btn = document.querySelector<HTMLButtonElement>("#ex-step1");
  const step10Btn = document.querySelector<HTMLButtonElement>("#ex-step10");
  const resetBtn = document.querySelector<HTMLButtonElement>("#ex-reset");
  const csvBtn = document.querySelector<HTMLButtonElement>("#ex-csv");
  const axesCheck = document.querySelector<HTMLInputElement>("#ex-axes");
  const wireCheck = document.querySelector<HTMLInputElement>("#ex-wireframe");
  const banner = document.querySelector<HTMLElement>("#ex-banner");
  const titleEl = document.querySelector<HTMLElement>("#ex-title");
  const summaryEl = document.querySelector<HTMLElement>("#ex-summary");
  const runtimeBadge = document.querySelector<HTMLElement>("#ex-runtime");
  const statusEl = document.querySelector<HTMLElement>("#ex-status");
  const telemetryEl = document.querySelector<HTMLElement>("#ex-telemetry");
  const metricsEl = document.querySelector<HTMLElement>("#ex-metrics");
  const invariantsEl = document.querySelector<HTMLElement>("#ex-invariants");
  const modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-mode]"),
  );

  if (
    !canvas ||
    !sceneSelect ||
    !presetSelect ||
    !seedInput ||
    !playBtn ||
    !step1Btn ||
    !step10Btn ||
    !resetBtn ||
    !csvBtn ||
    !titleEl ||
    !summaryEl ||
    !runtimeBadge ||
    !statusEl ||
    !telemetryEl ||
    !metricsEl ||
    !invariantsEl
  ) {
    return;
  }

  const allScenarios = listScenarios();
  sceneSelect.innerHTML = "";
  for (const s of allScenarios) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = `${s.title} (rev ${s.revision})`;
    sceneSelect.append(opt);
  }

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
  let paused = false;
  let dirty = true;
  let visible = true;
  let rafId = 0;
  let lastRenderUi = 0;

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
    },
    onPickBody: (hit) => {
      if (!runner) return;
      runner.enqueueAction({
        type: "impulse",
        payload: {
          bodyId: hit.bodyId,
          vx: hit.direction.x * 5,
          vy: hit.direction.y * 5 + 2,
          vz: hit.direction.z * 5,
        },
      });
      setPaused(false);
    },
    onVisibilityChange: (v) => {
      visible = v;
    },
    onCameraDirty: () => {
      dirty = true;
    },
  });

  function populatePresets(scenario: ScenarioDefinition, selectedId?: string): void {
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

  function updateModeButtons(mode: RenderMode): void {
    for (const btn of modeButtons) {
      const active = btn.dataset.mode === mode;
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  function setPaused(on: boolean): void {
    paused = on;
    playBtn!.textContent = on ? "Play" : "Pause";
    playBtn!.setAttribute("aria-pressed", String(!on));
    statusEl!.textContent = on ? "Paused" : "Live";
    statusEl!.classList.toggle("live", !on);
  }

  function renderTelemetryUi(): void {
    if (!runner) return;
    const summary = runner.getTelemetry().getSummary();
    const latest = runner.getTelemetry().getLatest();
    const cfg = runner.getConfig();
    const step = runner.getStep();

    telemetryEl!.innerHTML = `
      <div class="stat-cell"><span>Step</span><strong data-metric="step">${step}</strong></div>
      <div class="stat-cell"><span>Physics</span><strong data-metric="physics">${(latest?.physicsStepMs ?? 0).toFixed(3)} ms</strong></div>
      <div class="stat-cell"><span>Render</span><strong data-metric="render">${(latest?.renderMs ?? 0).toFixed(3)} ms</strong></div>
      <div class="stat-cell"><span>FPS</span><strong data-metric="fps">${summary.fps.toFixed(1)}</strong></div>
      <div class="stat-cell"><span>WASM Heap</span><strong data-metric="wasm">${formatBytesMb(summary.wasmHeapBytes)}</strong></div>
      <div class="stat-cell"><span>World Mem</span><strong data-metric="world">${formatBytesMb(summary.worldEstimatedBytes)}</strong></div>
      <div class="stat-cell"><span>Reference</span><strong>${cfg.referenceValid ? "Valid" : "Modified"}</strong></div>
    `;

    const measurements = runner.getLatestMeasurements();
    const entries = Object.entries(measurements);
    metricsEl!.innerHTML = entries
      .map(
        ([k, v]) =>
          `<div class="metric-pill"><span>${k}</span><code>${formatMetric(v)}</code></div>`,
      )
      .join("");

    const invariants = runner.getAllInvariants();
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
  }

  function loadScenario(
    scenarioId: string,
    opts: { presetId?: string; seed?: number; autoSteps?: number } = {},
  ): void {
    const scenario = getScenario(scenarioId);
    if (!scenario) return;

    activeScenario = scenario;
    sceneSelect!.value = scenario.id;
    populatePresets(scenario, opts.presetId);
    const chosenPresetId = presetSelect!.value;
    const presetObj =
      scenario.presets.find((p) => p.id === chosenPresetId) ??
      scenario.presets[0];
    const seed = opts.seed ?? presetObj.seed;
    seedInput!.value = String(seed);

    titleEl!.textContent = scenario.title;
    summaryEl!.textContent = scenario.summary;

    if (runner) {
      runner.dispose();
      runner = null;
    }

    runner = new ScenarioRunner(engine, scenario, {
      presetId: chosenPresetId,
      seed,
    });
    runner.init();
    viewport.setScenario(runner);
    viewport.resize(canvas!.clientWidth || 720, canvas!.clientHeight || 480);

    if (opts.autoSteps !== undefined && opts.autoSteps > 0) {
      runner.stepMany(opts.autoSteps);
      setPaused(true);
    } else {
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      setPaused(reducedMotion);
    }

    const renderMs = viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    renderTelemetryUi();
    dirty = false;

    writeExamplesUrlState({
      scenarioId: scenario.id,
      presetId: chosenPresetId,
      seed,
      mode: viewport.getMode(),
    });
  }

  for (const btn of modeButtons) {
    btn.onclick = () => {
      const nextMode = btn.dataset.mode as RenderMode | undefined;
      if (!nextMode) return;
      viewport.setMode(nextMode);
      updateModeButtons(nextMode);
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, 16.67);
      renderTelemetryUi();
      writeExamplesUrlState({
        scenarioId: activeScenario.id,
        presetId: presetSelect.value,
        seed: Number(seedInput.value) || activeScenario.defaultSeed,
        mode: nextMode,
      });
    };
  }

  sceneSelect.onchange = () => {
    if (banner) banner.hidden = true;
    loadScenario(sceneSelect.value);
  };

  presetSelect.onchange = () => {
    loadScenario(activeScenario.id, { presetId: presetSelect.value });
  };

  seedInput.onchange = () => {
    const seedVal = Math.max(0, Math.trunc(Number(seedInput.value) || 0));
    loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: seedVal,
    });
  };

  playBtn.onclick = () => setPaused(!paused);

  step1Btn.onclick = () => {
    if (!runner) return;
    setPaused(true);
    runner.stepOnce();
    const renderMs = viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    renderTelemetryUi();
  };

  step10Btn.onclick = () => {
    if (!runner) return;
    setPaused(true);
    runner.stepMany(10);
    const renderMs = viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    renderTelemetryUi();
  };

  resetBtn.onclick = () => {
    loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: Number(seedInput.value) || activeScenario.defaultSeed,
    });
  };

  csvBtn.onclick = () => {
    if (!runner) return;
    runner
      .getTelemetry()
      .downloadCsv(`${activeScenario.id}-step-${runner.getStep()}.csv`);
  };

  if (axesCheck) {
    axesCheck.onchange = () => {
      viewport.setOverlays({ bodyAxes: axesCheck.checked });
      dirty = true;
    };
  }
  if (wireCheck) {
    wireCheck.onchange = () => {
      viewport.setOverlays({ wireframe: wireCheck.checked });
      dirty = true;
    };
  }

  updateModeButtons(initialUrl.mode);
  loadScenario(initialUrl.scenarioId, {
    presetId: initialUrl.presetId,
    seed: initialUrl.seed,
    autoSteps: initialUrl.steps,
  });

  let last = performance.now();
  let elapsed = 0;

  function frame(now: number): void {
    const dtFrameMs = Math.max(0.1, now - last);
    if (visible && !paused && runner) {
      elapsed += Math.min(dtFrameMs / 1000, 0.1);
      const dt = runner.getConfig().dt;
      while (elapsed >= dt) {
        runner.stepOnce();
        elapsed -= dt;
        dirty = true;
      }
    }
    if (visible && dirty) {
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, dtFrameMs);
      dirty = false;
      if (now - lastRenderUi > 120) {
        renderTelemetryUi();
        lastRenderUi = now;
      }
    }
    last = now;
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  // Expose deterministic test hook for Playwright browser-vs-headless parity & disposal checks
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
      renderTelemetryUi();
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
      renderTelemetryUi();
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
