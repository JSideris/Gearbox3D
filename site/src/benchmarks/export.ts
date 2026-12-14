import type { EngineId } from "../adapters/types.js";
import type { BenchmarkSuiteReportV1 } from "./types.js";

export const BENCHMARK_CSV_HEADERS = [
  "schema_version",
  "created_at",
  "profile",
  "requested_mode",
  "workload_id",
  "workload_revision",
  "category",
  "engine_id",
  "engine_version",
  "actual_mode",
  "trial_index",
  "run_order_position",
  "status",
  "rank",
  "ranking_exclusion_reason",
  "timing_granularity",
  "batch_size",
  "timer_resolution_us",
  "sample_count",
  "median_ms",
  "p95_ms",
  "p99_ms",
  "mean_ms",
  "trial_cv_pct",
  "startup_ms",
  "world_setup_ms",
  "warmup_ms",
  "active_bodies",
  "sleeping_bodies",
  "memory_bytes",
  "git_commit",
  "engine_hash",
  "platform",
  "browser_or_node",
  "hardware_concurrency",
  "disclosed_settings_json",
  "failed_invariants",
  "key_measurements_json",
] as const;

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function resolveEngineHash(
  report: BenchmarkSuiteReportV1,
  engineId: EngineId,
  actualMode: "st" | "mt",
): string {
  if (engineId === "gearbox3d") {
    return actualMode === "mt"
      ? report.build.wasmMtSha256
      : report.build.wasmStSha256;
  }
  if (engineId === "rapier3d") {
    return report.build.engines.rapier3d.bundleSha256;
  }
  if (engineId === "cannon-es") {
    return report.build.engines["cannon-es"].bundleSha256;
  }
  return report.build.engines.jolt.bundleSha256;
}

export function serializeBenchmarkReportJson(
  report: BenchmarkSuiteReportV1,
): string {
  return JSON.stringify(report, null, 2) + "\n";
}

export function benchmarkReportToCsv(report: BenchmarkSuiteReportV1): string {
  const lines: string[] = [BENCHMARK_CSV_HEADERS.join(",")];
  const env = report.environment;
  const browserOrNode =
    env.runtime === "browser" ? env.userAgent || "browser" : `node ${env.nodeVersion}`;

  for (const res of report.results) {
    const engineHash = resolveEngineHash(report, res.engineId, res.actualMode);
    const disclosedJson = res.disclosedSettings
      ? JSON.stringify(res.disclosedSettings)
      : "";
    const cvPct =
      res.aggregate?.variability.trialCvPct !== undefined
        ? res.aggregate.variability.trialCvPct.toFixed(4)
        : "";

    if (res.trials.length === 0) {
      const row = [
        report.schemaVersion,
        report.createdAt,
        report.profile,
        report.requestedMode,
        res.workloadId,
        res.workloadRevision,
        res.category,
        res.engineId,
        res.engineVersion,
        res.actualMode,
        -1,
        -1,
        res.status,
        res.rank ?? "",
        res.rankingExclusionReason ?? "",
        "",
        "",
        env.timerResolutionUs,
        0,
        "",
        "",
        "",
        "",
        cvPct,
        res.startupMs.toFixed(4),
        "",
        res.warmupMs.toFixed(4),
        "",
        "",
        "",
        report.build.gitCommit,
        engineHash,
        env.platform,
        browserOrNode,
        env.hardwareConcurrency,
        disclosedJson,
        res.rankingExclusionReason ?? res.errorMessage ?? "",
        "",
      ];
      lines.push(row.map(csvEscape).join(","));
      continue;
    }

    for (const tr of res.trials) {
      const failedInvariants = tr.invariants
        .filter((inv) => !inv.passed)
        .map((inv) => `${inv.id}:${inv.observed}(exp ${inv.expected})`)
        .join("; ");
      const row = [
        report.schemaVersion,
        report.createdAt,
        report.profile,
        report.requestedMode,
        res.workloadId,
        res.workloadRevision,
        res.category,
        res.engineId,
        res.engineVersion,
        res.actualMode,
        tr.trialIndex,
        tr.runOrderPosition,
        res.status,
        res.rank ?? "",
        res.rankingExclusionReason ?? "",
        tr.timingGranularity,
        tr.batchSize,
        env.timerResolutionUs,
        tr.sampleCount,
        tr.medianMs.toFixed(6),
        tr.p95Ms.toFixed(6),
        tr.p99Ms.toFixed(6),
        tr.meanMs.toFixed(6),
        cvPct,
        res.startupMs.toFixed(4),
        tr.worldSetupMs.toFixed(4),
        tr.warmupMs.toFixed(4),
        tr.activeBodies,
        tr.sleepingBodies,
        tr.memoryBytes,
        report.build.gitCommit,
        engineHash,
        env.platform,
        browserOrNode,
        env.hardwareConcurrency,
        disclosedJson,
        failedInvariants,
        JSON.stringify(tr.measurements),
      ];
      lines.push(row.map(csvEscape).join(","));
    }
  }

  return lines.join("\n") + "\n";
}
