import { existsSync } from "node:fs";
import path from "node:path";
import {
  expandSweepMatrix,
  listAllScenarioTags,
  normalizeRelativeBaseUrl,
  runSweep,
  serializeSweepReportJson,
  sweepReportToCsv,
  sweepReportToMarkdown,
} from "../../compare/sweep-runner.js";
import {
  COMPARISON_MODES,
  isComparisonMode,
  type BuildSelectionSpec,
  type SweepCompareMode,
} from "../../compare/types.js";
import type { ScenarioCategory } from "../../scenarios/types.js";
import { loadIsolatedNodeEngine } from "../engine-loader.js";
import { writeOutputFile } from "./scenario-cli.js";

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
