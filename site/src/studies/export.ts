import type { EngineId } from "../adapters/types.js";
import type { StudyDatasetV1 } from "./types.js";

export const STUDY_CSV_HEADERS = [
  "schema_version",
  "created_at",
  "study_kind",
  "study_id",
  "engine_id",
  "case_or_rung_id",
  "body_count",
  "status",
  "passed",
  "rank",
  "pareto_frontier",
  "median_ms",
  "p95_ms",
  "p99_ms",
  "cv_pct",
  "primary_metric_name",
  "primary_metric_value",
  "secondary_metric_name",
  "secondary_metric_value",
  "memory_bytes",
  "git_commit",
  "engine_hash",
  "failed_invariants",
  "notes",
] as const;

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function engineHashFor(dataset: StudyDatasetV1, engineId: EngineId): string {
  if (engineId === "gearbox3d") return dataset.build.wasmStSha256;
  if (engineId === "rapier3d") return dataset.build.engines.rapier3d.bundleSha256;
  if (engineId === "cannon-es") return dataset.build.engines["cannon-es"].bundleSha256;
  return dataset.build.engines.jolt.bundleSha256;
}

export function serializeStudyDatasetJson(dataset: StudyDatasetV1): string {
  return JSON.stringify(dataset, null, 2) + "\n";
}

export function studyDatasetToCsv(dataset: StudyDatasetV1): string {
  const lines: string[] = [STUDY_CSV_HEADERS.join(",")];
  const commit = dataset.build.gitCommit;

  for (const study of dataset.accuracyStudies) {
    for (const pt of study.points) {
      const row = [
        dataset.schemaVersion,
        dataset.createdAt,
        "accuracy",
        study.id,
        pt.engineId,
        pt.rungId,
        "",
        pt.status,
        pt.passed,
        pt.rank ?? "",
        pt.onParetoFrontier,
        Number.isFinite(pt.medianMs) ? pt.medianMs.toFixed(6) : "",
        Number.isFinite(pt.p95Ms) ? pt.p95Ms.toFixed(6) : "",
        Number.isFinite(pt.p99Ms) ? pt.p99Ms.toFixed(6) : "",
        pt.cvPct.toFixed(4),
        study.primaryErrorKey,
        Number.isFinite(pt.primaryError) ? pt.primaryError.toFixed(6) : "",
        study.secondaryErrorKey ?? "",
        pt.secondaryError !== undefined && Number.isFinite(pt.secondaryError)
          ? pt.secondaryError.toFixed(6)
          : "",
        "",
        commit,
        engineHashFor(dataset, pt.engineId),
        pt.failedInvariants.join("; "),
        pt.rankingExclusionReason ?? "",
      ];
      lines.push(row.map(csvEscape).join(","));
    }
  }

  for (const study of dataset.scalingStudies) {
    for (const pt of study.points) {
      const row = [
        dataset.schemaVersion,
        dataset.createdAt,
        "scaling",
        study.id,
        pt.engineId,
        `N=${pt.bodyCount}`,
        pt.bodyCount,
        pt.status,
        pt.passed,
        "",
        "",
        Number.isFinite(pt.medianMs) ? pt.medianMs.toFixed(6) : "",
        Number.isFinite(pt.p95Ms) ? pt.p95Ms.toFixed(6) : "",
        Number.isFinite(pt.p99Ms) ? pt.p99Ms.toFixed(6) : "",
        pt.cvPct.toFixed(4),
        "bytesPerBody",
        pt.bytesPerBody.toFixed(2),
        "",
        "",
        pt.memoryBytes,
        commit,
        engineHashFor(dataset, pt.engineId),
        pt.failedInvariants.join("; "),
        "",
      ];
      lines.push(row.map(csvEscape).join(","));
    }
  }

  if (dataset.simdStudy) {
    for (const c of dataset.simdStudy.cases) {
      const row = [
        dataset.schemaVersion,
        dataset.createdAt,
        "simd",
        dataset.simdStudy.id,
        "gearbox3d",
        c.caseId,
        c.bodyCount,
        c.passed ? "passed" : "failed-tolerance",
        c.passed,
        "",
        "",
        c.simdMedianMs.toFixed(6),
        "",
        "",
        "",
        "speedupRatio",
        c.speedupRatio.toFixed(4),
        "maxPositionDiffM",
        c.maxPositionDiffM.toExponential(4),
        "",
        commit,
        `${dataset.simdStudy.wasmSimdSha256}|${dataset.simdStudy.wasmScalarSha256}`,
        "",
        `scalarMedianMs=${c.scalarMedianMs.toFixed(6)}`,
      ];
      lines.push(row.map(csvEscape).join(","));
    }
  }

  if (dataset.krbStudy) {
    for (const c of dataset.krbStudy.cases) {
      const row = [
        dataset.schemaVersion,
        dataset.createdAt,
        "krb",
        dataset.krbStudy.id,
        "gearbox3d",
        c.caseId,
        "",
        c.krbOnPassed ? "passed" : "failed-tolerance",
        c.krbOnPassed,
        "",
        "",
        c.krbOnMedianMs.toFixed(6),
        "",
        "",
        "",
        "krbOnPeakEnergyRatio",
        c.krbOnPeakEnergyRatio.toFixed(6),
        "krbOffPeakEnergyRatio",
        c.krbOffPeakEnergyRatio.toFixed(6),
        "",
        commit,
        dataset.krbStudy.wasmSha256,
        "",
        `krbOverheadPct=${c.krbOverheadPct.toFixed(2)}, krbOffFirstFailStep=${c.krbOffFirstFailStep ?? "none"}`,
      ];
      lines.push(row.map(csvEscape).join(","));
    }
  }

  return lines.join("\n") + "\n";
}
