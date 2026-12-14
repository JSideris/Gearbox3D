import fs from "node:fs";
import path from "node:path";
import {
  ENGINE_IDS,
  disposeAllAdapters,
  isEngineId,
} from "../adapters/registry.js";
import type { EngineId } from "../adapters/types.js";
import {
  ENGINE_EVALUATIONS,
  getEngineEvaluation,
} from "../adapters/engine-evaluations.js";
import {
  ALL_BENCHMARK_WORKLOADS,
  EXTENDED_BENCHMARK_WORKLOADS,
} from "../benchmarks/workloads/index.js";
import {
  assignAccuracyRanks,
  computeSustainableBudgets,
  markParetoFrontier,
  summarizeTrialValues,
} from "./budget-math.js";
import {
  ACCURACY_STUDY_DEFINITIONS,
  ALL_STUDY_CATALOG,
  SCALING_STUDY_DEFINITIONS,
} from "./definitions.js";
import {
  STUDY_CSV_HEADERS,
  serializeStudyDatasetJson,
  studyDatasetToCsv,
} from "./export.js";
import { runStudies } from "./runner.js";

export {
  ACCURACY_STUDY_DEFINITIONS,
  ALL_BENCHMARK_WORKLOADS,
  ALL_STUDY_CATALOG,
  ENGINE_EVALUATIONS,
  EXTENDED_BENCHMARK_WORKLOADS,
  SCALING_STUDY_DEFINITIONS,
  STUDY_CSV_HEADERS,
  assignAccuracyRanks,
  computeSustainableBudgets,
  getEngineEvaluation,
  markParetoFrontier,
  runStudies,
  serializeStudyDatasetJson,
  studyDatasetToCsv,
  summarizeTrialValues,
};

interface StudiesCliArgs {
  study: string;
  engines: string[];
  trials?: number;
  seed: number;
  quick: boolean;
  strict: boolean;
  out?: string;
  csv?: string;
  list?: boolean;
  help?: boolean;
}

const KNOWN_STUDY_IDS = new Set([
  "all",
  "accuracy",
  "scaling",
  "simd",
  "krb",
  ...ALL_STUDY_CATALOG.map((s) => s.id),
]);

function parseStudiesCliArgs(argv: string[]): StudiesCliArgs {
  const args: StudiesCliArgs = {
    study: "all",
    engines: [...ENGINE_IDS],
    seed: 1,
    quick: false,
    strict: false,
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
    if (tok === "--quick") {
      args.quick = true;
      continue;
    }
    if (tok === "--strict") {
      args.strict = true;
      continue;
    }
    const next = argv[i + 1];
    switch (tok) {
      case "--study":
        if (!next || next.startsWith("--")) {
          throw new Error("Missing value for --study");
        }
        args.study = next;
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

function writeFileEnsureDir(filePath: string, content: string): void {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
}

export async function runStudiesCli(argv: string[]): Promise<number> {
  const usage =
    "Usage:\n" +
    "  node site/run-studies.mjs [--study <all|accuracy|scaling|simd|krb|id1,id2>] [--engines <gearbox3d,rapier3d,jolt,cannon-es>] [--trials <n>] [--seed <n>] [--quick] [--strict] [--out <file.json>] [--csv <file.csv>]\n" +
    "  node site/run-studies.mjs --list";

  let args: StudiesCliArgs;
  try {
    args = parseStudiesCliArgs(argv);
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
      engines: [...ENGINE_IDS],
      studies: ALL_STUDY_CATALOG,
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

  const studyTokens = args.study
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (studyTokens.length === 0) {
    console.error("Error: --study cannot be empty.");
    return 2;
  }
  for (const tok of studyTokens) {
    if (!KNOWN_STUDY_IDS.has(tok)) {
      console.error(
        `Error: Unknown study "${tok}". Known values: ${Array.from(KNOWN_STUDY_IDS).join(", ")}`,
      );
      return 2;
    }
  }

  try {
    const dataset = await runStudies({
      studyIds: studyTokens,
      engines,
      trials: args.trials ?? (args.quick ? 1 : 3),
      seed: args.seed,
      quick: args.quick,
      onProgress: (ev) => {
        if (args.out) {
          process.stderr.write(
            `[studies ${ev.completedUnits}/${ev.totalUnits}] ${ev.detail}\n`,
          );
        }
      },
    });

    const json = serializeStudyDatasetJson(dataset);
    if (args.out) {
      writeFileEnsureDir(args.out, json);
    } else {
      process.stdout.write(json);
    }
    if (args.csv) {
      writeFileEnsureDir(args.csv, studyDatasetToCsv(dataset));
    }

    if (args.strict) {
      const hasRuntimeError =
        dataset.accuracyStudies.some((s) =>
          s.points.some((p) => p.status === "runtime-error"),
        ) ||
        dataset.scalingStudies.some((s) =>
          s.points.some((p) => p.status === "runtime-error"),
        );
      const simdFailed =
        dataset.simdStudy !== null &&
        (!dataset.simdStudy.available ||
          dataset.simdStudy.cases.some((c) => !c.passed));
      const krbFailed =
        dataset.krbStudy !== null &&
        (!dataset.krbStudy.sameBinaryVerified ||
          dataset.krbStudy.cases.some((c) => !c.krbOnPassed));
      if (hasRuntimeError || simdFailed || krbFailed) {
        return 1;
      }
    }

    return 0;
  } catch (err) {
    console.error(`Error running studies: ${(err as Error).message}`);
    return 2;
  } finally {
    disposeAllAdapters();
  }
}
