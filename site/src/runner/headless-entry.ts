export { BUILD_METADATA } from "virtual:build-metadata";
export { SCENARIO_SOURCES } from "virtual:scenario-sources";
export { Gearbox3DAdapter } from "../adapters/gearbox3d-adapter.js";
export { JoltWasmAdapter } from "../adapters/jolt-adapter.js";
export { Rapier3DAdapter } from "../adapters/rapier-adapter.js";
export {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  ENGINE_IDS,
  disposeAllAdapters,
  isEngineId,
  loadAdapter,
} from "../adapters/registry.js";
export { UnsupportedCapabilityError } from "../adapters/types.js";
export {
  BENCHMARK_CSV_HEADERS,
  benchmarkReportToCsv,
  serializeBenchmarkReportJson,
} from "../benchmarks/export.js";
export {
  detectBenchmarkEnvironment,
  probeTimerResolutionUs,
  runBenchmarkSuite,
} from "../benchmarks/protocol-runner.js";
export {
  BENCHMARK_WORKLOADS,
  getBenchmarkWorkload,
  listBenchmarkWorkloads,
} from "../benchmarks/workloads/index.js";
export {
  classifyDivergence,
  computeStepDiff,
  emptyStepDiff,
  quaternionAngleDiffDeg,
  summarizeComparisonHistory,
} from "../compare/diff-analyzer.js";
export {
  DEFAULT_ITERATION_RUNGS,
  DualBuildOrchestrator,
  NodeIsolatedRuntimeClient,
  computeTimestepAlignment,
  defaultBuildSpec,
  resolveDualComparisonPlan,
  runHeadlessDualComparison,
  runIterationSweepMatrix,
} from "../compare/dual-runner.js";
export {
  SWEEP_CSV_HEADERS,
  expandSweepMatrix,
  listAllScenarioTags,
  normalizeRelativeBaseUrl,
  parseSweepReport,
  runSweep,
  serializeSweepReportJson,
  sweepReportToCsv,
  sweepReportToMarkdown,
} from "../compare/sweep-runner.js";
export {
  COMPARISON_MODES,
  DEFAULT_DIVERGENCE_THRESHOLDS,
  SWEEP_PERFORMANCE_METHODOLOGY_NOTE,
  SWEEP_SCHEMA_VERSION,
  isComparisonMode,
} from "../compare/types.js";
export { ViewportRenderer } from "../renderer/viewport-renderer.js";
export { createSeededRng } from "../scenarios/prng.js";
export {
  SCENARIO_REGISTRY,
  getScenario,
  listScenarios,
  resolveScenarioConfig,
} from "../scenarios/registry.js";
export { TelemetryRecorder } from "../telemetry/telemetry-recorder.js";
export { AnomalyMonitor } from "./anomaly-monitor.js";
export {
  BODY_METRIC_DEFS,
  inspectBody,
  resolveBodyByStableId,
  sampleBodyMetric,
} from "./body-inspector.js";
export {
  MissingWasmArtifactError,
  loadIsolatedNodeEngine,
  loadNodeEngine,
} from "./engine-loader.js";
export { runBenchmarkCli } from "./headless-entry/benchmark-cli.js";
export { runScenarioCli } from "./headless-entry/scenario-cli.js";
export { runSweepCli } from "./headless-entry/sweep-cli.js";
export {
  REPRO_SCHEMA_VERSION,
  createReproReport,
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
  parseReproReport,
  verifyReproduction,
} from "./repro-report.js";
export { RewindRingBuffer } from "./rewind-buffer.js";
export { ScenarioRunner } from "./scenario-runner.js";
