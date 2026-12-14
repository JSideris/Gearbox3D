import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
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
import type { ParameterValue } from "../scenarios/types.js";
import { TelemetryRecorder } from "../telemetry/telemetry-recorder.js";
import {
  BODY_METRIC_DEFS,
  inspectBody,
  resolveBodyByStableId,
  sampleBodyMetric,
} from "./body-inspector.js";
import { loadNodeEngine } from "./engine-loader.js";
import { ScenarioRunner } from "./scenario-runner.js";

export {
  BODY_METRIC_DEFS,
  Gearbox3DAdapter,
  SCENARIO_REGISTRY,
  ScenarioRunner,
  TelemetryRecorder,
  UnsupportedCapabilityError,
  ViewportRenderer,
  createSeededRng,
  getScenario,
  inspectBody,
  listScenarios,
  loadNodeEngine,
  resolveBodyByStableId,
  resolveScenarioConfig,
  sampleBodyMetric,
};

interface CliArgs {
  scenario?: string;
  preset?: string;
  seed?: number;
  steps?: number;
  out?: string;
  csv?: string;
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

export async function runScenarioCli(argv: string[]): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  if (args.help || !args.scenario) {
    const usage =
      "Usage: node site/run-scenario.mjs --scenario <id> [--preset <id>] [--seed <n>] [--steps <n>] [--param <key=value>] [--out <file.json>] [--csv <file.csv>]";
    if (args.help) {
      console.log(usage);
      return 0;
    }
    console.error(`Error: --scenario is required.\n${usage}`);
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
  try {
    resolvedConfig = resolveScenarioConfig(scenario.id, {
      presetId: args.preset,
      seed: args.seed,
      targetSteps: args.steps,
      params: Object.keys(args.params).length > 0 ? args.params : undefined,
    });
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
    telemetryConfig: { maxSamples: Infinity },
  });

  try {
    runner.init();
    const summary = runner.stepMany(resolvedConfig.targetSteps);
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
