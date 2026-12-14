import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { EngineId } from "../adapters/types.js";
import type {
  BenchmarkProfile,
  BenchmarkSuiteOptions,
  BenchmarkSuiteReportV1,
} from "../benchmarks/types.js";
import type {
  ComparisonMode,
  ComparisonStepRecord,
  ComparisonSummary,
  DivergenceClassification,
  DualComparisonRequest,
  SweepReportV1,
  SweepSummary,
} from "../compare/types.js";
import type { CompareViewMode } from "../renderer/dual-build-compare-viewer.js";
import type { TrackedResourceCounts } from "../renderer/types.js";
import type { StepInputAction } from "../scenarios/types.js";

export interface GearboxSiteTestHook {
  readonly scenarioId: string;
  readonly presetId: string;
  readonly seed: number;
  getStep(): number;
  stepTo(targetStep: number): {
    step: number;
    measurements: Record<string, number>;
    invariants: Array<{
      id: string;
      label: string;
      passed: boolean;
      step: number;
      observed: number;
      expected: string;
      unit?: string;
      bodyId?: number;
      message?: string;
    }>;
    bodies: Array<{
      id: number | undefined;
      internalId: number;
      x: number;
      y: number;
      z: number;
      qx: number;
      qy: number;
      qz: number;
      qw: number;
      vx: number;
      vy: number;
      vz: number;
    }>;
  };
  setMode(mode: "showcase" | "interactive" | "debug"): void;
  getMode(): "showcase" | "interactive" | "debug";
  selectScenario(id: string): void;
  getCsv(): string;
  getTelemetrySummary(): {
    sampleCount: number;
    physicsMedianMs: number;
    physicsP95Ms: number;
    physicsMeanMs: number;
    renderMedianMs: number;
    renderMeanMs: number;
    fps: number;
    wasmHeapBytes: number;
    worldEstimatedBytes: number;
  };
  getResourceCounts(): TrackedResourceCounts;
  dispose(): void;
  // Additive Phase 2 inspection & workbench hooks
  listScenarioIds?(): string[];
  inspectBody?(bodyId: number): unknown;
  getActions?(): Array<{ step: number; type: string; payload: Record<string, unknown> }>;
  getEvents?(): Array<{
    step: number;
    simTimeSec: number;
    type: string;
    bodyIdA: number;
    bodyIdB?: number;
    impulse?: number;
  }>;
  selectBody?(bodyId: number | null): void;
  getSelectedBodyId?(): number | null;
  isReferenceValid?(): boolean;
  // Additive Phase 3 regression, rewind, repro & diagnostics hooks
  exportReproReport?(): unknown;
  buildReproUrl?(): {
    url: string;
    token: string;
    tooLarge: boolean;
    byteLength: number;
  };
  importReproReport?(report: unknown): unknown;
  getReproVerification?(): unknown;
  setPauseOnFailure?(enabled: boolean): void;
  getFirstFailure?(): unknown;
  rewindTo?(step: number): boolean;
  getRewindState?(): {
    active: boolean;
    rewindStep: number | null;
    range: { minStep: number; maxStep: number; count: number };
  };
  resumeFromRewind?(): void;
  setDiagnosticsEnabled?(enabled: boolean): void;
  getDiagnosticsSnapshot?(): unknown;
  enqueueAction?(action: {
    step?: number;
    type: string;
    payload: Record<string, unknown>;
  }): unknown;
}

export interface GearboxBenchTestHook {
  listWorkloadIds(): string[];
  listEngineIds(): EngineId[];
  getCapabilityRowsCount(): number;
  runSuite(opts?: BenchmarkSuiteOptions): Promise<BenchmarkSuiteReportV1>;
  getLastReport(): BenchmarkSuiteReportV1 | null;
  getLastCsv(): string;
  startVisualComparison(opts?: {
    workloadId?: string;
    engines?: EngineId[];
    profile?: BenchmarkProfile;
    seed?: number;
  }): Promise<{ engines: EngineId[]; step: number }>;
  stepVisualComparison(steps: number): {
    step: number;
    perEngineSteps: Record<string, number>;
    poses: Record<string, unknown>;
  };
  getVisualResourceCounts(): TrackedResourceCounts;
  dispose(): void;
  // Additive Phase 7 Studies hooks
  openStudies?(studyId?: string): Promise<void>;
  getStudiesState?(): {
    activeView: "formal" | "visual" | "studies";
    datasetLoaded: boolean;
    activeStudyId: string;
    studyCount: number;
    hasLocalOverlay: boolean;
    evaluationCount: number;
  };
  rerunStudyLocally?(
    studyId: string,
    opts?: { engines?: EngineId[]; quick?: boolean; trials?: number },
  ): Promise<unknown>;
}

export interface GearboxCompareTestHook {
  getState(): {
    ready: boolean;
    mode: ComparisonMode;
    scenarioId: string;
    presetId: string;
    seed: number;
    step: number;
    viewMode: CompareViewMode;
    classification: DivergenceClassification;
    firstDivergenceStep: number | null;
    firstFailedInvariantStep: number | null;
    baselineBuildHash: string;
    candidateBuildHash: string;
    iframeCount: number;
  };
  startComparison(opts: DualComparisonRequest): Promise<ComparisonSummary>;
  step(count: number): Promise<ComparisonStepRecord | null>;
  enqueueSharedAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction | null>;
  jumpToFirstFailure(): {
    jumped: boolean;
    step: number | null;
    failedChecks: Array<{ id: string; label: string; step: number }>;
  };
  setViewMode(mode: CompareViewMode): void;
  loadSweepReport(reportJsonOrObj: string | SweepReportV1): SweepSummary;
  openSweepCase(caseId: string): Promise<ComparisonSummary>;
  getDiffCsv(): string;
  getResourceCounts(): TrackedResourceCounts & { iframes: number };
  dispose(): Promise<void>;
}

export interface GearboxDocsTestHook {
  getState(): {
    ready: boolean;
    version: string;
    view: "guide" | "api" | "playground";
    activeId: string;
    guideCount: number;
    apiSymbolCount: number;
    playgroundPresetId: string | null;
    playgroundStep: number;
  };
  search(
    query: string,
    scope?: "all" | "guide" | "api" | "example",
  ): Array<{
    id: string;
    kind: "guide" | "api" | "example";
    title: string;
    href: string;
    exampleHref?: string;
  }>;
  openGuide(slug: string): void;
  openApi(symbolId: string): void;
  openPlayground(presetId: string): Promise<void>;
  setPlaygroundParam(key: string, value: number | boolean | string): void;
  stepPlayground(steps: number): {
    step: number;
    readouts: Record<string, number>;
    code: string;
  };
  getResourceCounts(): TrackedResourceCounts;
  dispose(): void;
}

export interface GearboxHomeTestHook {
  getFindingsAudit(): {
    loaded: boolean;
    count: number;
    flagshipCount: number;
    claims: Array<{
      id: string;
      metricPath: string;
      observedValue: number;
      formattedValue: string;
      dataHref: string;
      methodologyHref: string;
      runnableHref: string;
    }>;
  };
}

export interface GearboxResearchTestHook {
  getState(): {
    ready: boolean;
    articleCount: number;
    activeArticleId: string;
    activeClaimCount: number;
  };
  openArticle(id: string): void;
  getClaimAudit(): Array<{
    articleId: string;
    id: string;
    metricPath: string;
    observedValue: number;
    dataHref: string;
    methodologyHref: string;
    runnableHref: string;
  }>;
  dispose(): void;
}

export interface GearboxReleasesTestHook {
  getState(): {
    ready: boolean;
    releaseCount: number;
    latestVersion: string;
    downloadCount: number;
    comparisonCount: number;
  };
  getDownloads(): Array<{
    id: string;
    label: string;
    href: string;
    bytes: number;
    sha256: string;
    available: boolean;
  }>;
  getComparisonLinks(): Array<{
    id: string;
    label: string;
    href: string;
  }>;
  dispose(): void;
}

declare global {
  interface Window {
    gearbox3d?: Gearbox3D;
    gearbox3dStandalone?: unknown;
    __gearboxSiteTest?: GearboxSiteTestHook;
    __gearboxBenchTest?: GearboxBenchTestHook;
    __gearboxCompareTest?: GearboxCompareTestHook;
    __gearboxDocsTest?: GearboxDocsTestHook;
    __gearboxHomeTest?: GearboxHomeTestHook;
    __gearboxResearchTest?: GearboxResearchTestHook;
    __gearboxReleasesTest?: GearboxReleasesTestHook;
  }
}
