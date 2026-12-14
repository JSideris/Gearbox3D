import {
  ADAPTER_DESCRIPTORS,
  ENGINE_IDS,
  disposeAllAdapters,
  isEngineId,
} from "../../adapters/registry.js";
import type { EngineId } from "../../adapters/types.js";
import {
  benchmarkReportToCsv,
  serializeBenchmarkReportJson,
} from "../../benchmarks/export.js";
import { runBenchmarkSuite } from "../../benchmarks/protocol-runner.js";
import type { BenchmarkProfile } from "../../benchmarks/types.js";
import {
  ALL_BENCHMARK_WORKLOADS,
  BENCHMARK_WORKLOADS,
  EXTENDED_BENCHMARK_WORKLOADS,
  getBenchmarkWorkload,
  listBenchmarkWorkloads,
} from "../../benchmarks/workloads/index.js";
import { writeOutputFile } from "./scenario-cli.js";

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
    "  node site/run-benchmark.mjs [--workload <id|all|extended|all-24|performance|fidelity>] [--engines <gearbox3d,rapier3d,jolt,cannon-es>] [--profile <defaults|matched-workload|matched-accuracy>] [--mode <auto|st|mt>] [--trials <n>] [--seed <n>] [--out <file.json>] [--csv <file.csv>]\n" +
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
  } else if (args.workload === "extended") {
    workloadIds = EXTENDED_BENCHMARK_WORKLOADS.map((w) => w.id);
  } else if (args.workload === "all-24") {
    workloadIds = ALL_BENCHMARK_WORKLOADS.map((w) => w.id);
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
        const known = ALL_BENCHMARK_WORKLOADS.map((w) => w.id).join(", ");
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
