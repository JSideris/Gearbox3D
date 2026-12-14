import { BUILD_METADATA } from "virtual:build-metadata";
import type { DualBuildOrchestrator } from "../../compare/dual-runner.js";
import {
  isComparisonMode,
  type BaselineManifest,
  type BaselineManifestEntry,
  type BuildSelectionSpec,
  type ComparisonMode,
  type ComparisonSummary,
  type DualComparisonRequest,
} from "../../compare/types.js";
import {
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
} from "../../runner/repro-report.js";
import type { WorldSolverOverrides } from "../../runner/scenario-runner.js";
import { getScenario } from "../../scenarios/registry.js";
import type { StepInputAction } from "../../scenarios/types.js";
import {
  applyModeUiDefaults,
  syncPresetsForScenario,
  type CompareDom,
  type LocalBuildBlob,
} from "./dom.js";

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

export class BuildCatalog {
  private manifestEntries: BaselineManifestEntry[] = [];
  private readonly localBlobs = new Map<string, LocalBuildBlob>();

  async loadManifest(): Promise<void> {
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

  async registerLocalUpload(file: File, prefix: string): Promise<string> {
    const url = URL.createObjectURL(file);
    const sha256 = await sha256Blob(file);
    const id = `${prefix}-${Date.now()}`;
    this.localBlobs.set(id, { url, label: file.name, sha256 });
    return id;
  }

  revokeLocalBlobs(): void {
    for (const [, blob] of this.localBlobs) {
      try {
        URL.revokeObjectURL(blob.url);
      } catch {
        // ignore
      }
    }
    this.localBlobs.clear();
  }

  resolveBuildSpec(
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

  hasManifestEntry(buildId: string): boolean {
    return this.manifestEntries.some((e) => e.id === buildId);
  }

  getManifestEntries(): readonly BaselineManifestEntry[] {
    return this.manifestEntries;
  }

  getLocalBlobs(): ReadonlyMap<string, LocalBuildBlob> {
    return this.localBlobs;
  }
}

export function readConfigFromControls(
  dom: CompareDom,
  catalog: BuildCatalog,
): DualComparisonRequest {
  const mode = isComparisonMode(dom.modeSel.value)
    ? dom.modeSel.value
    : "krb-ablation";
  const scenarioId = dom.sceneSel.value || "spinning-oblique-bounce";
  const presetId = dom.presetSel.value || undefined;
  const seed = Math.max(0, Math.trunc(Number(dom.seedInput.value) || 0));
  const targetSteps = Math.max(
    1,
    Math.trunc(Number(dom.stepsInput.value) || 300),
  );

  const candMode: "st" | "mt" =
    mode === "thread-count" && dom.candModeSel.value === "mt" ? "mt" : "st";
  const baselineBuild = catalog.resolveBuildSpec(
    dom.baseBuildSel.value || "current-simd",
    "st",
  );
  const candidateBuild = catalog.resolveBuildSpec(
    dom.candBuildSel.value || "current-simd",
    candMode,
  );

  let baselineOverrides: WorldSolverOverrides | undefined;
  let candidateOverrides: WorldSolverOverrides | undefined;
  let candidateDt: number | undefined;

  if (mode === "krb-ablation") {
    baselineOverrides = { hasKrb: true };
    candidateOverrides = { hasKrb: dom.candKrbSel.value === "true" };
  } else if (mode === "iteration-sweep") {
    candidateOverrides = {
      velocityIterations: Math.max(
        1,
        Math.trunc(Number(dom.candVelInput.value) || 4),
      ),
      positionIterations: Math.max(
        0,
        Math.trunc(Number(dom.candPosInput.value) || 2),
      ),
    };
  } else if (mode === "timestep-sweep") {
    const parsedDt = Number(dom.candDtInput.value);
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

export function syncControlsAndNormalizeRequest(
  dom: CompareDom,
  catalog: BuildCatalog,
  request: DualComparisonRequest,
): DualComparisonRequest {
  dom.modeSel.value = request.mode;
  applyModeUiDefaults(dom, request.mode);
  if (getScenario(request.scenarioId)) {
    dom.sceneSel.value = request.scenarioId;
    syncPresetsForScenario(dom, request.scenarioId, request.presetId);
  }
  if (request.seed !== undefined) dom.seedInput.value = String(request.seed);
  if (request.targetSteps !== undefined) {
    dom.stepsInput.value = String(request.targetSteps);
  }
  if (
    request.baselineBuild?.id &&
    catalog.hasManifestEntry(request.baselineBuild.id)
  ) {
    dom.baseBuildSel.value = request.baselineBuild.id;
  }
  if (
    request.candidateBuild?.id &&
    catalog.hasManifestEntry(request.candidateBuild.id)
  ) {
    dom.candBuildSel.value = request.candidateBuild.id;
  }

  return {
    ...request,
    baselineBuild:
      request.baselineBuild ??
      catalog.resolveBuildSpec(
        request.mode === "release-vs-current"
          ? "pinned-baseline"
          : "current-simd",
        "st",
      ),
    candidateBuild:
      request.candidateBuild ??
      catalog.resolveBuildSpec(
        request.mode === "simd-vs-scalar" ? "current-scalar" : "current-simd",
        request.mode === "thread-count" ? "mt" : "st",
      ),
  };
}

export function hydrateRequestFromSearch(
  dom: CompareDom,
  catalog: BuildCatalog,
  search: string,
): { request: DualComparisonRequest; autoJumpToFirstFailure: boolean } {
  const params = new URLSearchParams(search);
  const modeParam = params.get("mode");
  const reproToken = params.get("repro");
  const jumpParam = params.get("jump");

  const mode: ComparisonMode =
    modeParam && isComparisonMode(modeParam) ? modeParam : "krb-ablation";
  dom.modeSel.value = mode;
  applyModeUiDefaults(dom, mode);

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
    dom.sceneSel.value = scenarioId;
    syncPresetsForScenario(dom, scenarioId, presetId);
  }
  if (seed !== undefined && Number.isFinite(seed)) {
    dom.seedInput.value = String(Math.max(0, Math.trunc(seed)));
  }
  if (
    targetSteps !== undefined &&
    Number.isFinite(targetSteps) &&
    targetSteps > 0
  ) {
    dom.stepsInput.value = String(Math.trunc(targetSteps));
  }

  if (params.has("bBuild")) {
    const bId = params.get("bBuild")!;
    if (catalog.hasManifestEntry(bId)) {
      dom.baseBuildSel.value = bId;
    }
  }
  if (params.has("cBuild")) {
    const cId = params.get("cBuild")!;
    if (catalog.hasManifestEntry(cId)) {
      dom.candBuildSel.value = cId;
    }
  }
  if (params.has("cKrb")) {
    const val = params.get("cKrb") === "true";
    dom.candKrbSel.value = String(val);
    candidateOverrides = { ...(candidateOverrides ?? {}), hasKrb: val };
  }
  if (params.has("cVel")) {
    const v = Number(params.get("cVel"));
    if (Number.isInteger(v) && v >= 1) {
      dom.candVelInput.value = String(v);
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        velocityIterations: v,
      };
    }
  }
  if (params.has("cPos")) {
    const p = Number(params.get("cPos"));
    if (Number.isInteger(p) && p >= 0) {
      dom.candPosInput.value = String(p);
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        positionIterations: p,
      };
    }
  }
  if (params.has("cDt")) {
    const d = Number(params.get("cDt"));
    if (Number.isFinite(d) && d > 0) {
      dom.candDtInput.value = String(d);
    }
  }
  if (params.get("cMode") === "mt" || params.get("cMode") === "st") {
    dom.candModeSel.value = params.get("cMode")!;
  }

  const req = readConfigFromControls(dom, catalog);
  if (actions && actions.length > 0) req.actions = actions;
  if (reproParams) req.params = reproParams;
  if (candidateOverrides) {
    req.candidateOverrides = {
      ...(req.candidateOverrides ?? {}),
      ...candidateOverrides,
    };
  }

  return {
    request: req,
    autoJumpToFirstFailure: jumpParam === "first-failure",
  };
}

export async function exportCandidateReproFile(
  orchestrator: DualBuildOrchestrator,
  summary: ComparisonSummary,
): Promise<void> {
  if (!summary.candidateRuntime.available) {
    return;
  }
  const report = await orchestrator.exportSideReproReport("candidate");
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

export async function copyCompareShareUrl(
  dom: CompareDom,
  orchestrator: DualBuildOrchestrator,
  summary: ComparisonSummary,
): Promise<void> {
  const params = new URLSearchParams();
  params.set("mode", summary.mode);
  if (summary.candidateRuntime.available) {
    const rep = await orchestrator.exportSideReproReport("candidate");
    const enc = encodeCompactReproUrlToken(rep);
    if (!enc.tooLarge) {
      params.set("repro", enc.token);
    } else {
      params.set("scene", summary.scenarioId);
      params.set("preset", summary.presetId);
      params.set("seed", String(summary.seed));
    }
  } else {
    params.set("scene", summary.scenarioId);
    params.set("preset", summary.presetId);
    params.set("seed", String(summary.seed));
  }
  if (summary.firstFailedInvariantStep !== null) {
    params.set("jump", "first-failure");
  }
  const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
  try {
    await navigator.clipboard.writeText(url);
    dom.copyUrlBtn.textContent = "Copied!";
    setTimeout(() => {
      dom.copyUrlBtn.textContent = "Copy Compare URL";
    }, 1600);
  } catch {
    window.history.replaceState(null, "", `?${params.toString()}`);
  }
}
