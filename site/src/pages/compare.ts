import { BUILD_METADATA } from "virtual:build-metadata";
import {
  DEFAULT_ITERATION_RUNGS,
  DualBuildOrchestrator,
  runIterationSweepMatrix,
} from "../compare/dual-runner.js";
import {
  IframeRuntimeClient,
  getActiveRuntimeIframeCount,
} from "../compare/iframe-runtime-client.js";
import {
  listAllScenarioTags,
  parseSweepReport,
  runSweep,
} from "../compare/sweep-runner.js";
import {
  isComparisonMode,
  type BaselineManifest,
  type BaselineManifestEntry,
  type BuildSelectionSpec,
  type ComparisonMode,
  type ComparisonStepRecord,
  type ComparisonSummary,
  type DualComparisonRequest,
  type SweepCaseResult,
  type SweepReportV1,
} from "../compare/types.js";
import {
  DualBuildCompareViewer,
  type CompareViewMode,
} from "../renderer/dual-build-compare-viewer.js";
import {
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
} from "../runner/repro-report.js";
import type { WorldSolverOverrides } from "../runner/scenario-runner.js";
import { getScenario, listScenarios } from "../scenarios/registry.js";
import type { StepInputAction } from "../scenarios/types.js";
import { initSiteNavigation } from "../shell/navigation.js";
import type { GearboxCompareTestHook } from "../types/globals.js";
import { DiffChartsPanel } from "../ui/diff-charts.js";

function qs<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Missing required element ${sel} on /compare/`);
  return el;
}

async function sha256Blob(file: Blob): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // fallback
  }
  return `local-${file.size}-${Date.now()}`;
}

class ComparePageController {
  private readonly modeSel = qs<HTMLSelectElement>("#cmp-build-mode");
  private readonly sceneSel = qs<HTMLSelectElement>("#cmp-build-scene");
  private readonly presetSel = qs<HTMLSelectElement>("#cmp-build-preset");
  private readonly seedInput = qs<HTMLInputElement>("#cmp-build-seed");
  private readonly stepsInput = qs<HTMLInputElement>("#cmp-build-steps");
  private readonly baseBuildSel = qs<HTMLSelectElement>("#cmp-baseline-build");
  private readonly candBuildSel = qs<HTMLSelectElement>("#cmp-candidate-build");
  private readonly baseFileInput = qs<HTMLInputElement>("#cmp-baseline-file");
  private readonly candFileInput = qs<HTMLInputElement>("#cmp-candidate-file");
  private readonly candKrbSel = qs<HTMLSelectElement>("#cmp-cand-krb");
  private readonly candVelInput = qs<HTMLInputElement>("#cmp-cand-vel");
  private readonly candPosInput = qs<HTMLInputElement>("#cmp-cand-pos");
  private readonly candDtInput = qs<HTMLInputElement>("#cmp-cand-dt");
  private readonly candModeSel = qs<HTMLSelectElement>("#cmp-cand-mode");
  private readonly applyBtn = qs<HTMLButtonElement>("#cmp-apply-config");
  private readonly ladderBtn = qs<HTMLButtonElement>("#cmp-run-ladder");
  private readonly badgesEl = qs<HTMLElement>("#cmp-build-badges");

  private readonly verdictBanner = qs<HTMLElement>("#cmp-verdict-banner");
  private readonly verdictPill = qs<HTMLElement>("#cmp-verdict-pill");
  private readonly verdictTitle = qs<HTMLElement>("#cmp-verdict-title");
  private readonly verdictDetail = qs<HTMLElement>("#cmp-verdict-detail");
  private readonly exportReproBtn = qs<HTMLButtonElement>("#cmp-export-repro");
  private readonly copyUrlBtn = qs<HTMLButtonElement>("#cmp-copy-url");

  private readonly viewSplitBtn = qs<HTMLButtonElement>("#cmp-view-split");
  private readonly viewGhostBtn = qs<HTMLButtonElement>("#cmp-view-ghost");
  private readonly cameraSel = qs<HTMLSelectElement>("#cmp-build-camera");
  private readonly playBtn = qs<HTMLButtonElement>("#cmp-build-play");
  private readonly step1Btn = qs<HTMLButtonElement>("#cmp-build-step1");
  private readonly step10Btn = qs<HTMLButtonElement>("#cmp-build-step10");
  private readonly step100Btn = qs<HTMLButtonElement>("#cmp-build-step100");
  private readonly resetBtn = qs<HTMLButtonElement>("#cmp-build-reset");
  private readonly jumpFailBtn = qs<HTMLButtonElement>("#cmp-jump-first-fail");
  private readonly scrubber = qs<HTMLInputElement>("#cmp-build-scrubber");
  private readonly stepReadout = qs<HTMLElement>("#cmp-step-readout");
  private readonly impulseBtn = qs<HTMLButtonElement>("#cmp-action-impulse");
  private readonly gravityBtn = qs<HTMLButtonElement>("#cmp-action-gravity");

  private readonly viewerContainer = qs<HTMLElement>("#cmp-viewer-grid");
  private readonly diffChartsContainer = qs<HTMLElement>("#cmp-diff-charts");
  private readonly ladderCard = qs<HTMLElement>("#cmp-ladder-card");
  private readonly ladderBody = qs<HTMLElement>("#cmp-ladder-body");

  private readonly sweepSummaryEl = qs<HTMLElement>("#cmp-sweep-summary");
  private readonly sweepText = qs<HTMLTextAreaElement>("#cmp-sweep-text");
  private readonly sweepFileInput = qs<HTMLInputElement>("#cmp-sweep-file");
  private readonly sweepLoadBtn = qs<HTMLButtonElement>("#cmp-sweep-load");
  private readonly sweepErrorEl = qs<HTMLElement>("#cmp-sweep-error");
  private readonly sweepTagSel = qs<HTMLSelectElement>("#cmp-sweep-tag");
  private readonly sweepPresetsSel = qs<HTMLSelectElement>("#cmp-sweep-presets");
  private readonly sweepSeedsInput = qs<HTMLInputElement>("#cmp-sweep-seeds");
  private readonly sweepRunBtn = qs<HTMLButtonElement>("#cmp-sweep-run");
  private readonly sweepProgressEl = qs<HTMLElement>("#cmp-sweep-progress");
  private readonly sweepTbody = qs<HTMLElement>("#cmp-sweep-tbody");

  private readonly viewer: DualBuildCompareViewer;
  private readonly diffCharts: DiffChartsPanel;
  private readonly listenerCleanups: Array<() => void> = [];

  private manifestEntries: BaselineManifestEntry[] = [];
  private localBlobs = new Map<string, { url: string; label: string; sha256: string }>();
  private orchestrator: DualBuildOrchestrator | null = null;
  private baseClient: IframeRuntimeClient | null = null;
  private candClient: IframeRuntimeClient | null = null;
  private activeSummary: ComparisonSummary | null = null;
  private activeRequest: DualComparisonRequest | null = null;
  private loadedSweepReport: SweepReportV1 | null = null;
  private gravityToggled = false;
  private playing = false;
  private playTimer: ReturnType<typeof setTimeout> | null = null;
  private ready = false;
  private disposed = false;

  constructor() {
    this.viewer = new DualBuildCompareViewer(this.viewerContainer);
    this.diffCharts = new DiffChartsPanel({
      container: this.diffChartsContainer,
      onStepClick: (step) => this.scrubToStep(step),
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
    await this.loadManifest();
    this.populateStaticDropdowns();
    this.bindUiEvents();
    this.installTestHook();

    // Hydrate from URL query params or default to KRB ablation on spinning-oblique-bounce
    await this.hydrateFromUrlOrDefault();
    this.ready = true;
  }

  private async loadManifest(): Promise<void> {
    try {
      const res = await fetch("../baselines/manifest.json");
      if (res.ok) {
        const parsed = (await res.json()) as BaselineManifest;
        if (Array.isArray(parsed.entries)) {
          this.manifestEntries = parsed.entries;
          return;
        }
      }
    } catch {
      // Fall back to embedded BUILD_METADATA
    }
    this.manifestEntries = [
      {
        id: "current-simd",
        label: "Current Build (SIMD128 · ST/MT)",
        role: "current",
        bundleUrl: "../gearbox3d.js",
        isa: "wasm-simd128",
        supportedModes: ["st", "mt"],
        description: "Current standalone Gearbox3D build.",
        available: true,
        bundleSha256: BUILD_METADATA.standaloneSha256,
        wasmSha256: BUILD_METADATA.wasmStSha256,
      },
      {
        id: "current-scalar",
        label: "Current Diagnostic Scalar (HWY_EMU128 · ST)",
        role: "diagnostic",
        bundleUrl: "../gearbox3d-scalar.js",
        isa: "wasm-scalar-emu128",
        supportedModes: ["st"],
        description: "Scalar diagnostic WASM build.",
        available: BUILD_METADATA.scalarBundleAvailable,
        bundleSha256: BUILD_METADATA.scalarStandaloneSha256,
        wasmSha256: BUILD_METADATA.wasmScalarSha256,
        unavailableReason: BUILD_METADATA.scalarBundleAvailable
          ? undefined
          : "Scalar bundle was not built.",
      },
      {
        id: "pinned-baseline",
        label: "Pinned Release Baseline",
        role: "baseline",
        bundleUrl: "../baselines/pinned-baseline.js",
        isa: "wasm-simd128",
        supportedModes: ["st", "mt"],
        description: "Optional pinned release baseline bundle.",
        available: false,
        bundleSha256: "missing",
        wasmSha256: "unknown",
        unavailableReason:
          "No pinned release baseline bundle is bundled. Upload a local .js bundle or set GEARBOX_BASELINE_BUNDLE.",
      },
    ];
  }

  private populateStaticDropdowns(): void {
    const scenarios = listScenarios();
    this.sceneSel.innerHTML = "";
    for (const sc of scenarios) {
      const opt = document.createElement("option");
      opt.value = sc.id;
      opt.textContent = `${sc.title} (${sc.id})`;
      this.sceneSel.appendChild(opt);
    }
    this.sceneSel.value = "spinning-oblique-bounce";
    this.syncPresetsForScenario(this.sceneSel.value);

    this.refreshBuildSelectors();

    // Sweep tag filter
    this.sweepTagSel.innerHTML = `<option value="">All Tags (32 scenarios)</option>`;
    for (const tag of listAllScenarioTags()) {
      const opt = document.createElement("option");
      opt.value = tag;
      opt.textContent = tag;
      this.sweepTagSel.appendChild(opt);
    }
    if (listAllScenarioTags().includes("krb")) {
      this.sweepTagSel.value = "krb";
    }
  }

  private refreshBuildSelectors(): void {
    const prevBase = this.baseBuildSel.value;
    const prevCand = this.candBuildSel.value;
    const fill = (sel: HTMLSelectElement) => {
      sel.innerHTML = "";
      for (const entry of this.manifestEntries) {
        const opt = document.createElement("option");
        opt.value = entry.id;
        opt.textContent = entry.available
          ? entry.label
          : `${entry.label} [unavailable]`;
        sel.appendChild(opt);
      }
      for (const [id, blob] of this.localBlobs) {
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = `Local: ${blob.label}`;
        sel.appendChild(opt);
      }
    };
    fill(this.baseBuildSel);
    fill(this.candBuildSel);
    if (prevBase) this.baseBuildSel.value = prevBase;
    if (prevCand) this.candBuildSel.value = prevCand;
  }

  private syncPresetsForScenario(scenarioId: string, presetId?: string): void {
    const sc = getScenario(scenarioId);
    if (!sc) return;
    this.presetSel.innerHTML = "";
    for (const p of sc.presets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      this.presetSel.appendChild(opt);
    }
    const chosen =
      presetId && sc.presets.some((p) => p.id === presetId)
        ? presetId
        : sc.referencePresetId;
    this.presetSel.value = chosen;
    const pObj = sc.presets.find((p) => p.id === chosen) ?? sc.presets[0];
    this.seedInput.value = String(pObj.seed);
    this.stepsInput.value = String(pObj.targetSteps);

    this.cameraSel.innerHTML = "";
    const presets =
      sc.cameraPresets && sc.cameraPresets.length > 0
        ? sc.cameraPresets
        : [sc.camera];
    for (const cam of presets) {
      const opt = document.createElement("option");
      opt.value = cam.id;
      opt.textContent = cam.label;
      this.cameraSel.appendChild(opt);
    }
  }

  private updateModeUiDefaults(mode: ComparisonMode): void {
    const showKnob = (name: string, visible: boolean) => {
      for (const el of document.querySelectorAll<HTMLElement>(
        `[data-knob="${name}"]`,
      )) {
        el.hidden = !visible;
      }
    };
    showKnob("krb", mode === "krb-ablation");
    showKnob("iters", mode === "iteration-sweep");
    showKnob("dt", mode === "timestep-sweep");
    showKnob("mode", mode === "thread-count");
    this.ladderBtn.hidden = mode !== "iteration-sweep";

    if (mode === "krb-ablation" || mode === "iteration-sweep" || mode === "timestep-sweep") {
      this.baseBuildSel.value = "current-simd";
      this.candBuildSel.value = "current-simd";
    } else if (mode === "simd-vs-scalar") {
      this.baseBuildSel.value = "current-simd";
      this.candBuildSel.value = "current-scalar";
    } else if (mode === "release-vs-current") {
      this.baseBuildSel.value = "pinned-baseline";
      this.candBuildSel.value = "current-simd";
    } else if (mode === "thread-count") {
      this.baseBuildSel.value = "current-simd";
      this.candBuildSel.value = "current-simd";
      this.candModeSel.value = "mt";
    }
  }

  private resolveBuildSpec(
    buildId: string,
    requestedMode: "st" | "mt" | "auto" = "st",
  ): BuildSelectionSpec {
    const local = this.localBlobs.get(buildId);
    if (local) {
      return {
        id: buildId,
        label: `Local (${local.label})`,
        variant: "custom",
        bundleUrl: local.url,
        requestedMode,
        expectedSha256: local.sha256,
      };
    }
    const entry = this.manifestEntries.find((e) => e.id === buildId);
    if (!entry) {
      return {
        id: buildId,
        label: buildId,
        variant: "custom",
        requestedMode,
        unavailableReason: `Unknown build ID "${buildId}".`,
      };
    }
    return {
      id: entry.id,
      label: entry.label,
      variant:
        entry.id === "current-scalar"
          ? "scalar-st"
          : entry.id === "current-simd"
            ? "simd-st"
            : "custom",
      bundleUrl: entry.available ? entry.bundleUrl : undefined,
      requestedMode,
      expectedSha256:
        entry.wasmSha256 !== "unknown" && entry.wasmSha256 !== "missing"
          ? entry.wasmSha256
          : entry.bundleSha256,
      unavailableReason: entry.available ? undefined : entry.unavailableReason,
    };
  }

  private readConfigFromControls(): DualComparisonRequest {
    const mode = isComparisonMode(this.modeSel.value)
      ? this.modeSel.value
      : "krb-ablation";
    const scenarioId = this.sceneSel.value || "spinning-oblique-bounce";
    const presetId = this.presetSel.value || undefined;
    const seed = Math.max(0, Math.trunc(Number(this.seedInput.value) || 0));
    const targetSteps = Math.max(
      1,
      Math.trunc(Number(this.stepsInput.value) || 300),
    );

    const candMode: "st" | "mt" =
      mode === "thread-count" && this.candModeSel.value === "mt" ? "mt" : "st";
    const baselineBuild = this.resolveBuildSpec(
      this.baseBuildSel.value || "current-simd",
      "st",
    );
    const candidateBuild = this.resolveBuildSpec(
      this.candBuildSel.value || "current-simd",
      candMode,
    );

    let baselineOverrides: WorldSolverOverrides | undefined;
    let candidateOverrides: WorldSolverOverrides | undefined;
    let candidateDt: number | undefined;

    if (mode === "krb-ablation") {
      baselineOverrides = { hasKrb: true };
      candidateOverrides = { hasKrb: this.candKrbSel.value === "true" };
    } else if (mode === "iteration-sweep") {
      candidateOverrides = {
        velocityIterations: Math.max(
          1,
          Math.trunc(Number(this.candVelInput.value) || 4),
        ),
        positionIterations: Math.max(
          0,
          Math.trunc(Number(this.candPosInput.value) || 2),
        ),
      };
    } else if (mode === "timestep-sweep") {
      const parsedDt = Number(this.candDtInput.value);
      if (Number.isFinite(parsedDt) && parsedDt > 0) {
        candidateDt = parsedDt;
      }
    }

    return {
      mode,
      scenarioId,
      presetId,
      seed,
      targetSteps,
      baselineBuild,
      candidateBuild,
      baselineOverrides,
      candidateOverrides,
      candidateDt,
      pauseOnFirstFailure: false,
    };
  }

  private bindUiEvents(): void {
    this.addListener(this.modeSel, "change", () => {
      if (isComparisonMode(this.modeSel.value)) {
        this.updateModeUiDefaults(this.modeSel.value);
      }
    });

    this.addListener(this.sceneSel, "change", () => {
      this.syncPresetsForScenario(this.sceneSel.value);
    });

    this.addListener(this.presetSel, "change", () => {
      const sc = getScenario(this.sceneSel.value);
      const p = sc?.presets.find((pr) => pr.id === this.presetSel.value);
      if (p) {
        this.seedInput.value = String(p.seed);
        this.stepsInput.value = String(p.targetSteps);
      }
    });

    const handleFileUpload = async (
      input: HTMLInputElement,
      targetSelect: HTMLSelectElement,
      prefix: string,
    ) => {
      const file = input.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const sha256 = await sha256Blob(file);
      const id = `${prefix}-${Date.now()}`;
      this.localBlobs.set(id, { url, label: file.name, sha256 });
      this.refreshBuildSelectors();
      targetSelect.value = id;
    };

    this.addListener(this.baseFileInput, "change", () => {
      void handleFileUpload(this.baseFileInput, this.baseBuildSel, "local-base");
    });
    this.addListener(this.candFileInput, "change", () => {
      void handleFileUpload(this.candFileInput, this.candBuildSel, "local-cand");
    });

    this.addListener(this.applyBtn, "click", () => {
      void this.startComparison(this.readConfigFromControls());
    });

    this.addListener(this.ladderBtn, "click", () => {
      void this.runIterationLadder();
    });

    this.addListener(this.viewSplitBtn, "click", () => this.setViewMode("split"));
    this.addListener(this.viewGhostBtn, "click", () => this.setViewMode("ghost"));

    this.addListener(this.cameraSel, "change", () => {
      const desc = this.orchestrator?.getSceneDescriptor();
      const cam = desc?.cameraPresets.find((c) => c.id === this.cameraSel.value);
      if (cam) this.viewer.setCameraPreset(cam);
    });

    this.addListener(this.playBtn, "click", () => {
      if (this.playing) this.pause();
      else this.play();
    });
    this.addListener(this.step1Btn, "click", () => void this.stepComparison(1));
    this.addListener(this.step10Btn, "click", () => void this.stepComparison(10));
    this.addListener(this.step100Btn, "click", () => void this.stepComparison(100));
    this.addListener(this.resetBtn, "click", () => {
      if (this.activeRequest) {
        void this.startComparison(this.activeRequest);
      }
    });
    this.addListener(this.jumpFailBtn, "click", () => {
      this.jumpToFirstFailure();
    });

    this.addListener(this.scrubber, "input", () => {
      this.pause();
      this.scrubToStep(Number(this.scrubber.value) || 0);
    });

    this.addListener(this.impulseBtn, "click", () => {
      const desc = this.orchestrator?.getSceneDescriptor();
      const dyn = desc?.bodies.find((b) => b.isDynamic);
      if (!dyn) return;
      void this.enqueueSharedAction({
        type: "impulse",
        payload: { bodyId: dyn.id, jx: 4.5, jy: 2.0, jz: 0 },
      });
    });

    this.addListener(this.gravityBtn, "click", () => {
      this.gravityToggled = !this.gravityToggled;
      void this.enqueueSharedAction({
        type: "setGravity",
        payload: { x: 0, y: this.gravityToggled ? -2.0 : -9.81, z: 0 },
      });
    });

    this.addListener(this.exportReproBtn, "click", () => {
      void this.exportCandidateRepro();
    });
    this.addListener(this.copyUrlBtn, "click", () => {
      void this.copyCompareUrl();
    });

    this.addListener(this.sweepFileInput, "change", async () => {
      const file = this.sweepFileInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      this.sweepText.value = text;
      this.loadSweepReport(text);
    });

    this.addListener(this.sweepLoadBtn, "click", () => {
      this.loadSweepReport(this.sweepText.value);
    });

    this.addListener(this.sweepRunBtn, "click", () => {
      void this.runInteractiveBrowserSweep();
    });

    this.addListener(this.sweepTbody, "click", (ev: Event) => {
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

  private async hydrateFromUrlOrDefault(): Promise<void> {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get("mode");
    const reproToken = params.get("repro");
    const jumpParam = params.get("jump");

    let mode: ComparisonMode =
      modeParam && isComparisonMode(modeParam) ? modeParam : "krb-ablation";
    this.modeSel.value = mode;
    this.updateModeUiDefaults(mode);

    let scenarioId = params.get("scene") || "spinning-oblique-bounce";
    let presetId = params.get("preset") || undefined;
    let seed: number | undefined = params.has("seed")
      ? Number(params.get("seed"))
      : undefined;
    let targetSteps: number | undefined = params.has("steps")
      ? Number(params.get("steps"))
      : undefined;
    let actions: StepInputAction[] | undefined;
    let reproParams: Record<string, number | boolean | string> | undefined;
    let candidateOverrides: WorldSolverOverrides | undefined;

    if (reproToken) {
      const decoded = decodeCompactReproUrlToken(reproToken);
      if (decoded.ok) {
        const rep = decoded.report;
        scenarioId = rep.scenario.id;
        presetId = rep.scenario.presetId;
        seed = rep.seed;
        targetSteps = rep.failureStep ?? rep.targetStep;
        actions = rep.actions;
        reproParams = rep.settings.params;
        if (rep.settings.worldOverrides) {
          candidateOverrides = { ...rep.settings.worldOverrides };
        }
        // If repro came from krb-off preset on spinning-oblique-bounce with krb-ablation,
        // ensure baseline has KRB ON and candidate has KRB OFF.
        if (mode === "krb-ablation" && presetId === "krb-off") {
          presetId = getScenario(scenarioId)?.referencePresetId ?? presetId;
          candidateOverrides = { ...(candidateOverrides ?? {}), hasKrb: false };
        }
      }
    }

    if (getScenario(scenarioId)) {
      this.sceneSel.value = scenarioId;
      this.syncPresetsForScenario(scenarioId, presetId);
    }
    if (seed !== undefined && Number.isFinite(seed)) {
      this.seedInput.value = String(Math.max(0, Math.trunc(seed)));
    }
    if (targetSteps !== undefined && Number.isFinite(targetSteps) && targetSteps > 0) {
      this.stepsInput.value = String(Math.trunc(targetSteps));
    }

    if (params.has("bBuild")) {
      const bId = params.get("bBuild")!;
      if (this.manifestEntries.some((e) => e.id === bId)) {
        this.baseBuildSel.value = bId;
      }
    }
    if (params.has("cBuild")) {
      const cId = params.get("cBuild")!;
      if (this.manifestEntries.some((e) => e.id === cId)) {
        this.candBuildSel.value = cId;
      }
    }
    if (params.has("cKrb")) {
      const val = params.get("cKrb") === "true";
      this.candKrbSel.value = String(val);
      candidateOverrides = { ...(candidateOverrides ?? {}), hasKrb: val };
    }
    if (params.has("cVel")) {
      const v = Number(params.get("cVel"));
      if (Number.isInteger(v) && v >= 1) {
        this.candVelInput.value = String(v);
        candidateOverrides = {
          ...(candidateOverrides ?? {}),
          velocityIterations: v,
        };
      }
    }
    if (params.has("cPos")) {
      const p = Number(params.get("cPos"));
      if (Number.isInteger(p) && p >= 0) {
        this.candPosInput.value = String(p);
        candidateOverrides = {
          ...(candidateOverrides ?? {}),
          positionIterations: p,
        };
      }
    }
    if (params.has("cDt")) {
      const d = Number(params.get("cDt"));
      if (Number.isFinite(d) && d > 0) {
        this.candDtInput.value = String(d);
      }
    }
    if (params.get("cMode") === "mt" || params.get("cMode") === "st") {
      this.candModeSel.value = params.get("cMode")!;
    }

    const req = this.readConfigFromControls();
    if (actions && actions.length > 0) req.actions = actions;
    if (reproParams) req.params = reproParams;
    if (candidateOverrides) {
      req.candidateOverrides = {
        ...(req.candidateOverrides ?? {}),
        ...candidateOverrides,
      };
    }

    const shouldJump = jumpParam === "first-failure";
    await this.startComparison(req, { autoJumpToFirstFailure: shouldJump });
  }

  async startComparison(
    request: DualComparisonRequest,
    opts: { autoJumpToFirstFailure?: boolean } = {},
  ): Promise<ComparisonSummary> {
    this.pause();
    this.gravityToggled = false;
    this.ladderCard.hidden = true;

    if (this.orchestrator) {
      await this.orchestrator.dispose();
      this.orchestrator = null;
      this.baseClient = null;
      this.candClient = null;
    }

    // Sync controls to incoming request (important when called programmatically via __gearboxCompareTest)
    this.modeSel.value = request.mode;
    this.updateModeUiDefaults(request.mode);
    if (getScenario(request.scenarioId)) {
      this.sceneSel.value = request.scenarioId;
      this.syncPresetsForScenario(request.scenarioId, request.presetId);
    }
    if (request.seed !== undefined) this.seedInput.value = String(request.seed);
    if (request.targetSteps !== undefined) {
      this.stepsInput.value = String(request.targetSteps);
    }
    if (request.baselineBuild?.id && this.manifestEntries.some((e) => e.id === request.baselineBuild!.id)) {
      this.baseBuildSel.value = request.baselineBuild.id;
    }
    if (request.candidateBuild?.id && this.manifestEntries.some((e) => e.id === request.candidateBuild!.id)) {
      this.candBuildSel.value = request.candidateBuild.id;
    }

    // Ensure browser BuildSelectionSpec always has resolved manifest info if caller passed partial spec or omitted it
    const normalizedReq: DualComparisonRequest = {
      ...request,
      baselineBuild:
        request.baselineBuild ??
        this.resolveBuildSpec(
          request.mode === "release-vs-current"
            ? "pinned-baseline"
            : "current-simd",
          "st",
        ),
      candidateBuild:
        request.candidateBuild ??
        this.resolveBuildSpec(
          request.mode === "simd-vs-scalar"
            ? "current-scalar"
            : "current-simd",
          request.mode === "thread-count" ? "mt" : "st",
        ),
    };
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
    this.scrubber.value = String(rec.step);
    const maxStep = this.orchestrator.getCurrentTick();
    this.stepReadout.textContent = `${rec.step} / ${maxStep}`;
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
    this.scrubber.value = String(rec.step);
    this.stepReadout.textContent = `${rec.step} / ${this.orchestrator.getCurrentTick()}`;
    const checks = [
      ...(rec.candidate.firstFailure?.failedChecks ?? rec.candidate.failedInvariants),
      ...(rec.baseline.firstFailure?.failedChecks ?? rec.baseline.failedInvariants),
    ].map((c) => ({ id: c.id, label: c.label, step: c.step }));
    return { jumped: true, step: rec.step, failedChecks: checks };
  }

  setViewMode(mode: CompareViewMode): void {
    this.viewSplitBtn.setAttribute("aria-pressed", String(mode === "split"));
    this.viewGhostBtn.setAttribute("aria-pressed", String(mode === "ghost"));
    this.viewer.setViewMode(mode);
  }

  private play(): void {
    if (this.playing || !this.orchestrator) return;
    this.playing = true;
    this.playBtn.textContent = "Pause";
    this.playBtn.setAttribute("aria-pressed", "true");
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
    this.playBtn.textContent = "Play";
    this.playBtn.setAttribute("aria-pressed", "false");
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

    // Build & runtime capability badges
    const b = summary.baselineRuntime;
    const c = summary.candidateRuntime;
    this.badgesEl.innerHTML = "";
    const addBadge = (text: string, cls = "badge") => {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      this.badgesEl.appendChild(span);
    };
    addBadge(
      `Baseline: ${b.buildHash.slice(0, 10)} · ${b.actualMode.toUpperCase()} (${b.threads}t) · ${b.available ? "READY" : "UNAVAILABLE"}`,
    );
    addBadge(
      `Candidate: ${c.buildHash.slice(0, 10)} · ${c.actualMode.toUpperCase()} (${c.threads}t) · ${c.available ? "READY" : "UNAVAILABLE"}`,
    );
    addBadge(`COI: ${b.crossOriginIsolated ? "ON" : "OFF"}`);
    addBadge(`Isolated Iframes: ${getActiveRuntimeIframeCount()}`);
    if (summary.sameBinaryEnforced) {
      addBadge(
        summary.sameBinaryVerified
          ? "Same-Binary Verified"
          : "Same-Binary Unverified",
      );
    }
    if (summary.stepRatioDisclosure) {
      addBadge(
        `Aligned ${summary.stepRatioDisclosure.baselineStepsPerTick}:${summary.stepRatioDisclosure.candidateStepsPerTick}`,
      );
    }

    // Verdict banner
    this.verdictBanner.setAttribute("data-classification", summary.classification);
    this.verdictPill.textContent = summary.classification;
    this.verdictTitle.textContent = summary.reason;

    const details: string[] = [
      `Step ${summary.completedSteps}/${summary.targetSteps}`,
      `Max Δpos: ${summary.peakMaxPositionDiffM.toExponential(2)} m`,
      `Max Δorient: ${summary.peakMaxOrientationDiffDeg.toFixed(2)}°`,
      `First divergence: ${summary.firstDivergenceStep ?? "none"}`,
      `First failed invariant: ${summary.firstFailedInvariantStep ?? "none"}`,
    ];
    if (summary.candidateFailedIds.length > 0) {
      details.push(`Candidate failed: ${summary.candidateFailedIds.join(", ")}`);
    }
    if (summary.baselineFailedIds.length > 0) {
      details.push(`Baseline failed: ${summary.baselineFailedIds.join(", ")}`);
    }
    if (summary.stepRatioDisclosure) {
      details.push(summary.stepRatioDisclosure.note);
    }
    this.verdictDetail.textContent = details.join(" · ");

    // Scrubber & jump button
    this.scrubber.max = String(maxStep);
    this.scrubber.value = String(maxStep);
    this.stepReadout.textContent = `${maxStep} / ${maxStep}`;
    this.jumpFailBtn.disabled = summary.firstFailedInvariantStep === null;

    // Diff charts
    this.diffCharts.update(history, {
      firstDivergenceStep: summary.firstDivergenceStep,
      firstFailedInvariantStep: summary.firstFailedInvariantStep,
    });
  }

  private async runIterationLadder(): Promise<void> {
    const req = this.readConfigFromControls();
    this.ladderBtn.disabled = true;
    this.ladderBtn.textContent = "Running Ladder…";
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
      this.ladderCard.hidden = false;
      this.ladderBody.innerHTML = "";
      for (const r of results) {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong>${r.rung.label}</strong></td>
          <td class="mono">${r.classification}</td>
          <td>${r.candidatePassed ? "PASS" : "FAIL"}</td>
          <td class="mono">${r.firstFailedInvariantStep ?? "—"}</td>
          <td class="mono">${r.peakMaxPositionDiffM.toExponential(2)}</td>
          <td class="mono">${r.peakMaxMeasurementDiff.toExponential(2)}</td>
          <td class="mono">${r.meanPhysicsStepMs.toFixed(3)}</td>
        `;
        this.ladderBody.appendChild(tr);
      }
    } finally {
      this.ladderBtn.disabled = false;
      this.ladderBtn.textContent = "Run Iteration Ladder";
    }
  }

  private async exportCandidateRepro(): Promise<void> {
    if (!this.orchestrator || !this.activeSummary?.candidateRuntime.available) {
      return;
    }
    const report = await this.orchestrator.exportSideReproReport("candidate");
    const blob = new Blob([JSON.stringify(report, null, 2) + "\n"], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gearbox3d-compare-repro-${report.scenario.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  private async copyCompareUrl(): Promise<void> {
    if (!this.orchestrator || !this.activeSummary) return;
    const params = new URLSearchParams();
    params.set("mode", this.activeSummary.mode);
    if (this.activeSummary.candidateRuntime.available) {
      const rep = await this.orchestrator.exportSideReproReport("candidate");
      const enc = encodeCompactReproUrlToken(rep);
      if (!enc.tooLarge) {
        params.set("repro", enc.token);
      } else {
        params.set("scene", this.activeSummary.scenarioId);
        params.set("preset", this.activeSummary.presetId);
        params.set("seed", String(this.activeSummary.seed));
      }
    } else {
      params.set("scene", this.activeSummary.scenarioId);
      params.set("preset", this.activeSummary.presetId);
      params.set("seed", String(this.activeSummary.seed));
    }
    if (this.activeSummary.firstFailedInvariantStep !== null) {
      params.set("jump", "first-failure");
    }
    const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      this.copyUrlBtn.textContent = "Copied!";
      setTimeout(() => {
        this.copyUrlBtn.textContent = "Copy Compare URL";
      }, 1600);
    } catch {
      window.history.replaceState(null, "", `?${params.toString()}`);
    }
  }

  loadSweepReport(input: string | SweepReportV1): SweepReportV1["summary"] {
    const parsed = parseSweepReport(input);
    if (!parsed.ok) {
      this.sweepErrorEl.textContent = parsed.error;
      this.sweepErrorEl.hidden = false;
      throw new Error(parsed.error);
    }
    this.sweepErrorEl.hidden = true;
    this.loadedSweepReport = parsed.report;
    this.renderSweepReport(parsed.report);
    return parsed.report.summary;
  }

  private renderSweepReport(report: SweepReportV1): void {
    const s = report.summary;
    this.sweepSummaryEl.innerHTML = "";
    const addBadge = (txt: string) => {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = txt;
      this.sweepSummaryEl.appendChild(b);
    };
    addBadge(`${s.totalCases} cases`);
    addBadge(`${s.passedCases} passed`);
    if (s.failedCases > 0) addBadge(`${s.failedCases} failed`);
    if (s.regressionCases > 0) addBadge(`${s.regressionCases} regressions`);
    if (s.chaoticDivergenceCases > 0) {
      addBadge(`${s.chaoticDivergenceCases} chaotic`);
    }
    if (s.unavailableCases > 0) addBadge(`${s.unavailableCases} unavailable`);

    this.sweepTbody.innerHTML = "";
    for (const c of report.cases) {
      const tr = document.createElement("tr");
      tr.setAttribute("data-case-id", c.caseId);

      const failedText =
        c.failedInvariants.length > 0
          ? c.failedInvariants.map((f) => `${f.id}@${f.step}`).join(", ")
          : c.errorMessage ?? "—";

      const tdCase = document.createElement("td");
      tdCase.innerHTML = `<strong>${c.scenarioTitle}</strong><div class="mono mono-dim">${c.caseId}</div>`;

      const tdStatus = document.createElement("td");
      const pill = document.createElement("span");
      pill.className = `cmp-status-pill cmp-status-${c.status}`;
      pill.textContent = c.status;
      tdStatus.appendChild(pill);

      const tdClass = document.createElement("td");
      tdClass.className = "mono";
      tdClass.textContent = c.classification ?? "single";

      const tdFail = document.createElement("td");
      tdFail.className = "mono";
      tdFail.textContent =
        c.firstFailureStep !== null ? String(c.firstFailureStep) : "—";

      const tdDiff = document.createElement("td");
      tdDiff.className = "mono";
      tdDiff.textContent = c.maxPositionDiffM.toExponential(2);

      const tdChecks = document.createElement("td");
      tdChecks.className = "mono";
      tdChecks.textContent = failedText;

      const tdAct = document.createElement("td");
      const actWrap = document.createElement("div");
      actWrap.className = "cmp-row-actions";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "pill-btn btn-xs pill-primary";
      openBtn.setAttribute("data-open-case", c.caseId);
      openBtn.textContent =
        c.firstFailureStep !== null
          ? "Open First Failure in Compare"
          : "Open in Compare";
      actWrap.appendChild(openBtn);

      const exLink = document.createElement("a");
      exLink.className = "pill-btn btn-xs";
      exLink.href =
        c.examplesReproLink ??
        `../examples/?scene=${encodeURIComponent(c.scenarioId)}&preset=${encodeURIComponent(c.presetId)}&seed=${c.seed}`;
      exLink.textContent = "Open in Examples";
      actWrap.appendChild(exLink);

      tdAct.appendChild(actWrap);
      tr.append(tdCase, tdStatus, tdClass, tdFail, tdDiff, tdChecks, tdAct);
      this.sweepTbody.appendChild(tr);
    }
  }

  async openSweepCase(caseId: string): Promise<ComparisonSummary> {
    const report = this.loadedSweepReport;
    if (!report) {
      throw new Error("No sweep report is loaded.");
    }
    const found: SweepCaseResult | undefined = report.cases.find(
      (c) => c.caseId === caseId,
    );
    if (!found) {
      throw new Error(`Sweep case "${caseId}" not found.`);
    }

    const mode: ComparisonMode =
      found.compareQuery?.mode ??
      (found.compareMode !== "none"
        ? found.compareMode
        : found.presetId === "krb-off"
          ? "krb-ablation"
          : "release-vs-current");

    const baseId =
      found.compareQuery?.bBuild ??
      (mode === "release-vs-current" ? "pinned-baseline" : "current-simd");
    const candId =
      found.compareQuery?.cBuild ??
      (mode === "simd-vs-scalar" ? "current-scalar" : "current-simd");
    const candMode = found.compareQuery?.cMode ?? (mode === "thread-count" ? "mt" : "st");

    let candidateOverrides: WorldSolverOverrides | undefined =
      found.reproReport?.settings.worldOverrides
        ? { ...found.reproReport.settings.worldOverrides }
        : undefined;
    if (found.compareQuery?.cKrb !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        hasKrb: found.compareQuery.cKrb,
      };
    }
    if (found.compareQuery?.cVel !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        velocityIterations: found.compareQuery.cVel,
      };
    }
    if (found.compareQuery?.cPos !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        positionIterations: found.compareQuery.cPos,
      };
    }

    const presetId =
      mode === "krb-ablation" && found.presetId === "krb-off"
        ? getScenario(found.scenarioId)?.referencePresetId ?? found.presetId
        : found.presetId;

    const req: DualComparisonRequest = {
      mode,
      scenarioId: found.scenarioId,
      presetId,
      seed: found.seed,
      targetSteps: found.firstFailureStep ?? found.targetSteps,
      baselineBuild: this.resolveBuildSpec(baseId, "st"),
      candidateBuild: this.resolveBuildSpec(candId, candMode),
      candidateDt: found.compareQuery?.cDt,
      candidateOverrides,
      actions: found.reproReport?.actions,
      pauseOnFirstFailure: found.firstFailureStep !== null,
    };

    return this.startComparison(req, {
      autoJumpToFirstFailure: found.firstFailureStep !== null,
    });
  }

  private async runInteractiveBrowserSweep(): Promise<void> {
    this.sweepRunBtn.disabled = true;
    this.sweepProgressEl.textContent = "Running sweep…";
    try {
      const tag = this.sweepTagSel.value;
      const presets =
        this.sweepPresetsSel.value === "all" ? "all" : "reference";
      const seeds = this.sweepSeedsInput.value
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0);

      const mode = isComparisonMode(this.modeSel.value)
        ? this.modeSel.value
        : "krb-ablation";
      const currentReq = this.readConfigFromControls();

      const report = await runSweep(
        {
          tags: tag ? [tag] : undefined,
          presets,
          seeds: seeds.length > 0 ? seeds : undefined,
          compareMode: mode,
          baselineBuild: currentReq.baselineBuild,
          candidateBuild: currentReq.candidateBuild,
          baselineOverrides: currentReq.baselineOverrides,
          candidateOverrides: currentReq.candidateOverrides,
          candidateDt: currentReq.candidateDt,
          siteBaseUrl: "../",
          onCaseProgress: ({ index, total, caseId, status }) => {
            this.sweepProgressEl.textContent = `${index}/${total} ${caseId} (${status})`;
          },
        },
        {
          createClient: (side) => new IframeRuntimeClient(side),
        },
      );
      this.loadedSweepReport = report;
      this.renderSweepReport(report);
      this.sweepProgressEl.textContent = `Done (${report.summary.totalCases} cases in ${(report.summary.durationMs / 1000).toFixed(1)}s)`;
    } catch (err) {
      this.sweepErrorEl.textContent = (err as Error).message;
      this.sweepErrorEl.hidden = false;
    } finally {
      this.sweepRunBtn.disabled = false;
    }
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

    for (const [, blob] of this.localBlobs) {
      try {
        URL.revokeObjectURL(blob.url);
      } catch {
        // ignore
      }
    }
    this.localBlobs.clear();
  }

  private installTestHook(): void {
    const hook: GearboxCompareTestHook = {
      getState: () => {
        const s = this.activeSummary;
        return {
          ready: this.ready,
          mode: s?.mode ?? (this.modeSel.value as ComparisonMode),
          scenarioId: s?.scenarioId ?? this.sceneSel.value,
          presetId: s?.presetId ?? this.presetSel.value,
          seed: s?.seed ?? (Number(this.seedInput.value) || 0),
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

const controller = new ComparePageController();
controller.boot().catch((err) => {
  console.error("Failed to boot /compare/:", err);
});
