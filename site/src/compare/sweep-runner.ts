import { BUILD_METADATA } from "virtual:build-metadata";
import {
  loadIsolatedNodeEngine,
  type IsolatedNodeEngineResult,
} from "../runner/engine-loader.js";
import {
  createReproReport,
  encodeCompactReproUrlToken,
  type ReproReportV1,
} from "../runner/repro-report.js";
import { ScenarioRunner } from "../runner/scenario-runner.js";
import {
  getScenario,
  listScenarios,
  resolveScenarioConfig,
} from "../scenarios/registry.js";
import type { ScenarioDefinition } from "../scenarios/types.js";
import {
  DualBuildOrchestrator,
  NodeIsolatedRuntimeClient,
} from "./dual-runner.js";
import {
  SWEEP_PERFORMANCE_METHODOLOGY_NOTE,
  SWEEP_SCHEMA_VERSION,
  type ComparisonMode,
  type ComparisonSide,
  type IsolatedRuntimeClient,
  type SweepCaseResult,
  type SweepCaseStatus,
  type SweepCompareMode,
  type SweepOptions,
  type SweepReportV1,
  type SweepSummary,
} from "./types.js";

export interface SweepMatrixItem {
  caseId: string;
  scenario: ScenarioDefinition;
  presetId: string;
  seed: number;
  targetSteps: number;
}

export function listAllScenarioTags(): string[] {
  const tags = new Set<string>();
  for (const s of listScenarios()) {
    for (const t of s.tags) tags.add(t);
  }
  return Array.from(tags).sort((a, b) => a.localeCompare(b));
}

export function normalizeRelativeBaseUrl(raw?: string): string {
  const trimmed = (raw ?? "../").trim();
  if (!trimmed) return "../";
  // Enforce strictly relative URLs (never root-relative "/...")
  if (trimmed.startsWith("/")) {
    throw new Error(
      `siteBaseUrl must be relative (e.g. "../" or "./"), not root-relative: "${trimmed}"`,
    );
  }
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function expandSweepMatrix(options: SweepOptions): SweepMatrixItem[] {
  let scenarios = listScenarios();

  if (options.scenarioIds && options.scenarioIds.length > 0) {
    const resolved: ScenarioDefinition[] = [];
    for (const id of options.scenarioIds) {
      const sc = getScenario(id);
      if (!sc) {
        throw new Error(`Unknown scenario ID "${id}"`);
      }
      resolved.push(sc);
    }
    scenarios = resolved;
  }

  if (options.category) {
    scenarios = scenarios.filter((s) => s.category === options.category);
  }

  if (options.tags && options.tags.length > 0) {
    const knownTags = new Set(listAllScenarioTags());
    for (const t of options.tags) {
      if (!knownTags.has(t)) {
        throw new Error(
          `Unknown scenario tag "${t}". Available tags: ${Array.from(knownTags).join(", ")}`,
        );
      }
    }
    const wanted = new Set(options.tags);
    scenarios = scenarios.filter((s) => s.tags.some((t) => wanted.has(t)));
  }

  const presetSelector = options.presets ?? "reference";
  const items: SweepMatrixItem[] = [];

  for (const scenario of scenarios) {
    let presetIds: string[];
    if (presetSelector === "reference") {
      presetIds = [scenario.referencePresetId];
    } else if (presetSelector === "all") {
      presetIds = scenario.presets.map((p) => p.id);
    } else {
      presetIds = presetSelector.filter((pid) =>
        scenario.presets.some((p) => p.id === pid),
      );
    }

    for (const presetId of presetIds) {
      const cfg = resolveScenarioConfig(scenario.id, {
        presetId,
        targetSteps: options.stepsOverride,
      });
      const seeds =
        options.seeds && options.seeds.length > 0 ? options.seeds : [cfg.seed];

      for (const seed of seeds) {
        const cleanSeed = Math.trunc(seed) >>> 0;
        const caseId = `${scenario.id}@${presetId}#${cleanSeed}`;
        items.push({
          caseId,
          scenario,
          presetId,
          seed: cleanSeed,
          targetSteps: cfg.targetSteps,
        });
      }
    }
  }

  return items;
}

function buildReproLinks(args: {
  baseUrl: string;
  scenarioId: string;
  presetId: string;
  seed: number;
  compareMode: SweepCompareMode;
  report: ReproReportV1;
  options: SweepOptions;
}): {
  examplesReproLink: string;
  compareReproLink: string;
  reproTooLarge: boolean;
  compareQuery: SweepCaseResult["compareQuery"];
} {
  const encoded = encodeCompactReproUrlToken(args.report);
  const base = args.baseUrl;

  const effectiveCompareMode: ComparisonMode =
    args.compareMode !== "none"
      ? args.compareMode
      : args.presetId === "krb-off" ||
          args.options.candidateOverrides?.hasKrb === false
        ? "krb-ablation"
        : "release-vs-current";

  const examplesReproLink = encoded.tooLarge
    ? `${base}examples/?scene=${encodeURIComponent(args.scenarioId)}&preset=${encodeURIComponent(args.presetId)}&seed=${args.seed}`
    : `${base}examples/?repro=${encoded.token}`;

  const cmpParams = new URLSearchParams();
  cmpParams.set("mode", effectiveCompareMode);
  if (encoded.tooLarge) {
    cmpParams.set("scene", args.scenarioId);
    cmpParams.set("preset", args.presetId);
    cmpParams.set("seed", String(args.seed));
    cmpParams.set("steps", String(args.report.failureStep ?? args.report.targetStep));
  } else {
    cmpParams.set("repro", encoded.token);
  }
  cmpParams.set("jump", "first-failure");

  const compareQuery: NonNullable<SweepCaseResult["compareQuery"]> = {
    mode: effectiveCompareMode,
  };

  if (args.options.candidateOverrides?.hasKrb !== undefined) {
    cmpParams.set("cKrb", String(args.options.candidateOverrides.hasKrb));
    compareQuery.cKrb = args.options.candidateOverrides.hasKrb;
  } else if (effectiveCompareMode === "krb-ablation") {
    cmpParams.set("cKrb", "false");
    compareQuery.cKrb = false;
  }
  if (args.options.candidateOverrides?.velocityIterations !== undefined) {
    cmpParams.set("cVel", String(args.options.candidateOverrides.velocityIterations));
    compareQuery.cVel = args.options.candidateOverrides.velocityIterations;
  }
  if (args.options.candidateOverrides?.positionIterations !== undefined) {
    cmpParams.set("cPos", String(args.options.candidateOverrides.positionIterations));
    compareQuery.cPos = args.options.candidateOverrides.positionIterations;
  }
  if (args.options.candidateDt !== undefined) {
    cmpParams.set("cDt", String(args.options.candidateDt));
    compareQuery.cDt = args.options.candidateDt;
  }
  if (args.options.baselineBuild?.id) {
    cmpParams.set("bBuild", args.options.baselineBuild.id);
    compareQuery.bBuild = args.options.baselineBuild.id;
  }
  if (args.options.candidateBuild?.id) {
    cmpParams.set("cBuild", args.options.candidateBuild.id);
    compareQuery.cBuild = args.options.candidateBuild.id;
  }
  if (
    args.options.candidateBuild?.requestedMode === "st" ||
    args.options.candidateBuild?.requestedMode === "mt"
  ) {
    cmpParams.set("cMode", args.options.candidateBuild.requestedMode);
    compareQuery.cMode = args.options.candidateBuild.requestedMode;
  }

  return {
    examplesReproLink,
    compareReproLink: `${base}compare/?${cmpParams.toString()}`,
    reproTooLarge: encoded.tooLarge,
    compareQuery,
  };
}

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function detectEnvironmentInfo(): SweepReportV1["environment"] {
  const isNode =
    typeof process !== "undefined" && Boolean(process.versions?.node);
  const proc = (
    globalThis as {
      process?: { platform?: string; versions?: { node?: string } };
    }
  ).process;
  const nav = (
    globalThis as {
      navigator?: { userAgent?: string; hardwareConcurrency?: number };
    }
  ).navigator;
  return {
    runtime: isNode ? "node" : "browser",
    platform: isNode
      ? proc?.platform ?? "unknown"
      : nav?.userAgent ?? "browser",
    ...(isNode && proc?.versions?.node
      ? { nodeVersion: proc.versions.node }
      : {}),
    ...(!isNode && nav?.userAgent ? { userAgent: nav.userAgent } : {}),
    hardwareConcurrency:
      typeof nav?.hardwareConcurrency === "number"
        ? nav.hardwareConcurrency
        : 1,
    performanceMethodologyNote: SWEEP_PERFORMANCE_METHODOLOGY_NOTE,
  };
}

export interface RunSweepRuntimeHooks {
  /**
   * Optional custom runtime client factory (used by browser `/compare/` UI to run
   * interactive in-browser sweeps on isolated iframes or local engine).
   */
  createClient?: (side: ComparisonSide) => IsolatedRuntimeClient;
  /**
   * Optional pre-loaded single-runtime engine for `compareMode: "none"` in browser.
   */
  singleEngine?: {
    engine: IsolatedNodeEngineResult["engine"];
    runtime: IsolatedNodeEngineResult["runtime"];
    buildHash: string;
  };
}

export async function runSweep(
  options: SweepOptions = {},
  hooks: RunSweepRuntimeHooks = {},
): Promise<SweepReportV1> {
  const startedAt = nowMs();
  const baseUrl = normalizeRelativeBaseUrl(options.siteBaseUrl);
  const compareMode: SweepCompareMode = options.compareMode ?? "none";
  const pauseOnFirstFailure = options.pauseOnFirstFailure ?? true;
  const enableDiagnostics = Boolean(options.enableDiagnostics);
  const failOnChaotic = Boolean(options.failOnChaotic);

  const matrix = expandSweepMatrix(options);
  if (matrix.length === 0) {
    throw new Error("Sweep filter matched 0 scenario cases.");
  }

  let baselineBuildHash = BUILD_METADATA.wasmStSha256;
  let candidateBuildHash = BUILD_METADATA.wasmStSha256;

  // For single-build Node sweeps, load one fresh isolated engine instance for the sweep
  let singleLoaded = hooks.singleEngine ?? null;
  if (compareMode === "none" && !singleLoaded) {
    const loaded = await loadIsolatedNodeEngine({
      variant: options.candidateBuild?.variant ?? "simd-st",
      jsGluePath: options.candidateBuild?.jsGluePath,
      wasmPath: options.candidateBuild?.wasmPath,
      gearboxModulePath: options.candidateBuild?.gearboxModulePath,
    });
    singleLoaded = {
      engine: loaded.engine,
      runtime: loaded.runtime,
      buildHash: loaded.buildHash,
    };
    baselineBuildHash = loaded.buildHash;
    candidateBuildHash = loaded.buildHash;
  }

  const cases: SweepCaseResult[] = [];
  const createClient =
    hooks.createClient ??
    ((side: ComparisonSide) => new NodeIsolatedRuntimeClient(side));

  for (let idx = 0; idx < matrix.length; idx++) {
    const item = matrix[idx];
    const caseStart = nowMs();

    if (compareMode === "none") {
      const runner = new ScenarioRunner(singleLoaded!.engine, item.scenario, {
        presetId: item.presetId,
        seed: item.seed,
        targetSteps: item.targetSteps,
        dt: options.candidateDt,
        worldOverrides: options.candidateOverrides,
        pauseOnFirstFailure,
        enableDiagnostics,
        telemetryConfig: { maxSamples: Infinity },
      });

      try {
        runner.init();
        const summary = runner.stepMany(item.targetSteps, {
          stopOnFailure: pauseOnFirstFailure,
        });
        const durationMs = Math.max(0, nowMs() - caseStart);
        const passed = summary.allInvariantsPassed;
        const status: SweepCaseStatus = passed ? "passed" : "failed";

        const failedSrc = summary.firstFailure
          ? summary.firstFailure.failedChecks
          : summary.failedInvariants;

        let reproReport: ReproReportV1 | undefined;
        let links: ReturnType<typeof buildReproLinks> | undefined;
        if (!passed) {
          reproReport = createReproReport(runner, {
            runtime: singleLoaded!.runtime,
            selectedBodyId: summary.firstFailure?.affectedBodyIds[0] ?? null,
          });
          reproReport.build.wasmStSha256 = singleLoaded!.buildHash;
          links = buildReproLinks({
            baseUrl,
            scenarioId: item.scenario.id,
            presetId: item.presetId,
            seed: item.seed,
            compareMode,
            report: reproReport,
            options,
          });
        }

        const caseRes: SweepCaseResult = {
          caseId: item.caseId,
          scenarioId: item.scenario.id,
          scenarioTitle: item.scenario.title,
          category: item.scenario.category,
          tags: [...item.scenario.tags],
          presetId: item.presetId,
          seed: item.seed,
          targetSteps: item.targetSteps,
          completedSteps: summary.steps,
          compareMode,
          status,
          passed,
          firstDivergenceStep: null,
          firstFailureStep: summary.firstFailure?.step ?? null,
          failedInvariants: failedSrc.map((inv) => ({
            id: inv.id,
            label: inv.label,
            step: inv.step,
            observed: inv.observed,
            expected: inv.expected,
            ...(inv.unit ? { unit: inv.unit } : {}),
            ...(inv.bodyId !== undefined ? { bodyId: inv.bodyId } : {}),
          })),
          maxPositionDiffM: 0,
          rmsPositionDiffM: 0,
          maxOrientationDiffDeg: 0,
          maxMeasurementDiff: 0,
          durationMs,
          ...(links
            ? {
                examplesReproLink: links.examplesReproLink,
                compareReproLink: links.compareReproLink,
                reproTooLarge: links.reproTooLarge,
                compareQuery: links.compareQuery,
              }
            : {}),
          ...(reproReport ? { reproReport } : {}),
        };
        cases.push(caseRes);
        options.onCaseProgress?.({
          index: idx + 1,
          total: matrix.length,
          caseId: item.caseId,
          status,
        });
      } catch (err) {
        const durationMs = Math.max(0, nowMs() - caseStart);
        cases.push({
          caseId: item.caseId,
          scenarioId: item.scenario.id,
          scenarioTitle: item.scenario.title,
          category: item.scenario.category,
          tags: [...item.scenario.tags],
          presetId: item.presetId,
          seed: item.seed,
          targetSteps: item.targetSteps,
          completedSteps: 0,
          compareMode,
          status: "error",
          passed: false,
          firstDivergenceStep: null,
          firstFailureStep: null,
          failedInvariants: [],
          maxPositionDiffM: 0,
          rmsPositionDiffM: 0,
          maxOrientationDiffDeg: 0,
          maxMeasurementDiff: 0,
          durationMs,
          errorMessage: (err as Error).message,
        });
        options.onCaseProgress?.({
          index: idx + 1,
          total: matrix.length,
          caseId: item.caseId,
          status: "error",
        });
      } finally {
        runner.dispose();
      }
      continue;
    }

    // Dual-runtime comparison sweep case
    const baseClient = createClient("baseline");
    const candClient = createClient("candidate");
    const orchestrator = new DualBuildOrchestrator(baseClient, candClient);
    try {
      const initRes = await orchestrator.init({
        mode: compareMode,
        scenarioId: item.scenario.id,
        presetId: item.presetId,
        seed: item.seed,
        targetSteps: item.targetSteps,
        enableDiagnostics,
        pauseOnFirstFailure,
        baselineBuild: options.baselineBuild,
        candidateBuild: options.candidateBuild,
        baselineDt: options.baselineDt,
        candidateDt: options.candidateDt,
        baselineOverrides: options.baselineOverrides,
        candidateOverrides: options.candidateOverrides,
        thresholds: options.thresholds,
      });

      if (initRes.summary.baselineRuntime.available) {
        baselineBuildHash = initRes.summary.baselineRuntime.buildHash;
      }
      if (initRes.summary.candidateRuntime.available) {
        candidateBuildHash = initRes.summary.candidateRuntime.buildHash;
      }

      if (
        initRes.summary.classification !== "runtime-unavailable" &&
        initRes.summary.targetSteps > 0
      ) {
        await orchestrator.step(initRes.summary.targetSteps, {
          stopOnFailure: pauseOnFirstFailure,
        });
      }

      const summary = orchestrator.getSummary();
      const history = orchestrator.getHistory();
      const lastRecord = history[history.length - 1];
      const durationMs = Math.max(0, nowMs() - caseStart);

      let status: SweepCaseStatus;
      let passed: boolean;
      switch (summary.classification) {
        case "identical":
        case "within-numerical-noise":
          status = "passed";
          passed = true;
          break;
        case "chaotic-divergence":
          status = "chaotic-divergence";
          passed = !failOnChaotic;
          break;
        case "improvement-baseline-failed":
          status = "improvement";
          passed = true;
          break;
        case "regression-candidate-failed":
          status = "regression";
          passed = false;
          break;
        case "both-failed":
          status = "failed";
          passed = false;
          break;
        case "runtime-unavailable":
          status = "unavailable";
          passed = false;
          break;
      }

      const failedInvariantsSrc =
        summary.classification === "improvement-baseline-failed"
          ? lastRecord?.baseline.firstFailure?.failedChecks ??
            lastRecord?.baseline.failedInvariants ??
            []
          : lastRecord?.candidate.firstFailure?.failedChecks ??
            lastRecord?.candidate.failedInvariants ??
            lastRecord?.baseline.firstFailure?.failedChecks ??
            [];

      const needsRepro =
        status === "failed" ||
        status === "regression" ||
        status === "chaotic-divergence" ||
        status === "improvement";

      let reproReport: ReproReportV1 | undefined;
      let links: ReturnType<typeof buildReproLinks> | undefined;
      if (needsRepro && summary.candidateRuntime.available) {
        const exportSide: ComparisonSide =
          summary.classification === "improvement-baseline-failed"
            ? "baseline"
            : "candidate";
        reproReport = await orchestrator.exportSideReproReport(exportSide, {
          selectedBodyId:
            lastRecord?.candidate.firstFailure?.affectedBodyIds[0] ??
            lastRecord?.baseline.firstFailure?.affectedBodyIds[0] ??
            null,
        });
        links = buildReproLinks({
          baseUrl,
          scenarioId: item.scenario.id,
          presetId: item.presetId,
          seed: item.seed,
          compareMode,
          report: reproReport,
          options,
        });
      }

      const caseRes: SweepCaseResult = {
        caseId: item.caseId,
        scenarioId: item.scenario.id,
        scenarioTitle: item.scenario.title,
        category: item.scenario.category,
        tags: [...item.scenario.tags],
        presetId: item.presetId,
        seed: item.seed,
        targetSteps: summary.targetSteps,
        completedSteps: summary.completedSteps,
        compareMode,
        status,
        passed,
        classification: summary.classification,
        firstDivergenceStep: summary.firstDivergenceStep,
        firstFailureStep: summary.firstFailedInvariantStep,
        failedInvariants: failedInvariantsSrc.map((inv) => ({
          id: inv.id,
          label: inv.label,
          step: inv.step,
          observed: inv.observed,
          expected: inv.expected,
          ...(inv.unit ? { unit: inv.unit } : {}),
          ...(inv.bodyId !== undefined ? { bodyId: inv.bodyId } : {}),
        })),
        maxPositionDiffM: summary.peakMaxPositionDiffM,
        rmsPositionDiffM: summary.peakRmsPositionDiffM,
        maxOrientationDiffDeg: summary.peakMaxOrientationDiffDeg,
        maxMeasurementDiff: summary.peakMaxMeasurementDiff,
        durationMs,
        ...(summary.unavailableReason
          ? { errorMessage: summary.unavailableReason }
          : {}),
        ...(links
          ? {
              examplesReproLink: links.examplesReproLink,
              compareReproLink: links.compareReproLink,
              reproTooLarge: links.reproTooLarge,
              compareQuery: links.compareQuery,
            }
          : {}),
        ...(reproReport ? { reproReport } : {}),
      };

      cases.push(caseRes);
      options.onCaseProgress?.({
        index: idx + 1,
        total: matrix.length,
        caseId: item.caseId,
        status,
      });
    } catch (err) {
      const durationMs = Math.max(0, nowMs() - caseStart);
      cases.push({
        caseId: item.caseId,
        scenarioId: item.scenario.id,
        scenarioTitle: item.scenario.title,
        category: item.scenario.category,
        tags: [...item.scenario.tags],
        presetId: item.presetId,
        seed: item.seed,
        targetSteps: item.targetSteps,
        completedSteps: 0,
        compareMode,
        status: "error",
        passed: false,
        firstDivergenceStep: null,
        firstFailureStep: null,
        failedInvariants: [],
        maxPositionDiffM: 0,
        rmsPositionDiffM: 0,
        maxOrientationDiffDeg: 0,
        maxMeasurementDiff: 0,
        durationMs,
        errorMessage: (err as Error).message,
      });
      options.onCaseProgress?.({
        index: idx + 1,
        total: matrix.length,
        caseId: item.caseId,
        status: "error",
      });
    } finally {
      await orchestrator.dispose();
    }
  }

  const summary: SweepSummary = {
    totalCases: cases.length,
    passedCases: cases.filter((c) => c.status === "passed").length,
    failedCases: cases.filter((c) => c.status === "failed").length,
    regressionCases: cases.filter((c) => c.status === "regression").length,
    improvementCases: cases.filter((c) => c.status === "improvement").length,
    chaoticDivergenceCases: cases.filter(
      (c) => c.status === "chaotic-divergence",
    ).length,
    unavailableCases: cases.filter((c) => c.status === "unavailable").length,
    errorCases: cases.filter((c) => c.status === "error").length,
    durationMs: Math.max(0, nowMs() - startedAt),
  };

  return {
    schemaVersion: SWEEP_SCHEMA_VERSION,
    kind: "gearbox3d-sweep-report",
    createdAt: new Date().toISOString(),
    query: {
      tags: options.tags ? [...options.tags] : [],
      category: options.category ?? null,
      scenarioIds: options.scenarioIds ? [...options.scenarioIds] : [],
      presets:
        typeof options.presets === "string"
          ? options.presets
          : options.presets
            ? [...options.presets]
            : "reference",
      seeds: options.seeds ? [...options.seeds] : null,
      stepsOverride: options.stepsOverride ?? null,
      compareMode,
      pauseOnFirstFailure,
      enableDiagnostics,
      failOnChaotic,
      siteBaseUrl: baseUrl,
    },
    build: {
      ...BUILD_METADATA,
      baselineBuildHash,
      candidateBuildHash,
    },
    environment: detectEnvironmentInfo(),
    summary,
    cases,
  };
}

export function serializeSweepReportJson(report: SweepReportV1): string {
  return JSON.stringify(report, null, 2) + "\n";
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const SWEEP_CSV_HEADERS = [
  "case_id",
  "scenario_id",
  "preset_id",
  "seed",
  "compare_mode",
  "status",
  "passed",
  "classification",
  "completed_steps",
  "first_divergence_step",
  "first_failure_step",
  "max_pos_diff_m",
  "rms_pos_diff_m",
  "max_orient_diff_deg",
  "max_metric_diff",
  "failed_invariants",
  "duration_ms",
  "examples_repro_link",
  "compare_repro_link",
] as const;

export function sweepReportToCsv(report: SweepReportV1): string {
  const lines: string[] = [SWEEP_CSV_HEADERS.join(",")];
  for (const c of report.cases) {
    lines.push(
      [
        c.caseId,
        c.scenarioId,
        c.presetId,
        c.seed,
        c.compareMode,
        c.status,
        c.passed,
        c.classification ?? "",
        c.completedSteps,
        c.firstDivergenceStep ?? "",
        c.firstFailureStep ?? "",
        c.maxPositionDiffM,
        c.rmsPositionDiffM,
        c.maxOrientationDiffDeg,
        c.maxMeasurementDiff,
        c.failedInvariants.map((f) => `${f.id}@${f.step}`).join(";"),
        c.durationMs.toFixed(2),
        c.examplesReproLink ?? "",
        c.compareReproLink ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

export function sweepReportToMarkdown(report: SweepReportV1): string {
  const s = report.summary;
  const lines: string[] = [
    `# Gearbox3D Automated Sweep Report`,
    ``,
    `- **Created:** ${report.createdAt}`,
    `- **Compare Mode:** \`${report.query.compareMode}\``,
    `- **Baseline Hash:** \`${report.build.baselineBuildHash.slice(0, 12)}\` | **Candidate Hash:** \`${report.build.candidateBuildHash.slice(0, 12)}\``,
    `- **Summary:** ${s.totalCases} total · ${s.passedCases} passed · ${s.failedCases} failed · ${s.regressionCases} regressions · ${s.improvementCases} improvements · ${s.chaoticDivergenceCases} chaotic · ${s.unavailableCases} unavailable · ${s.errorCases} errors (${(s.durationMs / 1000).toFixed(2)} s)`,
    ``,
    `> ${report.environment.performanceMethodologyNote}`,
    ``,
  ];

  const notable = report.cases.filter((c) => c.status !== "passed");
  if (notable.length === 0) {
    lines.push(`All ${s.totalCases} swept cases passed without invariant failures or regressions.`);
    lines.push(``);
    return lines.join("\n");
  }

  lines.push(`## Failures, Regressions & Divergences (${notable.length})`);
  lines.push(``);
  lines.push(
    `| Case | Status | Classification | First Fail | Max Pos Diff (m) | Failed Checks | Links |`,
  );
  lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
  for (const c of notable) {
    const failedStr =
      c.failedInvariants.length > 0
        ? c.failedInvariants.map((f) => `\`${f.id}\`@${f.step}`).join(", ")
        : c.errorMessage
          ? c.errorMessage.replace(/\|/g, "\\|")
          : "—";
    const linkParts: string[] = [];
    if (c.compareReproLink) {
      linkParts.push(`[Compare](${c.compareReproLink})`);
    }
    if (c.examplesReproLink) {
      linkParts.push(`[Examples](${c.examplesReproLink})`);
    }
    lines.push(
      `| \`${c.caseId}\` | **${c.status}** | \`${c.classification ?? "single"}\` | ${c.firstFailureStep ?? "—"} | ${c.maxPositionDiffM.toExponential(2)} | ${failedStr} | ${linkParts.join(" · ") || "—"} |`,
    );
  }
  lines.push(``);
  return lines.join("\n");
}

export function parseSweepReport(
  input: unknown,
): { ok: true; report: SweepReportV1 } | { ok: false; error: string } {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      return { ok: false, error: `Invalid JSON: ${(err as Error).message}` };
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "Sweep report must be a JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== "gearbox3d-sweep-report") {
    return {
      ok: false,
      error: `Invalid sweep report kind "${String(obj.kind)}". Expected "gearbox3d-sweep-report".`,
    };
  }
  if (obj.schemaVersion !== SWEEP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported sweep schemaVersion ${String(obj.schemaVersion)}.`,
    };
  }
  if (!Array.isArray(obj.cases)) {
    return { ok: false, error: "Missing cases array in sweep report." };
  }
  return { ok: true, report: obj as unknown as SweepReportV1 };
}
