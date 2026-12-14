import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUILD_METADATA } from "virtual:build-metadata";
import { SCENARIO_SOURCES } from "virtual:scenario-sources";
import { Gearbox3DAdapter } from "../adapters/gearbox3d-adapter.js";
import { UnsupportedCapabilityError } from "../adapters/types.js";
import { ViewportRenderer } from "../renderer/viewport-renderer.js";
import { createSeededRng } from "../scenarios/prng.js";
import {
  SCENARIO_REGISTRY,
  getScenario,
  listScenarios,
  resolveScenarioConfig,
} from "../scenarios/registry.js";
import type { ParameterValue, StepInputAction } from "../scenarios/types.js";
import { TelemetryRecorder } from "../telemetry/telemetry-recorder.js";
import { AnomalyMonitor } from "./anomaly-monitor.js";
import {
  BODY_METRIC_DEFS,
  inspectBody,
  resolveBodyByStableId,
  sampleBodyMetric,
} from "./body-inspector.js";
import { loadNodeEngine } from "./engine-loader.js";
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
  AnomalyMonitor,
  BODY_METRIC_DEFS,
  BUILD_METADATA,
  Gearbox3DAdapter,
  REPRO_SCHEMA_VERSION,
  RewindRingBuffer,
  SCENARIO_REGISTRY,
  SCENARIO_SOURCES,
  ScenarioRunner,
  TelemetryRecorder,
  UnsupportedCapabilityError,
  ViewportRenderer,
  createReproReport,
  createSeededRng,
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
  getScenario,
  inspectBody,
  listScenarios,
  loadNodeEngine,
  parseReproReport,
  resolveBodyByStableId,
  resolveScenarioConfig,
  sampleBodyMetric,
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
