import type { BuildMetadata } from "virtual:build-metadata";
import type { ReproReportV1 } from "../runner/repro-report.js";
import type {
  BodyStateSnapshot,
  FirstFailureRecord,
  WorldSolverOverrides,
} from "../runner/scenario-runner.js";
import type {
  CameraPreset,
  InvariantResult,
  ParameterValue,
  ScenarioCategory,
  StepInputAction,
} from "../scenarios/types.js";

export type ComparisonMode =
  | "release-vs-current"
  | "local-experiment"
  | "krb-ablation"
  | "simd-vs-scalar"
  | "thread-count"
  | "timestep-sweep"
  | "iteration-sweep";

export const COMPARISON_MODES: readonly ComparisonMode[] = [
  "release-vs-current",
  "local-experiment",
  "krb-ablation",
  "simd-vs-scalar",
  "thread-count",
  "timestep-sweep",
  "iteration-sweep",
] as const;

export function isComparisonMode(value: string): value is ComparisonMode {
  return (COMPARISON_MODES as readonly string[]).includes(value);
}

export type ComparisonSide = "baseline" | "candidate";

export interface BaselineManifestEntry {
  id: string;
  label: string;
  role: "current" | "diagnostic" | "baseline" | "local";
  bundleUrl: string;
  isa: string;
  supportedModes: Array<"st" | "mt">;
  description: string;
  available: boolean;
  bundleSha256: string;
  wasmSha256: string;
  unavailableReason?: string;
}

export interface BaselineManifest {
  schemaVersion: number;
  generatedAt: string;
  gitCommit: string;
  packageVersion: string;
  entries: BaselineManifestEntry[];
}

export interface BuildSelectionSpec {
  id: string;
  label: string;
  variant?: "simd-st" | "scalar-st" | "custom";
  bundleUrl?: string;
  jsGluePath?: string;
  wasmPath?: string;
  gearboxModulePath?: string;
  requestedMode?: "st" | "mt" | "auto";
  expectedSha256?: string;
  unavailableReason?: string;
}

export interface RuntimeSideConfig {
  side: ComparisonSide;
  build: BuildSelectionSpec;
  scenarioId: string;
  presetId?: string;
  seed?: number;
  dt?: number;
  targetSteps?: number;
  params?: Record<string, ParameterValue>;
  worldOverrides?: WorldSolverOverrides;
  actions?: StepInputAction[];
  enableDiagnostics?: boolean;
  pauseOnFirstFailure?: boolean;
}

export interface RuntimeInfoSummary {
  side: ComparisonSide;
  buildId: string;
  buildLabel: string;
  buildHash: string;
  environment: "node" | "browser";
  requestedMode: "st" | "mt" | "auto";
  actualMode: "st" | "mt";
  threads: number;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  available: boolean;
  unavailableReason?: string;
  worldOverrides?: WorldSolverOverrides;
  dt: number;
}

export interface SerializedFixtureShape {
  shape:
    | "box"
    | "sphere"
    | "capsule"
    | "cylinder"
    | "plane"
    | "hull"
    | "mesh"
    | "heightfield";
  localPos: [number, number, number];
  localQuat: [number, number, number, number];
  size?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  normal?: [number, number, number];
  vertices?: number[];
  indices?: number[];
  isSensor?: boolean;
}

export interface SerializedBodyVisual {
  id: number;
  internalId: number;
  isDynamic: boolean;
  colorIndex: number;
  colorHex?: number;
  hiddenInShowcase?: boolean;
  fixtures: SerializedFixtureShape[];
}

export interface SceneRenderDescriptor {
  scenarioId: string;
  camera: CameraPreset;
  cameraPresets: CameraPreset[];
  bodies: SerializedBodyVisual[];
  water?: {
    surfaceY: number;
    density: number;
  } | null;
}

export interface RuntimeStepSideData {
  step: number;
  simTimeSec: number;
  physicsStepMs: number;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  failedInvariants: InvariantResult[];
  firstFailure: FirstFailureRecord | null;
  bodies: BodyStateSnapshot[];
  allInvariantsPassed: boolean;
}

export interface StepDiffMetrics {
  maxPositionDiffM: number;
  rmsPositionDiffM: number;
  maxOrientationDiffDeg: number;
  maxVelocityDiffMps: number;
  worstBodyId: number | null;
  sharedBodyCount: number;
  measurementDiffs: Record<string, number>;
  maxMeasurementDiff: number;
}

export interface ComparisonStepRecord {
  step: number;
  simTimeSec: number;
  baseline: RuntimeStepSideData;
  candidate: RuntimeStepSideData;
  diff: StepDiffMetrics;
}

export type DivergenceClassification =
  | "runtime-unavailable"
  | "regression-candidate-failed"
  | "improvement-baseline-failed"
  | "both-failed"
  | "identical"
  | "within-numerical-noise"
  | "chaotic-divergence";

export interface DivergenceThresholds {
  identicalEpsilon: number;
  noisePositionM: number;
  noiseMetric: number;
}

export const DEFAULT_DIVERGENCE_THRESHOLDS: DivergenceThresholds = {
  identicalEpsilon: 1e-6,
  noisePositionM: 1e-3,
  noiseMetric: 1e-3,
};

export interface TimestepAlignmentDisclosure {
  baselineDt: number;
  candidateDt: number;
  baselineStepsPerTick: number;
  candidateStepsPerTick: number;
  tickSimTimeSec: number;
  note: string;
}

export interface ComparisonSummary {
  mode: ComparisonMode;
  scenarioId: string;
  presetId: string;
  seed: number;
  targetSteps: number;
  completedSteps: number;
  baselineRuntime: RuntimeInfoSummary;
  candidateRuntime: RuntimeInfoSummary;
  classification: DivergenceClassification;
  reason: string;
  unavailableReason?: string;
  firstDivergenceStep: number | null;
  firstFailedInvariantStep: number | null;
  baselineFirstFailureStep: number | null;
  candidateFirstFailureStep: number | null;
  failureIdsMatch: boolean;
  baselineFailedIds: string[];
  candidateFailedIds: string[];
  peakMaxPositionDiffM: number;
  peakRmsPositionDiffM: number;
  peakMaxOrientationDiffDeg: number;
  peakMaxVelocityDiffMps: number;
  peakMaxMeasurementDiff: number;
  finalDiff: StepDiffMetrics;
  stepRatioDisclosure?: TimestepAlignmentDisclosure;
  sameBinaryEnforced: boolean;
  sameBinaryVerified: boolean;
}

export interface DualComparisonRequest {
  mode: ComparisonMode;
  scenarioId: string;
  presetId?: string;
  seed?: number;
  targetSteps?: number;
  params?: Record<string, ParameterValue>;
  actions?: StepInputAction[];
  enableDiagnostics?: boolean;
  pauseOnFirstFailure?: boolean;
  baselineBuild?: BuildSelectionSpec;
  candidateBuild?: BuildSelectionSpec;
  baselineDt?: number;
  candidateDt?: number;
  baselineOverrides?: WorldSolverOverrides;
  candidateOverrides?: WorldSolverOverrides;
  thresholds?: Partial<DivergenceThresholds>;
}

export interface IsolatedRuntimeInitResult {
  runtime: RuntimeInfoSummary;
  initialStep: RuntimeStepSideData | null;
  sceneDescriptor?: SceneRenderDescriptor | null;
}

export interface IsolatedRuntimeClient {
  readonly side: ComparisonSide;
  init(config: RuntimeSideConfig): Promise<IsolatedRuntimeInitResult>;
  step(
    count: number,
    opts?: { stopOnFailure?: boolean },
  ): Promise<RuntimeStepSideData>;
  enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction>;
  replayToStep(
    targetStep: number,
    actions?: StepInputAction[],
  ): Promise<RuntimeStepSideData>;
  exportReproReport(meta?: {
    selectedBodyId?: number | null;
    cameraPresetId?: string;
  }): Promise<ReproReportV1>;
  getRuntimeInfo(): RuntimeInfoSummary;
  dispose(): Promise<void>;
}

export interface IterationRungSpec {
  label: string;
  velocityIterations: number;
  positionIterations: number;
}

export interface IterationRungResult {
  rung: IterationRungSpec;
  classification: DivergenceClassification;
  candidatePassed: boolean;
  firstFailedInvariantStep: number | null;
  peakMaxPositionDiffM: number;
  peakMaxMeasurementDiff: number;
  meanPhysicsStepMs: number;
}

export type SweepCompareMode = "none" | ComparisonMode;

export interface SweepOptions {
  tags?: string[];
  category?: ScenarioCategory;
  scenarioIds?: string[];
  presets?: "reference" | "all" | string[];
  seeds?: number[];
  stepsOverride?: number;
  compareMode?: SweepCompareMode;
  pauseOnFirstFailure?: boolean;
  enableDiagnostics?: boolean;
  failOnChaotic?: boolean;
  siteBaseUrl?: string;
  baselineBuild?: BuildSelectionSpec;
  candidateBuild?: BuildSelectionSpec;
  baselineDt?: number;
  candidateDt?: number;
  baselineOverrides?: WorldSolverOverrides;
  candidateOverrides?: WorldSolverOverrides;
  thresholds?: Partial<DivergenceThresholds>;
  onCaseProgress?: (progress: {
    index: number;
    total: number;
    caseId: string;
    status: SweepCaseStatus;
  }) => void;
}

export type SweepCaseStatus =
  | "passed"
  | "failed"
  | "regression"
  | "improvement"
  | "chaotic-divergence"
  | "unavailable"
  | "error";

export interface SweepCaseResult {
  caseId: string;
  scenarioId: string;
  scenarioTitle: string;
  category: ScenarioCategory;
  tags: string[];
  presetId: string;
  seed: number;
  targetSteps: number;
  completedSteps: number;
  compareMode: SweepCompareMode;
  status: SweepCaseStatus;
  passed: boolean;
  classification?: DivergenceClassification;
  firstDivergenceStep: number | null;
  firstFailureStep: number | null;
  failedInvariants: Array<{
    id: string;
    label: string;
    step: number;
    observed: number;
    expected: string;
    unit?: string;
    bodyId?: number;
  }>;
  maxPositionDiffM: number;
  rmsPositionDiffM: number;
  maxOrientationDiffDeg: number;
  maxMeasurementDiff: number;
  durationMs: number;
  errorMessage?: string;
  examplesReproLink?: string;
  compareReproLink?: string;
  reproTooLarge?: boolean;
  reproReport?: ReproReportV1;
  compareQuery?: {
    mode: ComparisonMode;
    cKrb?: boolean;
    cVel?: number;
    cPos?: number;
    cDt?: number;
    bBuild?: string;
    cBuild?: string;
    cMode?: "st" | "mt";
  };
}

export interface SweepSummary {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  regressionCases: number;
  improvementCases: number;
  chaoticDivergenceCases: number;
  unavailableCases: number;
  errorCases: number;
  durationMs: number;
}

export const SWEEP_SCHEMA_VERSION = 1 as const;

export const SWEEP_PERFORMANCE_METHODOLOGY_NOTE =
  "CI and uncontrolled browser/Node step timings are informational only. Noisy performance comparisons require dedicated controlled hardware with repeated randomized baselines before setting regression thresholds.";

export interface SweepReportV1 {
  schemaVersion: 1;
  kind: "gearbox3d-sweep-report";
  createdAt: string;
  query: {
    tags: string[];
    category: ScenarioCategory | null;
    scenarioIds: string[];
    presets: "reference" | "all" | string[];
    seeds: number[] | null;
    stepsOverride: number | null;
    compareMode: SweepCompareMode;
    pauseOnFirstFailure: boolean;
    enableDiagnostics: boolean;
    failOnChaotic: boolean;
    siteBaseUrl: string;
  };
  build: BuildMetadata & {
    baselineBuildHash: string;
    candidateBuildHash: string;
  };
  environment: {
    runtime: "node" | "browser";
    platform: string;
    nodeVersion?: string;
    userAgent?: string;
    hardwareConcurrency: number;
    performanceMethodologyNote: string;
  };
  summary: SweepSummary;
  cases: SweepCaseResult[];
}
