import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUILD_METADATA } from "virtual:build-metadata";
import { SCENARIO_SOURCES } from "virtual:scenario-sources";
import { Gearbox3DAdapter } from "../adapters/gearbox3d-adapter.js";
import { JoltWasmAdapter } from "../adapters/jolt-adapter.js";
import { Rapier3DAdapter } from "../adapters/rapier-adapter.js";
import {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  ENGINE_IDS,
  disposeAllAdapters,
  isEngineId,
  loadAdapter,
} from "../adapters/registry.js";
import {
  UnsupportedCapabilityError,
  type EngineId,
} from "../adapters/types.js";
import {
  BENCHMARK_CSV_HEADERS,
  benchmarkReportToCsv,
  serializeBenchmarkReportJson,
} from "../benchmarks/export.js";
import {
  detectBenchmarkEnvironment,
  probeTimerResolutionUs,
  runBenchmarkSuite,
} from "../benchmarks/protocol-runner.js";
import type { BenchmarkProfile } from "../benchmarks/types.js";
import {
  BENCHMARK_WORKLOADS,
  getBenchmarkWorkload,
  listBenchmarkWorkloads,
} from "../benchmarks/workloads/index.js";
import {
  classifyDivergence,
  computeStepDiff,
  emptyStepDiff,
  quaternionAngleDiffDeg,
  summarizeComparisonHistory,
} from "../compare/diff-analyzer.js";
import {
  DEFAULT_ITERATION_RUNGS,
  DualBuildOrchestrator,
  NodeIsolatedRuntimeClient,
  computeTimestepAlignment,
  defaultBuildSpec,
  resolveDualComparisonPlan,
  runHeadlessDualComparison,
  runIterationSweepMatrix,
} from "../compare/dual-runner.js";
import {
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
import {
  COMPARISON_MODES,
  DEFAULT_DIVERGENCE_THRESHOLDS,
  SWEEP_PERFORMANCE_METHODOLOGY_NOTE,
  SWEEP_SCHEMA_VERSION,
  isComparisonMode,
  type BuildSelectionSpec,
  type ComparisonMode,
  type SweepCompareMode,
} from "../compare/types.js";
import { ViewportRenderer } from "../renderer/viewport-renderer.js";
import { createSeededRng } from "../scenarios/prng.js";
import {
  SCENARIO_REGISTRY,
  getScenario,
  listScenarios,
  resolveScenarioConfig,
} from "../scenarios/registry.js";
import type {
  ParameterValue,
  ScenarioCategory,
  StepInputAction,
} from "../scenarios/types.js";
import { TelemetryRecorder } from "../telemetry/telemetry-recorder.js";
import { AnomalyMonitor } from "./anomaly-monitor.js";
import {
  BODY_METRIC_DEFS,
  inspectBody,
  resolveBodyByStableId,
  sampleBodyMetric,
} from "./body-inspector.js";
import {
  MissingWasmArtifactError,
  loadIsolatedNodeEngine,
  loadNodeEngine,
} from "./engine-loader.js";
import {
  REPRO_SCHEMA_VERSION,
  createReproReport,
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
  parseReproReport,
  verifyReproduction,
  type ReproReportV1,
} from "./repro-report.js";
import { RewindRingBuffer } from "./rewind-buffer.js";
import { ScenarioRunner } from "./scenario-runner.js";

export {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  AnomalyMonitor,
  BENCHMARK_CSV_HEADERS,
  BENCHMARK_WORKLOADS,
  BODY_METRIC_DEFS,
  BUILD_METADATA,
  COMPARISON_MODES,
  DEFAULT_DIVERGENCE_THRESHOLDS,
  DEFAULT_ITERATION_RUNGS,
  DualBuildOrchestrator,
  ENGINE_IDS,
  Gearbox3DAdapter,
  JoltWasmAdapter,
  MissingWasmArtifactError,
  NodeIsolatedRuntimeClient,
  REPRO_SCHEMA_VERSION,
  Rapier3DAdapter,
  RewindRingBuffer,
  SCENARIO_REGISTRY,
  SCENARIO_SOURCES,
  SWEEP_CSV_HEADERS,
  SWEEP_PERFORMANCE_METHODOLOGY_NOTE,
  SWEEP_SCHEMA_VERSION,
  ScenarioRunner,
  TelemetryRecorder,
  UnsupportedCapabilityError,
  ViewportRenderer,
  benchmarkReportToCsv,
  classifyDivergence,
  computeStepDiff,
  computeTimestepAlignment,
  createReproReport,
  createSeededRng,
  decodeCompactReproUrlToken,
  defaultBuildSpec,
  detectBenchmarkEnvironment,
  disposeAllAdapters,
  emptyStepDiff,
  encodeCompactReproUrlToken,
  expandSweepMatrix,
  getBenchmarkWorkload,
  getScenario,
  inspectBody,
  isComparisonMode,
  isEngineId,
  listAllScenarioTags,
  listBenchmarkWorkloads,
  listScenarios,
  loadAdapter,
  loadIsolatedNodeEngine,
  loadNodeEngine,
  normalizeRelativeBaseUrl,
  parseReproReport,
  parseSweepReport,
  probeTimerResolutionUs,
  quaternionAngleDiffDeg,
  resolveBodyByStableId,
  resolveDualComparisonPlan,
  resolveScenarioConfig,
  runBenchmarkSuite,
  runHeadlessDualComparison,
  runIterationSweepMatrix,
  runSweep,
  sampleBodyMetric,
  serializeBenchmarkReportJson,
  serializeSweepReportJson,
  summarizeComparisonHistory,
  sweepReportToCsv,
  sweepReportToMarkdown,
  verifyReproduction,
};

interface CliArgs {
  scenario?: string;
  preset?: string;
  seed?: number;
  steps?: number;
  out?: string;
  csv?: string;
  actionsFile?: string;
  pauseOnFailure?: boolean;
  diagnostics?: boolean;
  exportRepro?: string;
  reproFile?: string;
  reproUrl?: string;
  params: Record<string, ParameterValue>;
  help?: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { params: {} };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--help" || tok === "-h") {
      args.help = true;
      continue;
    }
    if (tok === "--pause-on-failure") {
      args.pauseOnFailure = true;
      continue;
    }
    if (tok === "--diagnostics") {
      args.diagnostics = true;
      continue;
    }
    const next = argv[i + 1];
    switch (tok) {
      case "--scenario":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --scenario");
        }
        args.scenario = next;
        i++;
        break;
      case "--preset":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --preset");
        }
        args.preset = next;
        i++;
        break;
      case "--seed": {
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --seed");
        }
        const n = Number(next);
        if (!Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --seed value: ${next}`);
        }
        args.seed = n;
        i++;
        break;
      }
      case "--steps": {
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --steps");
        }
        const n = Number(next);
        if (!Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --steps value: ${next}`);
        }
        args.steps = n;
        i++;
        break;
      }
      case "--out":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --out");
        }
        args.out = next;
        i++;
        break;
      case "--csv":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --csv");
        }
        args.csv = next;
        i++;
        break;
      case "--actions":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --actions");
        }
        args.actionsFile = next;
        i++;
        break;
      case "--export-repro":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --export-repro");
        }
        args.exportRepro = next;
        i++;
        break;
      case "--repro":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --repro");
        }
        args.reproFile = next;
        i++;
        break;
      case "--repro-url":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --repro-url");
        }
        args.reproUrl = next;
        i++;
        break;
      case "--param": {
        if (!next || next.startsWith("--") || !next.includes("=")) {
          throw new Error("Expected --param key=value");
        }
        const eqIdx = next.indexOf("=");
        const key = next.slice(0, eqIdx).trim();
        const rawVal = next.slice(eqIdx + 1).trim();
        if (!key) throw new Error(`Invalid --param entry: ${next}`);
        if (rawVal === "true") args.params[key] = true;
        else if (rawVal === "false") args.params[key] = false;
        else if (rawVal !== "" && Number.isFinite(Number(rawVal))) {
          args.params[key] = Number(rawVal);
        } else {
          args.params[key] = rawVal;
        }
        i++;
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${tok}`);
    }
  }
  return args;
}

function writeOutputFile(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, content, "utf8");
}

function loadActionsFile(filePath: string): StepInputAction[] {
  const raw = readFileSync(path.resolve(filePath), "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`--actions file must contain a JSON array: ${filePath}`);
  }
  return parsed as StepInputAction[];
}

export async function runScenarioCli(argv: string[]): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  const usage =
    "Usage:\n" +
    "  node site/run-scenario.mjs --scenario <id> [--preset <id>] [--seed <n>] [--steps <n>] [--param <key=value>] [--actions <file.json>] [--pause-on-failure] [--diagnostics] [--export-repro <file.json>] [--out <file.json>] [--csv <file.csv>]\n" +
    "  node site/run-scenario.mjs --repro <file.json> [--out <file.json>]\n" +
    "  node site/run-scenario.mjs --repro-url <url-or-token> [--out <file.json>]";

  if (args.help) {
    console.log(usage);
    return 0;
  }

  // --- Reproduction Import & Verification Mode ---
  if (args.reproFile || args.reproUrl) {
    let report: ReproReportV1;
    try {
      if (args.reproFile) {
        const rawText = readFileSync(path.resolve(args.reproFile), "utf8");
        const parsed = parseReproReport(rawText);
        if (!parsed.ok) {
          console.error(`Error: Invalid repro report: ${parsed.error}`);
          return 2;
        }
        report = parsed.report;
      } else {
        const decoded = decodeCompactReproUrlToken(args.reproUrl!);
        if (!decoded.ok) {
          console.error(`Error: Invalid repro URL/token: ${decoded.error}`);
          return 2;
        }
        report = decoded.report;
      }
    } catch (err) {
      console.error(`Error reading repro input: ${(err as Error).message}`);
      return 2;
    }

    if (!getScenario(report.scenario.id)) {
      console.error(
        `Error: Unknown scenario "${report.scenario.id}" referenced by repro report.`,
      );
      return 2;
    }

    let loaded;
    try {
      loaded = await loadNodeEngine({ mode: "st" });
    } catch (err) {
      console.error(
        `Runtime error initializing WASM: ${(err as Error).message}`,
      );
      return 2;
    }

    try {
      const verification = verifyReproduction(
        loaded.engine,
        report,
        loaded.runtime,
      );
      for (const warn of verification.warnings) {
        console.error(`Warning [${warn.code}]: ${warn.message}`);
      }
      const payload = {
        mode: "repro",
        scenarioId: report.scenario.id,
        revision: report.scenario.revision,
        presetId: report.scenario.presetId,
        seed: report.seed,
        targetStep: report.targetStep,
        failureStep: report.failureStep,
        reproduced: verification.reproduced,
        status: verification.status,
        warnings: verification.warnings,
        matchedFailedIds: verification.matchedFailedIds,
        unreproducedFailedIds: verification.unreproducedFailedIds,
        newFailedIds: verification.newFailedIds,
        maxMeasurementDiff: verification.maxMeasurementDiff,
        measurementDiffs: verification.measurementDiffs,
        runnerSummary: verification.runnerSummary,
      };
      const json = JSON.stringify(payload, null, 2) + "\n";
      if (args.out) {
        writeOutputFile(args.out, json);
      } else {
        process.stdout.write(json);
      }
      return verification.reproduced ? 0 : 1;
    } catch (err) {
      console.error(
        `Runtime error verifying reproduction: ${(err as Error).message}`,
      );
      return 2;
    }
  }

  // --- Standard Scenario Execution Mode ---
  if (!args.scenario) {
    console.error(`Error: --scenario (or --repro / --repro-url) is required.\n${usage}`);
    return 2;
  }

  const scenario = getScenario(args.scenario);
  if (!scenario) {
    const ids = listScenarios()
      .map((s) => s.id)
      .join(", ");
    console.error(
      `Error: Unknown scenario "${args.scenario}". Registered scenarios: ${ids}`,
    );
    return 2;
  }

  let resolvedConfig;
  let actions: StepInputAction[] | undefined;
  try {
    resolvedConfig = resolveScenarioConfig(scenario.id, {
      presetId: args.preset,
      seed: args.seed,
      targetSteps: args.steps,
      params: Object.keys(args.params).length > 0 ? args.params : undefined,
    });
    if (args.actionsFile) {
      actions = loadActionsFile(args.actionsFile);
    }
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  let loaded;
  try {
    loaded = await loadNodeEngine({ mode: "st" });
  } catch (err) {
    console.error(`Runtime error initializing WASM: ${(err as Error).message}`);
    return 2;
  }

  const runner = new ScenarioRunner(loaded.engine, scenario, {
    presetId: resolvedConfig.presetId,
    seed: resolvedConfig.seed,
    dt: resolvedConfig.dt,
    targetSteps: resolvedConfig.targetSteps,
    params: resolvedConfig.params,
    actions,
    pauseOnFirstFailure: Boolean(args.pauseOnFailure),
    enableDiagnostics: Boolean(args.diagnostics),
    telemetryConfig: { maxSamples: Infinity },
  });

  try {
    runner.init();
    const summary = runner.stepMany(resolvedConfig.targetSteps, {
      stopOnFailure: Boolean(args.pauseOnFailure),
    });

    if (args.exportRepro) {
      const repro = createReproReport(runner, {
        runtime: loaded.runtime,
        selectedBodyId: summary.firstFailure?.affectedBodyIds[0] ?? null,
      });
      writeOutputFile(args.exportRepro, JSON.stringify(repro, null, 2) + "\n");
    }

    const payload = {
      scenarioId: summary.scenarioId,
      revision: summary.revision,
      presetId: summary.presetId,
      seed: summary.seed,
      dt: summary.dt,
      steps: summary.steps,
      runtime: loaded.runtime,
      referenceValid: summary.referenceValid,
      allInvariantsPassed: summary.allInvariantsPassed,
      firstFailure: summary.firstFailure ?? null,
      finalMeasurements: summary.finalMeasurements,
      invariants: summary.invariants,
      telemetrySummary: summary.telemetrySummary,
      bodies: runner.getBodyStates(),
    };

    const json = JSON.stringify(payload, null, 2) + "\n";
    if (args.out) {
      writeOutputFile(args.out, json);
    } else {
      process.stdout.write(json);
    }

    if (args.csv) {
      writeOutputFile(args.csv, runner.getTelemetry().toCsv());
    }

    return summary.allInvariantsPassed ? 0 : 1;
  } catch (err) {
    console.error(`Runtime error during execution: ${(err as Error).message}`);
    return 2;
  } finally {
    runner.dispose();
  }
}

interface BenchmarkCliArgs {
  workload: string;
  engines: string[];
  profile: BenchmarkProfile;
  mode: "auto" | "st" | "mt";
  trials: number;
  seed: number;
  out?: string;
  csv?: string;
  list?: boolean;
  help?: boolean;
}

function parseBenchmarkCliArgs(argv: string[]): BenchmarkCliArgs {
  const args: BenchmarkCliArgs = {
    workload: "all",
    engines: [...ENGINE_IDS],
    profile: "matched-workload",
    mode: "st",
    trials: 3,
    seed: 1,
  };

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--help" || tok === "-h") {
      args.help = true;
      continue;
    }
    if (tok === "--list") {
      args.list = true;
      continue;
    }
    const next = argv[i + 1];
    switch (tok) {
      case "--workload":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --workload");
        }
        args.workload = next;
        i++;
        break;
      case "--engines":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --engines");
        }
        args.engines = next
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (args.engines.length === 0) {
          throw new Error("--engines must specify at least one engine.");
        }
        i++;
        break;
      case "--profile":
        if (
          next !== "defaults" &&
          next !== "matched-workload" &&
          next !== "matched-accuracy"
        ) {
          throw new Error(
            `Invalid --profile "${next ?? ""}". Expected defaults | matched-workload | matched-accuracy.`,
          );
        }
        args.profile = next;
        i++;
        break;
      case "--mode":
        if (next !== "auto" && next !== "st" && next !== "mt") {
          throw new Error(
            `Invalid --mode "${next ?? ""}". Expected auto | st | mt.`,
          );
        }
        args.mode = next;
        i++;
        break;
      case "--trials": {
        const n = Number(next);
        if (!next || next.startsWith("--") || !Number.isInteger(n) || n < 1) {
          throw new Error(`Invalid --trials value: ${next ?? ""}`);
        }
        args.trials = n;
        i++;
        break;
      }
      case "--seed": {
        const n = Number(next);
        if (!next || next.startsWith("--") || !Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --seed value: ${next ?? ""}`);
        }
        args.seed = n;
        i++;
        break;
      }
      case "--out":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --out");
        }
        args.out = next;
        i++;
        break;
      case "--csv":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --csv");
        }
        args.csv = next;
        i++;
        break;
      default:
        throw new Error(`Unknown CLI argument: ${tok}`);
    }
  }
  return args;
}

export async function runBenchmarkCli(argv: string[]): Promise<number> {
  const usage =
    "Usage:\n" +
    "  node site/run-benchmark.mjs [--workload <id|all|performance|fidelity>] [--engines <gearbox3d,rapier3d,jolt>] [--profile <defaults|matched-workload|matched-accuracy>] [--mode <auto|st|mt>] [--trials <n>] [--seed <n>] [--out <file.json>] [--csv <file.csv>]\n" +
    "  node site/run-benchmark.mjs --list";

  let args: BenchmarkCliArgs;
  try {
    args = parseBenchmarkCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  if (args.help) {
    console.log(usage);
    return 0;
  }

  if (args.list) {
    const payload = {
      engines: ENGINE_IDS.map((id) => ({
        id,
        name: ADAPTER_DESCRIPTORS[id].name,
        version: ADAPTER_DESCRIPTORS[id].version,
        license: ADAPTER_DESCRIPTORS[id].license,
        packageName: ADAPTER_DESCRIPTORS[id].packageName,
        supportsMultithreading: ADAPTER_DESCRIPTORS[id].supportsMultithreading,
      })),
      workloads: BENCHMARK_WORKLOADS.map((w) => ({
        id: w.id,
        revision: w.revision,
        title: w.title,
        category: w.category,
        requiredCapabilities: w.requiredCapabilities,
      })),
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
    return 0;
  }

  const engines: EngineId[] = [];
  for (const raw of args.engines) {
    if (!isEngineId(raw)) {
      console.error(
        `Error: Unknown engine "${raw}". Available engines: ${ENGINE_IDS.join(", ")}`,
      );
      return 2;
    }
    engines.push(raw);
  }

  let workloadIds: string[];
  if (args.workload === "all") {
    workloadIds = BENCHMARK_WORKLOADS.map((w) => w.id);
  } else if (args.workload === "performance") {
    workloadIds = listBenchmarkWorkloads("performance").map((w) => w.id);
  } else if (args.workload === "fidelity") {
    workloadIds = listBenchmarkWorkloads("fidelity").map((w) => w.id);
  } else {
    const reqList = args.workload
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const id of reqList) {
      if (!getBenchmarkWorkload(id)) {
        const known = BENCHMARK_WORKLOADS.map((w) => w.id).join(", ");
        console.error(
          `Error: Unknown workload "${id}". Known workloads: ${known}`,
        );
        return 2;
      }
    }
    workloadIds = reqList;
  }

  try {
    const report = await runBenchmarkSuite({
      workloadIds,
      engines,
      profile: args.profile,
      requestedMode: args.mode,
      trials: args.trials,
      seed: args.seed,
    });

    const json = serializeBenchmarkReportJson(report);
    if (args.out) {
      writeOutputFile(args.out, json);
    } else {
      process.stdout.write(json);
    }

    if (args.csv) {
      writeOutputFile(args.csv, benchmarkReportToCsv(report));
    }

    const hasFailures = report.results.some(
      (r) =>
        r.status === "failed-tolerance" ||
        r.status === "failed-validation" ||
        r.status === "runtime-error",
    );
    return hasFailures ? 1 : 0;
  } catch (err) {
    console.error(`Runtime error running benchmark suite: ${(err as Error).message}`);
    return 2;
  } finally {
    disposeAllAdapters();
  }
}

const VALID_CATEGORIES = new Set<ScenarioCategory>([
  "intro",
  "collision",
  "contact",
  "energy",
  "machinery",
  "terrain",
  "buoyancy",
  "aerodynamics",
  "queries",
  "architecture",
  "stress",
  "flagship",
]);

interface SweepCliArgs {
  tags?: string[];
  category?: ScenarioCategory;
  scenarios?: string[];
  presets: "reference" | "all" | string[];
  seeds?: number[];
  steps?: number;
  compare: SweepCompareMode | "custom";
  baselineJs?: string;
  baselineWasm?: string;
  candidateJs?: string;
  candidateWasm?: string;
  candidateKrb?: boolean;
  candidateVelIters?: number;
  candidatePosIters?: number;
  candidateDt?: number;
  pauseOnFailure: boolean;
  diagnostics: boolean;
  failOnChaotic: boolean;
  siteBaseUrl: string;
  out?: string;
  md?: string;
  csv?: string;
  listTags?: boolean;
  help?: boolean;
}

function parseBoolFlagValue(flag: string, raw: string | undefined): boolean {
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new Error(`Invalid ${flag} value "${raw ?? ""}". Expected true | false.`);
}

function parseSweepCliArgs(argv: string[]): SweepCliArgs {
  const args: SweepCliArgs = {
    presets: "reference",
    compare: "none",
    pauseOnFailure: true,
    diagnostics: false,
    failOnChaotic: false,
    siteBaseUrl: "../",
  };

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--help" || tok === "-h") {
      args.help = true;
      continue;
    }
    if (tok === "--list-tags") {
      args.listTags = true;
      continue;
    }
    if (tok === "--pause-on-failure") {
      args.pauseOnFailure = true;
      continue;
    }
    if (tok === "--no-pause-on-failure") {
      args.pauseOnFailure = false;
      continue;
    }
    if (tok === "--diagnostics") {
      args.diagnostics = true;
      continue;
    }
    if (tok === "--fail-on-chaotic") {
      args.failOnChaotic = true;
      continue;
    }

    const next = argv[i + 1];
    switch (tok) {
      case "--tags":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --tags");
        }
        args.tags = next
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (args.tags.length === 0) {
          throw new Error("--tags must specify at least one tag.");
        }
        i++;
        break;
      case "--category":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --category");
        }
        if (!VALID_CATEGORIES.has(next as ScenarioCategory)) {
          throw new Error(
            `Unknown --category "${next}". Valid categories: ${Array.from(VALID_CATEGORIES).join(", ")}`,
          );
        }
        args.category = next as ScenarioCategory;
        i++;
        break;
      case "--scenarios":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --scenarios");
        }
        args.scenarios = next
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (args.scenarios.length === 0) {
          throw new Error("--scenarios must specify at least one scenario ID.");
        }
        i++;
        break;
      case "--presets":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --presets");
        }
        if (next === "reference" || next === "all") {
          args.presets = next;
        } else {
          const list = next
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          if (list.length === 0) {
            throw new Error("Invalid --presets value.");
          }
          args.presets = list;
        }
        i++;
        break;
      case "--seeds": {
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --seeds");
        }
        const parsed = next
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => {
            const n = Number(s);
            if (!Number.isInteger(n) || n < 0) {
              throw new Error(`Invalid seed "${s}" in --seeds`);
            }
            return n;
          });
        if (parsed.length === 0) {
          throw new Error("--seeds must specify at least one non-negative integer.");
        }
        args.seeds = parsed;
        i++;
        break;
      }
      case "--steps": {
        const n = Number(next);
        if (!next || next.startsWith("--") || !Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --steps value: ${next ?? ""}`);
        }
        args.steps = n;
        i++;
        break;
      }
      case "--compare":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --compare");
        }
        if (next !== "none" && next !== "custom" && !isComparisonMode(next)) {
          throw new Error(
            `Unknown --compare mode "${next}". Valid: none, custom, ${COMPARISON_MODES.join(", ")}`,
          );
        }
        args.compare = next as SweepCompareMode | "custom";
        i++;
        break;
      case "--baseline-js":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --baseline-js");
        }
        args.baselineJs = next;
        i++;
        break;
      case "--baseline-wasm":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --baseline-wasm");
        }
        args.baselineWasm = next;
        i++;
        break;
      case "--candidate-js":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --candidate-js");
        }
        args.candidateJs = next;
        i++;
        break;
      case "--candidate-wasm":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --candidate-wasm");
        }
        args.candidateWasm = next;
        i++;
        break;
      case "--candidate-krb":
        args.candidateKrb = parseBoolFlagValue("--candidate-krb", next);
        i++;
        break;
      case "--candidate-vel-iters": {
        const n = Number(next);
        if (!next || next.startsWith("--") || !Number.isInteger(n) || n < 1) {
          throw new Error(`Invalid --candidate-vel-iters value: ${next ?? ""}`);
        }
        args.candidateVelIters = n;
        i++;
        break;
      }
      case "--candidate-pos-iters": {
        const n = Number(next);
        if (!next || next.startsWith("--") || !Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --candidate-pos-iters value: ${next ?? ""}`);
        }
        args.candidatePosIters = n;
        i++;
        break;
      }
      case "--candidate-dt": {
        const n = Number(next);
        if (
          !next ||
          next.startsWith("--") ||
          !Number.isFinite(n) ||
          n <= 0
        ) {
          throw new Error(`Invalid --candidate-dt value: ${next ?? ""}`);
        }
        args.candidateDt = n;
        i++;
        break;
      }
      case "--site-base-url":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --site-base-url");
        }
        args.siteBaseUrl = next;
        i++;
        break;
      case "--out":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --out");
        }
        args.out = next;
        i++;
        break;
      case "--md":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --md");
        }
        args.md = next;
        i++;
        break;
      case "--csv":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --csv");
        }
        args.csv = next;
        i++;
        break;
      default:
        throw new Error(`Unknown CLI argument: ${tok}`);
    }
  }

  return args;
}

export async function runSweepCli(argv: string[]): Promise<number> {
  const usage =
    "Usage:\n" +
    "  node site/run-sweep.mjs [--tags <t1,t2>] [--category <cat>] [--scenarios <id1,id2>]\n" +
    "    [--presets <reference|all|p1,p2>] [--seeds <1,2,...>] [--steps <n>]\n" +
    "    [--compare <none|krb-ablation|simd-vs-scalar|iteration-sweep|timestep-sweep|thread-count|custom>]\n" +
    "    [--baseline-js <path>] [--baseline-wasm <path>] [--candidate-js <path>] [--candidate-wasm <path>]\n" +
    "    [--candidate-krb <true|false>] [--candidate-vel-iters <n>] [--candidate-pos-iters <n>] [--candidate-dt <sec>]\n" +
    "    [--pause-on-failure | --no-pause-on-failure] [--diagnostics] [--fail-on-chaotic]\n" +
    "    [--site-base-url <prefix>] [--out <file.json>] [--md <file.md>] [--csv <file.csv>]\n" +
    "  node site/run-sweep.mjs --list-tags\n" +
    "  node site/run-sweep.mjs --help";

  let args: SweepCliArgs;
  try {
    args = parseSweepCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  if (args.help) {
    console.log(usage);
    return 0;
  }

  if (args.listTags) {
    const tags = listAllScenarioTags();
    process.stdout.write(JSON.stringify({ tags }, null, 2) + "\n");
    return 0;
  }

  try {
    normalizeRelativeBaseUrl(args.siteBaseUrl);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  const compareMode: SweepCompareMode =
    args.compare === "custom" ? "local-experiment" : args.compare;

  let baselineBuild: BuildSelectionSpec | undefined;
  let candidateBuild: BuildSelectionSpec | undefined;

  if (args.baselineJs || args.baselineWasm) {
    if (!args.baselineJs || !args.baselineWasm) {
      console.error(
        "Error: Both --baseline-js and --baseline-wasm must be provided together.",
      );
      return 2;
    }
    const jsAbs = path.resolve(args.baselineJs);
    const wasmAbs = path.resolve(args.baselineWasm);
    if (!existsSync(jsAbs) || !existsSync(wasmAbs)) {
      console.error(
        `Error: Missing baseline WASM artifact (${!existsSync(jsAbs) ? jsAbs : wasmAbs}).`,
      );
      return 2;
    }
    baselineBuild = {
      id: "custom-baseline",
      label: `Custom Baseline (${path.basename(wasmAbs)})`,
      variant: "custom",
      jsGluePath: jsAbs,
      wasmPath: wasmAbs,
      requestedMode: "st",
    };
  }

  if (args.candidateJs || args.candidateWasm) {
    if (!args.candidateJs || !args.candidateWasm) {
      console.error(
        "Error: Both --candidate-js and --candidate-wasm must be provided together.",
      );
      return 2;
    }
    const jsAbs = path.resolve(args.candidateJs);
    const wasmAbs = path.resolve(args.candidateWasm);
    if (!existsSync(jsAbs) || !existsSync(wasmAbs)) {
      console.error(
        `Error: Missing candidate WASM artifact (${!existsSync(jsAbs) ? jsAbs : wasmAbs}).`,
      );
      return 2;
    }
    candidateBuild = {
      id: "custom-candidate",
      label: `Custom Candidate (${path.basename(wasmAbs)})`,
      variant: "custom",
      jsGluePath: jsAbs,
      wasmPath: wasmAbs,
      requestedMode: "st",
    };
  }

  if (args.compare === "custom" && !candidateBuild) {
    console.error(
      "Error: --compare custom requires --candidate-js and --candidate-wasm.",
    );
    return 2;
  }

  // Validate required scalar WASM binary up-front so missing artifact returns exit code 2
  if (compareMode === "simd-vs-scalar" && !candidateBuild) {
    try {
      await loadIsolatedNodeEngine({ variant: "scalar-st" });
    } catch (err) {
      console.error(`Error: ${(err as Error).message}`);
      return 2;
    }
  }

  // Validate scenario/tag/preset filters up-front so invalid inputs or 0 cases return exit code 2
  try {
    const matrix = expandSweepMatrix({
      tags: args.tags,
      category: args.category,
      scenarioIds: args.scenarios,
      presets: args.presets,
      seeds: args.seeds,
      stepsOverride: args.steps,
    });
    if (matrix.length === 0) {
      console.error("Error: Sweep filter matched 0 scenario cases.");
      return 2;
    }
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  const candidateOverrides =
    args.candidateKrb !== undefined ||
    args.candidateVelIters !== undefined ||
    args.candidatePosIters !== undefined
      ? {
          ...(args.candidateKrb !== undefined
            ? { hasKrb: args.candidateKrb }
            : {}),
          ...(args.candidateVelIters !== undefined
            ? { velocityIterations: args.candidateVelIters }
            : {}),
          ...(args.candidatePosIters !== undefined
            ? { positionIterations: args.candidatePosIters }
            : {}),
        }
      : undefined;

  try {
    const report = await runSweep({
      tags: args.tags,
      category: args.category,
      scenarioIds: args.scenarios,
      presets: args.presets,
      seeds: args.seeds,
      stepsOverride: args.steps,
      compareMode,
      pauseOnFirstFailure: args.pauseOnFailure,
      enableDiagnostics: args.diagnostics,
      failOnChaotic: args.failOnChaotic,
      siteBaseUrl: args.siteBaseUrl,
      baselineBuild,
      candidateBuild,
      candidateDt: args.candidateDt,
      candidateOverrides,
    });

    const json = serializeSweepReportJson(report);
    if (args.out) {
      writeOutputFile(args.out, json);
    } else {
      process.stdout.write(json);
    }
    if (args.md) {
      writeOutputFile(args.md, sweepReportToMarkdown(report));
    }
    if (args.csv) {
      writeOutputFile(args.csv, sweepReportToCsv(report));
    }

    const anyFailed = report.cases.some((c) => !c.passed);
    return anyFailed ? 1 : 0;
  } catch (err) {
    console.error(`Runtime error running sweep: ${(err as Error).message}`);
    return 2;
  }
}
