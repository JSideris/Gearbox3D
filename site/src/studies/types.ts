import type { BuildMetadata } from "virtual:build-metadata";
import type { DisclosedEngineSettings, EngineId } from "../adapters/types.js";
import type {
  BenchmarkEnvironmentInfo,
  BenchmarkRunStatus,
} from "../benchmarks/types.js";

export type StudyKind = "accuracy" | "scaling" | "simd" | "krb";

export interface StudyTrialSummary {
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  iqrMs: number;
  cvPct: number;
}

export interface AccuracyStudyPoint {
  studyId: string;
  engineId: EngineId;
  engineName: string;
  rungId: string;
  rungLabel: string;
  status: BenchmarkRunStatus;
  passed: boolean;
  rank: number | null;
  rankingExclusionReason: string | null;
  onParetoFrontier: boolean;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  cvPct: number;
  primaryError: number;
  secondaryError?: number;
  measurements: Record<string, number>;
  failedInvariants: string[];
  disclosedSettings: DisclosedEngineSettings | null;
}

export interface AccuracyStudyBestPassing {
  rungId: string;
  rungLabel: string;
  medianMs: number;
  primaryError: number;
  secondaryError?: number;
}

export interface AccuracyStudyResult {
  id: string;
  title: string;
  summary: string;
  workloadId: string;
  primaryErrorKey: string;
  primaryErrorLabel: string;
  primaryErrorUnit: string;
  primaryTolerance: number;
  secondaryErrorKey?: string;
  secondaryErrorLabel?: string;
  secondaryErrorUnit?: string;
  runnableHref: string;
  methodologyAnchor: string;
  points: AccuracyStudyPoint[];
  bestPassingByEngine: Partial<Record<EngineId, AccuracyStudyBestPassing>>;
}

export interface ScalingStudyPoint {
  studyId: string;
  engineId: EngineId;
  engineName: string;
  bodyCount: number;
  status: BenchmarkRunStatus;
  passed: boolean;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  cvPct: number;
  memoryBytes: number;
  bytesPerBody: number;
  measurements: Record<string, number>;
  failedInvariants: string[];
  disclosedSettings: DisclosedEngineSettings | null;
}

export type BudgetEstimateStatus =
  | "below-min-tested"
  | "interpolated"
  | "at-or-above-max-tested";

export interface BudgetBracketPoint {
  bodyCount: number;
  medianMs: number;
}

export interface SustainableBudgetEstimate {
  budgetMs: number;
  sustainableBodies: number;
  status: BudgetEstimateStatus;
  lowerBracket: BudgetBracketPoint | null;
  upperBracket: BudgetBracketPoint | null;
}

export interface EngineBudgetSummary {
  budget2ms: SustainableBudgetEstimate;
  budget4ms: SustainableBudgetEstimate;
  budget8ms: SustainableBudgetEstimate;
  maxTestedPassingBodies: number;
  maxTestedPassingMedianMs: number | null;
  maxTestedMemoryBytes: number;
  meanBytesPerBody: number;
}

export interface ScalingStudyResult {
  id: string;
  title: string;
  summary: string;
  bodyCounts: number[];
  budgetsMs: number[];
  runnableHref: string;
  methodologyAnchor: string;
  points: ScalingStudyPoint[];
  budgetsByEngine: Partial<Record<EngineId, EngineBudgetSummary>>;
}

export interface SimdParityCaseResult {
  caseId: string;
  title: string;
  bodyCount: number;
  steps: number;
  simdMedianMs: number;
  scalarMedianMs: number;
  speedupRatio: number;
  maxPositionDiffM: number;
  passed: boolean;
  notes?: string;
}

export interface SimdParityStudyResult {
  id: "simd-parity";
  title: string;
  summary: string;
  available: boolean;
  unavailableReason?: string;
  wasmSimdSha256: string;
  wasmScalarSha256: string;
  runnableHref: string;
  methodologyAnchor: string;
  cases: SimdParityCaseResult[];
  casesById: Record<string, SimdParityCaseResult>;
}

export interface KrbAblationCaseResult {
  caseId: string;
  scenarioId: string;
  title: string;
  steps: number;
  krbOnPeakEnergyRatio: number;
  krbOffPeakEnergyRatio: number;
  krbOnMinEnergyRatio: number;
  krbOffMinEnergyRatio: number;
  krbOnPeakGainPct: number;
  krbOffPeakGainPct: number;
  krbOnMedianMs: number;
  krbOffMedianMs: number;
  krbOverheadPct: number;
  krbOnPassed: boolean;
  krbOffPassed: boolean;
  krbOffFirstFailStep: number | null;
}

export interface KrbAblationStudyResult {
  id: "krb-ablation";
  title: string;
  summary: string;
  sameBinaryVerified: boolean;
  wasmSha256: string;
  runnableHref: string;
  methodologyAnchor: string;
  cases: KrbAblationCaseResult[];
  casesById: Record<string, KrbAblationCaseResult>;
}

export interface StudyDatasetV1 {
  schemaVersion: 1;
  kind: "gearbox3d-study-dataset";
  createdAt: string;
  quickMode: boolean;
  seed: number;
  trials: number;
  engines: EngineId[];
  environment: BenchmarkEnvironmentInfo;
  build: BuildMetadata;
  accuracyStudies: AccuracyStudyResult[];
  scalingStudies: ScalingStudyResult[];
  simdStudy: SimdParityStudyResult | null;
  krbStudy: KrbAblationStudyResult | null;
  accuracyById: Record<string, AccuracyStudyResult>;
  scalingById: Record<string, ScalingStudyResult>;
}

export interface StudyProgressEvent {
  studyId: string;
  studyTitle: string;
  completedUnits: number;
  totalUnits: number;
  detail: string;
}

export interface StudyRunOptions {
  studyIds?: string[];
  engines?: EngineId[];
  trials?: number;
  seed?: number;
  quick?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: StudyProgressEvent) => void;
}
