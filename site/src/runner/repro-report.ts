import { BUILD_METADATA, type BuildMetadata } from "virtual:build-metadata";
import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { RenderMode } from "../renderer/types.js";
import { getScenario } from "../scenarios/registry.js";
import type {
  InvariantResult,
  ParameterValue,
  StepInputAction,
} from "../scenarios/types.js";
import type {
  AnomalyMonitorConfig,
  PartialAnomalyMonitorConfig,
} from "./anomaly-monitor.js";
import type { RuntimeCapabilities } from "./engine-loader.js";
import {
  ScenarioRunner,
  type PhysicsEventRecord,
  type RunSummary,
  type WorldSolverOverrides,
} from "./scenario-runner.js";

export const REPRO_SCHEMA_VERSION = 1 as const;
export const COMPACT_URL_MAX_CHARS = 1800;

export interface ReproBuildInfo {
  packageVersion: string;
  gitCommit: string;
  wasmStSha256: string;
  wasmMtSha256: string;
  standaloneSha256: string;
}

export interface ReproRuntimeInfo extends RuntimeCapabilities {
  userAgent?: string;
  nodeVersion?: string;
}

export interface ReproSettings {
  params: Record<string, ParameterValue>;
  gravity: [number, number, number];
  hasKrb: boolean;
  velocityIterations: number;
  positionIterations: number;
  diagnosticsEnabled: boolean;
  monitors?: PartialAnomalyMonitorConfig | AnomalyMonitorConfig;
  worldOverrides?: WorldSolverOverrides;
}

export interface ReproObservedData {
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  failedInvariants: InvariantResult[];
  affectedBodyIds: number[];
  recentEvents?: PhysicsEventRecord[];
}

export interface ReproReportV1 {
  schemaVersion: 1;
  kind: "gearbox3d-repro";
  createdAt: string;
  scenario: {
    id: string;
    revision: number;
    presetId: string;
  };
  seed: number;
  dt: number;
  targetStep: number;
  failureStep: number | null;
  settings: ReproSettings;
  build: ReproBuildInfo;
  runtime: ReproRuntimeInfo;
  actions: StepInputAction[];
  selectedBodyId: number | null;
  cameraPresetId?: string;
  renderMode?: RenderMode;
  observed: ReproObservedData;
}

export type ReproWarningCode =
  | "incompatible-revision"
  | "build-hash-mismatch"
  | "runtime-mode-mismatch"
  | "unavailable-build";

export interface ReproWarning {
  code: ReproWarningCode;
  message: string;
}

export type ReproStatus =
  | "reproduced-failure"
  | "failure-did-not-reproduce"
  | "reproduced-pass"
  | "unexpected-failure";

export interface ReproMeasurementDiff {
  key: string;
  reported: number;
  reproduced: number;
  diff: number;
}

export interface ReproVerificationResult {
  reproduced: boolean;
  status: ReproStatus;
  warnings: ReproWarning[];
  matchedFailedIds: string[];
  unreproducedFailedIds: string[];
  newFailedIds: string[];
  measurementDiffs: ReproMeasurementDiff[];
  maxMeasurementDiff: number;
  runnerSummary: RunSummary;
  runner?: ScenarioRunner;
}

export interface CreateReproMeta {
  runtime: RuntimeCapabilities;
  selectedBodyId?: number | null;
  cameraPresetId?: string;
  renderMode?: RenderMode;
}

function getCurrentBuildInfo(): ReproBuildInfo {
  const m: BuildMetadata = BUILD_METADATA;
  return {
    packageVersion: m.packageVersion,
    gitCommit: m.gitCommit,
    wasmStSha256: m.wasmStSha256,
    wasmMtSha256: m.wasmMtSha256,
    standaloneSha256: m.standaloneSha256,
  };
}

function detectRuntimeExtras(
  runtime: RuntimeCapabilities,
): ReproRuntimeInfo {
  const info: ReproRuntimeInfo = { ...runtime };
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.userAgent === "string"
  ) {
    info.userAgent = navigator.userAgent;
  }
  const proc = (globalThis as { process?: { versions?: { node?: string } } })
    .process;
  if (proc?.versions?.node) {
    info.nodeVersion = proc.versions.node;
  }
  return info;
}

export function createReproReport(
  runner: ScenarioRunner,
  meta: CreateReproMeta,
): ReproReportV1 {
  const scenario = runner.getScenario();
  const cfg = runner.getConfig();
  const env = runner.getEnvironmentState();
  const firstFailure = runner.getFirstFailure();
  const summary = runner.getSummary();
  const currentStep = runner.getStep();
  const failureStep = firstFailure ? firstFailure.step : null;
  const targetStep = failureStep ?? currentStep;

  const failedInvariants = firstFailure
    ? firstFailure.failedChecks
    : summary.failedInvariants;

  const affected = new Set<number>();
  if (firstFailure) {
    for (const id of firstFailure.affectedBodyIds) affected.add(id);
  }
  for (const inv of failedInvariants) {
    if (inv.bodyId !== undefined) affected.add(inv.bodyId);
    if (inv.affectedBodyIds) {
      for (const id of inv.affectedBodyIds) affected.add(id);
    }
  }

  const events = runner.getEvents();
  const recentEvents = events.slice(Math.max(0, events.length - 40));

  const userActions = runner
    .getUserActions()
    .filter((a) => (targetStep === 0 ? a.step === 0 : a.step < targetStep));

  const worldOverrides = runner.getWorldOverrides();
  const report: ReproReportV1 = {
    schemaVersion: REPRO_SCHEMA_VERSION,
    kind: "gearbox3d-repro",
    createdAt: new Date().toISOString(),
    scenario: {
      id: scenario.id,
      revision: scenario.revision,
      presetId: cfg.presetId,
    },
    seed: cfg.seed,
    dt: cfg.dt,
    targetStep,
    failureStep,
    settings: {
      params: { ...cfg.params },
      gravity: [...env.gravity],
      hasKrb: env.hasKrb,
      velocityIterations: env.velocityIterations,
      positionIterations: env.positionIterations,
      diagnosticsEnabled: runner.getDiagnosticsEnabled(),
      monitors: runner.getMonitorConfig(),
      ...(worldOverrides ? { worldOverrides } : {}),
    },
    build: getCurrentBuildInfo(),
    runtime: detectRuntimeExtras(meta.runtime),
    actions: userActions,
    selectedBodyId: meta.selectedBodyId ?? null,
    ...(meta.cameraPresetId ? { cameraPresetId: meta.cameraPresetId } : {}),
    ...(meta.renderMode ? { renderMode: meta.renderMode } : {}),
    observed: {
      measurements: firstFailure
        ? { ...firstFailure.measurements }
        : { ...summary.finalMeasurements },
      invariants: summary.invariants.map((i) => ({ ...i })),
      failedInvariants: failedInvariants.map((i) => ({ ...i })),
      affectedBodyIds: Array.from(affected),
      recentEvents,
    },
  };

  return report;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseReproReport(
  input: unknown,
): { ok: true; report: ReproReportV1 } | { ok: false; error: string } {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON: ${(err as Error).message}`,
      };
    }
  }
  if (!isObject(raw)) {
    return { ok: false, error: "Repro report must be a JSON object." };
  }
  if (raw.kind !== "gearbox3d-repro") {
    return {
      ok: false,
      error: `Invalid repro report kind "${String(raw.kind)}". Expected "gearbox3d-repro".`,
    };
  }
  if (raw.schemaVersion !== REPRO_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported repro schemaVersion ${String(raw.schemaVersion)}. Supported version: ${REPRO_SCHEMA_VERSION}.`,
    };
  }
  if (!isObject(raw.scenario) || typeof raw.scenario.id !== "string" || !raw.scenario.id) {
    return { ok: false, error: "Missing scenario.id in repro report." };
  }
  if (typeof raw.scenario.revision !== "number" || !Number.isFinite(raw.scenario.revision)) {
    return { ok: false, error: "Invalid scenario.revision in repro report." };
  }
  if (typeof raw.scenario.presetId !== "string") {
    return { ok: false, error: "Missing scenario.presetId in repro report." };
  }
  if (typeof raw.seed !== "number" || !Number.isInteger(raw.seed) || raw.seed < 0) {
    return { ok: false, error: "Invalid seed in repro report." };
  }
  if (typeof raw.dt !== "number" || !Number.isFinite(raw.dt) || raw.dt <= 0) {
    return { ok: false, error: "Invalid dt in repro report." };
  }
  if (
    typeof raw.targetStep !== "number" ||
    !Number.isInteger(raw.targetStep) ||
    raw.targetStep < 0
  ) {
    return { ok: false, error: "Invalid targetStep in repro report." };
  }
  if (
    raw.failureStep !== null &&
    (typeof raw.failureStep !== "number" ||
      !Number.isInteger(raw.failureStep) ||
      raw.failureStep < 0)
  ) {
    return { ok: false, error: "Invalid failureStep in repro report." };
  }
  if (!isObject(raw.settings) || !isObject(raw.settings.params)) {
    return { ok: false, error: "Missing settings.params in repro report." };
  }
  if (!Array.isArray(raw.actions)) {
    return { ok: false, error: "Missing actions array in repro report." };
  }
  if (!isObject(raw.observed) || !isObject(raw.observed.measurements)) {
    return { ok: false, error: "Missing observed.measurements in repro report." };
  }
  if (!Array.isArray(raw.observed.failedInvariants)) {
    return {
      ok: false,
      error: "Missing observed.failedInvariants in repro report.",
    };
  }

  return { ok: true, report: raw as unknown as ReproReportV1 };
}

// Isomorphic UTF-8 <-> base64url helpers (works in browser & Node without Node-only imports)
function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(token: string): string {
  const normalized = token.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const b64 = normalized + pad;
  if (typeof atob === "function") {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(b64, "base64").toString("utf8");
}

interface CompactUrlPayload {
  v: 1;
  sc: string;
  rv: number;
  pr: string;
  sd: number;
  dt: number;
  st: number;
  fs: number | null;
  p?: Record<string, ParameterValue>;
  wo?: WorldSolverOverrides;
  d?: boolean;
  m?: PartialAnomalyMonitorConfig;
  a?: StepInputAction[];
  b?: number | null;
  cam?: string;
  rm?: RenderMode;
  bh?: string;
  md?: "st" | "mt";
  obs?: Record<string, number>;
  fi?: Array<{
    id: string;
    l: string;
    o: number;
    e: string;
    s: number;
    u?: string;
    b?: number;
  }>;
}

export function encodeCompactReproUrlToken(report: ReproReportV1): {
  token: string;
  tooLarge: boolean;
  byteLength: number;
} {
  const compact: CompactUrlPayload = {
    v: REPRO_SCHEMA_VERSION,
    sc: report.scenario.id,
    rv: report.scenario.revision,
    pr: report.scenario.presetId,
    sd: report.seed,
    dt: report.dt,
    st: report.targetStep,
    fs: report.failureStep,
    ...(Object.keys(report.settings.params).length > 0
      ? { p: report.settings.params }
      : {}),
    ...(report.settings.worldOverrides &&
    Object.keys(report.settings.worldOverrides).length > 0
      ? { wo: report.settings.worldOverrides }
      : {}),
    ...(report.settings.diagnosticsEnabled ? { d: true } : {}),
    ...(report.actions.length > 0 ? { a: report.actions } : {}),
    ...(report.selectedBodyId !== null ? { b: report.selectedBodyId } : {}),
    ...(report.cameraPresetId ? { cam: report.cameraPresetId } : {}),
    ...(report.renderMode ? { rm: report.renderMode } : {}),
    ...(report.build?.wasmStSha256
      ? { bh: report.build.wasmStSha256.slice(0, 16) }
      : {}),
    ...(report.runtime?.actualMode ? { md: report.runtime.actualMode } : {}),
    obs: report.observed.measurements,
    fi: report.observed.failedInvariants.map((inv) => ({
      id: inv.id,
      l: inv.label,
      o: inv.observed,
      e: inv.expected,
      s: inv.step,
      ...(inv.unit ? { u: inv.unit } : {}),
      ...(inv.bodyId !== undefined ? { b: inv.bodyId } : {}),
    })),
  };

  const json = JSON.stringify(compact);
  const token = toBase64Url(json);
  return {
    token,
    tooLarge: token.length > COMPACT_URL_MAX_CHARS,
    byteLength: token.length,
  };
}

function extractRawReproToken(tokenOrUrl: string): string {
  const trimmed = tokenOrUrl.trim();
  if (!trimmed) return "";
  if (trimmed.includes("repro=")) {
    try {
      const url = trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? new URL(trimmed)
        : new URL(trimmed.startsWith("?") ? `http://local/${trimmed}` : `http://local/?${trimmed}`);
      return url.searchParams.get("repro")?.trim() ?? "";
    } catch {
      const idx = trimmed.indexOf("repro=");
      const tail = trimmed.slice(idx + 6);
      const amp = tail.indexOf("&");
      return decodeURIComponent(amp >= 0 ? tail.slice(0, amp) : tail).trim();
    }
  }
  return trimmed;
}

export function decodeCompactReproUrlToken(
  tokenOrUrl: string,
): { ok: true; report: ReproReportV1 } | { ok: false; error: string } {
  const rawToken = extractRawReproToken(tokenOrUrl);
  if (!rawToken) {
    return { ok: false, error: "Empty reproduction URL token." };
  }

  let parsed: unknown;
  try {
    const decoded = fromBase64Url(rawToken);
    parsed = JSON.parse(decoded);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to decode compact repro token: ${(err as Error).message}`,
    };
  }

  if (!isObject(parsed)) {
    return { ok: false, error: "Compact repro token payload is not an object." };
  }
  if (parsed.v !== REPRO_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported compact repro token version ${String(parsed.v)}.`,
    };
  }
  if (typeof parsed.sc !== "string" || !parsed.sc) {
    return { ok: false, error: "Compact repro token missing scenario ID." };
  }

  const c = parsed as unknown as CompactUrlPayload;
  const failedInvariants: InvariantResult[] = Array.isArray(c.fi)
    ? c.fi.map((f) => ({
        id: f.id,
        label: f.l,
        passed: false,
        observed: f.o,
        expected: f.e,
        step: f.s,
        ...(f.u ? { unit: f.u } : {}),
        ...(f.b !== undefined ? { bodyId: f.b } : {}),
      }))
    : [];

  const affected = new Set<number>();
  for (const inv of failedInvariants) {
    if (inv.bodyId !== undefined) affected.add(inv.bodyId);
  }

  const report: ReproReportV1 = {
    schemaVersion: REPRO_SCHEMA_VERSION,
    kind: "gearbox3d-repro",
    createdAt: new Date().toISOString(),
    scenario: {
      id: c.sc,
      revision: typeof c.rv === "number" ? c.rv : 1,
      presetId: typeof c.pr === "string" ? c.pr : "reference",
    },
    seed: typeof c.sd === "number" ? c.sd : 1,
    dt: typeof c.dt === "number" && c.dt > 0 ? c.dt : 1 / 60,
    targetStep: typeof c.st === "number" ? c.st : 0,
    failureStep: typeof c.fs === "number" ? c.fs : null,
    settings: {
      params: isObject(c.p) ? (c.p as Record<string, ParameterValue>) : {},
      gravity: [0, -9.81, 0],
      hasKrb: c.wo?.hasKrb !== undefined ? Boolean(c.wo.hasKrb) : true,
      velocityIterations: c.wo?.velocityIterations ?? 10,
      positionIterations: c.wo?.positionIterations ?? 4,
      diagnosticsEnabled: Boolean(c.d),
      ...(c.m ? { monitors: c.m } : {}),
      ...(c.wo && isObject(c.wo) ? { worldOverrides: c.wo } : {}),
    },
    build: {
      packageVersion: "compact-url",
      gitCommit: "unknown",
      wasmStSha256: typeof c.bh === "string" ? c.bh : "unknown",
      wasmMtSha256: "unknown",
      standaloneSha256: "unknown",
    },
    runtime: {
      environment: "browser",
      requestedMode: c.md ?? "st",
      actualMode: c.md ?? "st",
      crossOriginIsolated: false,
      sharedArrayBuffer: false,
    },
    actions: Array.isArray(c.a) ? c.a : [],
    selectedBodyId: typeof c.b === "number" ? c.b : null,
    ...(typeof c.cam === "string" ? { cameraPresetId: c.cam } : {}),
    ...(typeof c.rm === "string" ? { renderMode: c.rm } : {}),
    observed: {
      measurements: isObject(c.obs)
        ? (c.obs as Record<string, number>)
        : {},
      invariants: failedInvariants,
      failedInvariants,
      affectedBodyIds: Array.from(affected),
    },
  };

  return parseReproReport(report);
}

export interface VerifyReproductionOptions {
  tolerance?: number;
  keepRunner?: boolean;
  historyCapacity?: number;
  captureEvents?: boolean;
}

export function verifyReproduction(
  engine: Gearbox3D,
  report: ReproReportV1,
  runtime: RuntimeCapabilities,
  opts: VerifyReproductionOptions = {},
): ReproVerificationResult {
  const scenario = getScenario(report.scenario.id);
  if (!scenario) {
    throw new Error(`Unknown scenario "${report.scenario.id}" in repro report.`);
  }

  const warnings: ReproWarning[] = [];
  const currentBuild = getCurrentBuildInfo();

  if (scenario.revision !== report.scenario.revision) {
    warnings.push({
      code: "incompatible-revision",
      message: `Scenario "${scenario.id}" revision mismatch: report is rev ${report.scenario.revision}, current build is rev ${scenario.revision}.`,
    });
  }

  const reportedSt = report.build?.wasmStSha256;
  if (!reportedSt || reportedSt === "unknown" || reportedSt === "missing") {
    warnings.push({
      code: "unavailable-build",
      message: "Repro report does not contain a full WASM build hash.",
    });
  } else if (
    currentBuild.wasmStSha256 !== "missing" &&
    !currentBuild.wasmStSha256.startsWith(reportedSt) &&
    reportedSt !== currentBuild.wasmStSha256
  ) {
    warnings.push({
      code: "build-hash-mismatch",
      message: `WASM ST build hash mismatch: report=${reportedSt.slice(0, 12)}, current=${currentBuild.wasmStSha256.slice(0, 12)}.`,
    });
  }

  if (
    report.runtime?.actualMode &&
    report.runtime.actualMode !== runtime.actualMode
  ) {
    warnings.push({
      code: "runtime-mode-mismatch",
      message: `Runtime mode mismatch: report ran in ${report.runtime.actualMode.toUpperCase()}, replaying in ${runtime.actualMode.toUpperCase()}.`,
    });
  }

  const replayStep = report.failureStep ?? report.targetStep;
  const hadReportedFailure = report.observed.failedInvariants.length > 0;

  const runner = new ScenarioRunner(engine, scenario, {
    presetId: report.scenario.presetId,
    seed: report.seed,
    dt: report.dt,
    params: report.settings.params,
    actions: report.actions,
    enableDiagnostics: report.settings.diagnosticsEnabled,
    monitorOverrides: report.settings.monitors,
    worldOverrides: report.settings.worldOverrides,
    pauseOnFirstFailure: hadReportedFailure,
    historyCapacity: opts.historyCapacity ?? 0,
    captureEvents: opts.captureEvents ?? false,
    telemetryConfig: { maxSamples: Infinity },
  });

  runner.init();
  const summary =
    replayStep > 0
      ? runner.stepMany(replayStep, { stopOnFailure: hadReportedFailure })
      : (() => {
          runner.flushCurrentStepActions();
          return runner.getSummary();
        })();

  const reportedFailIds = new Set(
    report.observed.failedInvariants.map((inv) => inv.id),
  );
  const reproducedFailSource = summary.firstFailure
    ? summary.firstFailure.failedChecks
    : summary.failedInvariants;
  const reproducedFailIds = new Set(reproducedFailSource.map((inv) => inv.id));

  const matchedFailedIds: string[] = [];
  const unreproducedFailedIds: string[] = [];
  const newFailedIds: string[] = [];

  for (const id of reportedFailIds) {
    if (reproducedFailIds.has(id)) matchedFailedIds.push(id);
    else unreproducedFailedIds.push(id);
  }
  for (const id of reproducedFailIds) {
    if (!reportedFailIds.has(id)) newFailedIds.push(id);
  }

  const tolerance = opts.tolerance ?? 1e-4;
  const measurementDiffs: ReproMeasurementDiff[] = [];
  let maxMeasurementDiff = 0;

  for (const [key, repVal] of Object.entries(report.observed.measurements)) {
    const curVal = summary.finalMeasurements[key];
    if (typeof repVal === "number" && typeof curVal === "number") {
      const diff =
        Number.isNaN(repVal) && Number.isNaN(curVal)
          ? 0
          : Math.abs(curVal - repVal);
      if (Number.isFinite(diff) && diff > maxMeasurementDiff) {
        maxMeasurementDiff = diff;
      } else if (!Number.isFinite(diff)) {
        maxMeasurementDiff = Infinity;
      }
      measurementDiffs.push({
        key,
        reported: repVal,
        reproduced: curVal,
        diff,
      });
    }
  }

  let status: ReproStatus;
  let reproduced: boolean;

  if (hadReportedFailure) {
    const allReportedFailsReproduced =
      matchedFailedIds.length === reportedFailIds.size &&
      unreproducedFailedIds.length === 0;
    const sameFailureStep =
      report.failureStep === null ||
      (summary.firstFailure != null &&
        summary.firstFailure.step === report.failureStep);
    reproduced = allReportedFailsReproduced && sameFailureStep;
    status = reproduced ? "reproduced-failure" : "failure-did-not-reproduce";
  } else {
    if (reproducedFailIds.size > 0) {
      reproduced = false;
      status = "unexpected-failure";
    } else {
      reproduced = maxMeasurementDiff <= tolerance;
      status = reproduced ? "reproduced-pass" : "unexpected-failure";
    }
  }

  if (!opts.keepRunner) {
    runner.dispose();
  }

  return {
    reproduced,
    status,
    warnings,
    matchedFailedIds,
    unreproducedFailedIds,
    newFailedIds,
    measurementDiffs,
    maxMeasurementDiff,
    runnerSummary: summary,
    ...(opts.keepRunner ? { runner } : {}),
  };
}
