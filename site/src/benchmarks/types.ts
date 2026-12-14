import type { BuildMetadata } from "virtual:build-metadata";
import type {
  AdapterWorld,
  AdapterWorldConfig,
  CapabilityReport,
  DisclosedEngineSettings,
  EngineId,
  EngineTranslationSpec,
} from "../adapters/types.js";
import type { SeededRng } from "../scenarios/prng.js";
import type {
  CameraPreset,
  EngineCapability,
  InvariantResult,
} from "../scenarios/types.js";

export type BenchmarkCategory = "performance" | "fidelity";

export type BenchmarkProfile =
  | "defaults"
  | "matched-workload"
  | "matched-accuracy";

export type BenchmarkRunStatus =
  | "passed"
  | "failed-tolerance"
  | "failed-validation"
  | "unsupported"
  | "runtime-error";

export type TimingGranularity = "per-step" | "batched";

export interface VisualBodyDescriptor {
  id: number;
  type: "dynamic" | "fixed" | "kinematic";
  shape: "box" | "sphere" | "plane" | "capsule" | "cylinder" | "triangle-mesh";
  size?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  normal?: [number, number, number];
  vertices?: number[];
  indices?: number[];
  colorHex: number;
}

export interface VisualSpringDescriptor {
  bodyAId: number;
  bodyBId: number;
  colorHex?: number;
}

export interface SolverTuningCandidate {
  id: string;
  label: string;
  config: Partial<AdapterWorldConfig>;
}

export interface WorkloadToleranceSpec {
  id: string;
  label: string;
  expected: string;
  unit?: string;
}

export interface WorkloadSetupContext {
  seed: number;
  rng: SeededRng;
  dt: number;
  profile: BenchmarkProfile;
  engineId: EngineId;
}

export interface WorkloadState {
  bodyIds: number[];
  dynamicBodyIds: number[];
  visuals: VisualBodyDescriptor[];
  springs?: VisualSpringDescriptor[];
  meta: Record<string, unknown>;
}

export interface BenchmarkWorkloadDefinition {
  readonly id: string;
  readonly revision: number;
  readonly title: string;
  readonly category: BenchmarkCategory;
  readonly summary: string;
  readonly measureLabel: string;
  readonly requiredCapabilities: EngineCapability[];
  readonly dt: number;
  readonly defaultSeed: number;
  readonly warmupSteps: number;
  readonly steadySteps: number;
  readonly visualSteps: number;
  readonly camera: CameraPreset;
  readonly cameraPresets?: CameraPreset[];
  readonly timingBoundaryDescription: string;
  describeTimingBoundary?(engineId: EngineId, defaultBoundary: string): string;
  readonly tolerances: WorkloadToleranceSpec[];
  readonly matchedWorkloadConfig: AdapterWorldConfig;
  readonly accuracyLadder: Record<EngineId, SolverTuningCandidate[]>;
  setup(world: AdapterWorld, ctx: WorkloadSetupContext): WorkloadState;
  validateInitialState(
    world: AdapterWorld,
    state: WorkloadState,
  ): InvariantResult[];
  runStep?(world: AdapterWorld, state: WorkloadState, step: number): void;
  sampleStep?(world: AdapterWorld, state: WorkloadState, step: number): void;
  measure(
    world: AdapterWorld,
    state: WorkloadState,
    step: number,
  ): Record<string, number>;
  evaluateFidelity(
    world: AdapterWorld,
    state: WorkloadState,
    measurements: Record<string, number>,
    step: number,
    profile: BenchmarkProfile,
  ): InvariantResult[];
}

export interface BenchmarkTrialRecord {
  trialIndex: number;
  runOrderPosition: number;
  timingGranularity: TimingGranularity;
  batchSize: number;
  sampleCount: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  batchAvgStepMs?: number;
  batchCount?: number;
  stepMedianMs?: number;
  stepP95Ms?: number;
  stepP99Ms?: number;
  worldSetupMs: number;
  warmupMs: number;
  activeBodies: number;
  sleepingBodies: number;
  memoryBytes: number;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  passed: boolean;
}

export interface BenchmarkVariability {
  trialMinMs: number;
  trialMaxMs: number;
  trialIqrMs: number;
  trialStddevMs: number;
  trialCvPct: number;
}

export interface BenchmarkAggregateStats {
  timingGranularity: TimingGranularity;
  batchSize: number;
  sampleCount: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  meanMs: number;
  activeBodies: number;
  sleepingBodies: number;
  memoryBytes: number;
  variability: BenchmarkVariability;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
}

export interface LadderAttemptRecord {
  candidateId: string;
  label: string;
  passed: boolean;
  medianMs: number | null;
  failedInvariants: string[];
  disclosedSettings: DisclosedEngineSettings;
}

export interface BenchmarkResultRecord {
  workloadId: string;
  workloadRevision: number;
  category: BenchmarkCategory;
  engineId: EngineId;
  engineName: string;
  engineVersion: string;
  actualMode: "st" | "mt";
  status: BenchmarkRunStatus;
  rank: number | null;
  rankingExclusionReason: string | null;
  disclosedSettings: DisclosedEngineSettings | null;
  startupMs: number;
  warmupMs: number;
  aggregate: BenchmarkAggregateStats | null;
  trials: BenchmarkTrialRecord[];
  ladderAttempts?: LadderAttemptRecord[];
  selectedCandidateId?: string;
  errorMessage?: string;
}

export interface BenchmarkEnvironmentInfo {
  runtime: "browser" | "node";
  userAgent: string;
  nodeVersion: string;
  platform: string;
  hardwareConcurrency: number;
  referenceHardware: string;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  workerAvailable: boolean;
  timerResolutionUs: number;
}

export interface BenchmarkSuiteReportV1 {
  schemaVersion: 1;
  kind: "gearbox3d-benchmark-report";
  createdAt: string;
  profile: BenchmarkProfile;
  requestedMode: "auto" | "st" | "mt";
  seed: number;
  trials: number;
  runOrder: EngineId[][];
  environment: BenchmarkEnvironmentInfo;
  build: BuildMetadata;
  adapters: Record<
    EngineId,
    {
      name: string;
      version: string;
      license: string;
      packageName: string;
      supportsMultithreading: boolean;
      capabilities: Record<EngineCapability, CapabilityReport>;
      translation: EngineTranslationSpec;
    }
  >;
  workloads: Array<{
    id: string;
    revision: number;
    title: string;
    category: BenchmarkCategory;
    summary: string;
    measureLabel: string;
    tolerances: WorkloadToleranceSpec[];
    timingBoundaryDescription: string;
  }>;
  results: BenchmarkResultRecord[];
}

export interface BenchmarkProgressEvent {
  completedCells: number;
  totalCells: number;
  workloadId: string;
  workloadTitle: string;
  engineId: EngineId;
  trialIndex: number;
  totalTrials: number;
  phase: "loading" | "warmup" | "timing" | "ladder" | "done";
  runOrderForTrial: EngineId[];
}

export interface BenchmarkSuiteOptions {
  workloadIds?: string[];
  engines?: EngineId[];
  profile?: BenchmarkProfile;
  requestedMode?: "auto" | "st" | "mt";
  trials?: number;
  seed?: number;
  steadyStepsOverride?: number;
  warmupStepsOverride?: number;
  timerResolutionOverrideUs?: number;
  signal?: AbortSignal;
  onProgress?: (event: BenchmarkProgressEvent) => void;
  /** Optional hook for tests to inject custom adapters or workloads. */
  customWorkloads?: BenchmarkWorkloadDefinition[];
  customLoadAdapter?: (
    id: EngineId,
  ) => Promise<import("../adapters/types.js").PhysicsEngineAdapter>;
}
