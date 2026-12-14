import {
  UnsupportedCapabilityError,
  type AdapterWorldConfig,
  type DisclosedEngineSettings,
  type EngineId,
  type PhysicsEngineAdapter,
} from "../../adapters/types.js";
import type {
  BenchmarkAggregateStats,
  BenchmarkProfile,
  BenchmarkProgressEvent,
  BenchmarkResultRecord,
  BenchmarkRunStatus,
  BenchmarkTrialRecord,
  BenchmarkWorkloadDefinition,
  LadderAttemptRecord,
  TimingGranularity,
} from "../types.js";
import { aggregateTrials } from "./environment-and-stats.js";
import {
  executeSingleTrial,
  resolveWorldConfig,
  type SingleExecutionOutput,
} from "./trial-executor.js";

export interface LoadedAdapterEntry {
  adapter: PhysicsEngineAdapter;
  actualMode: "st" | "mt";
  startupMs: number;
  mtUnsupportedReason?: string;
}

export interface WorkloadRunnerContext {
  workload: BenchmarkWorkloadDefinition;
  profile: BenchmarkProfile;
  selectedEngines: EngineId[];
  trials: number;
  seed: number;
  runOrder: EngineId[][];
  timerResolutionUs: number;
  warmupStepsOverride?: number;
  steadyStepsOverride?: number;
  signal?: AbortSignal;
  onProgress?: (event: BenchmarkProgressEvent) => void;
  loadedAdapters: Map<EngineId, LoadedAdapterEntry>;
  terminalResultByEngine: Map<EngineId, BenchmarkResultRecord>;
  totalCells: number;
  progress: { completedCells: number };
}

export function yieldMacrotask(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error("Benchmark suite aborted.");
    err.name = "AbortError";
    throw err;
  }
}

export interface CreateResultRecordParams {
  workload: BenchmarkWorkloadDefinition;
  engineId: EngineId;
  adapter: PhysicsEngineAdapter;
  actualMode: "st" | "mt";
  status: BenchmarkRunStatus;
  rankingExclusionReason: string | null;
  disclosedSettings: DisclosedEngineSettings | null;
  startupMs: number;
  warmupMs: number;
  aggregate: BenchmarkAggregateStats | null;
  trials: BenchmarkTrialRecord[];
  ladderAttempts?: LadderAttemptRecord[];
  selectedCandidateId?: string;
  errorMessage?: string;
}

export function createResultRecord(
  params: CreateResultRecordParams,
): BenchmarkResultRecord {
  const {
    workload,
    engineId,
    adapter,
    actualMode,
    status,
    rankingExclusionReason,
    disclosedSettings,
    startupMs,
    warmupMs,
    aggregate,
    trials,
    ladderAttempts,
    selectedCandidateId,
    errorMessage,
  } = params;
  return {
    workloadId: workload.id,
    workloadRevision: workload.revision,
    category: workload.category,
    engineId,
    engineName: adapter.name,
    engineVersion: adapter.version,
    actualMode,
    status,
    rank: null,
    rankingExclusionReason,
    disclosedSettings,
    startupMs,
    warmupMs,
    aggregate,
    trials,
    ...(ladderAttempts !== undefined ? { ladderAttempts } : {}),
    ...(selectedCandidateId !== undefined ? { selectedCandidateId } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  };
}

function createErrorResultRecord(params: {
  err: unknown;
  workload: BenchmarkWorkloadDefinition;
  engineId: EngineId;
  adapter: PhysicsEngineAdapter;
  actualMode: "st" | "mt";
  disclosedSettings: DisclosedEngineSettings | null;
  startupMs: number;
  warmupMs: number;
  ladderAttempts?: LadderAttemptRecord[];
}): BenchmarkResultRecord {
  const {
    err,
    workload,
    engineId,
    adapter,
    actualMode,
    disclosedSettings,
    startupMs,
    warmupMs,
    ladderAttempts,
  } = params;

  if (err instanceof UnsupportedCapabilityError) {
    return createResultRecord({
      workload,
      engineId,
      adapter,
      actualMode,
      status: "unsupported",
      rankingExclusionReason: err.message,
      disclosedSettings,
      startupMs,
      warmupMs,
      aggregate: null,
      trials: [],
      ladderAttempts,
    });
  }
  if ((err as Error)?.name === "AbortError") {
    throw err;
  }
  const message = (err as Error).message;
  return createResultRecord({
    workload,
    engineId,
    adapter,
    actualMode,
    status: "runtime-error",
    rankingExclusionReason: `Runtime error: ${message}`,
    disclosedSettings,
    startupMs,
    warmupMs,
    aggregate: null,
    trials: [],
    ladderAttempts,
    errorMessage: message,
  });
}

export async function runMatchedAccuracyWorkload(
  ctx: WorkloadRunnerContext,
): Promise<void> {
  const {
    workload,
    selectedEngines,
    trials,
    seed,
    runOrder,
    timerResolutionUs,
    warmupStepsOverride,
    steadyStepsOverride,
    signal,
    onProgress,
    loadedAdapters,
    terminalResultByEngine,
    totalCells,
    progress,
  } = ctx;

  // Sweep accuracy ladder per engine (in rotated engine order for trial 0)
  const ladderOrder = runOrder[0] ?? selectedEngines;
  for (let pos = 0; pos < ladderOrder.length; pos++) {
    const engineId = ladderOrder[pos];
    if (terminalResultByEngine.has(engineId)) continue;
    throwIfAborted(signal);

    const entry = loadedAdapters.get(engineId)!;
    const { adapter, actualMode, startupMs } = entry;
    const candidates = workload.accuracyLadder[engineId] ?? [];
    const ladderAttempts: LadderAttemptRecord[] = [];
    let bestWinner: {
      candidateId: string;
      config: AdapterWorldConfig;
      firstTrial: BenchmarkTrialRecord;
      disclosed: DisclosedEngineSettings;
      warmupMs: number;
    } | null = null;
    let lastDisclosed: DisclosedEngineSettings | null = null;
    let lastWarmupMs = 0;
    let lastTrial: BenchmarkTrialRecord | null = null;
    let validationFailedOut: SingleExecutionOutput | null = null;

    try {
      for (let ci = 0; ci < candidates.length; ci++) {
        throwIfAborted(signal);
        const cand = candidates[ci];
        onProgress?.({
          completedCells: progress.completedCells,
          totalCells,
          workloadId: workload.id,
          workloadTitle: workload.title,
          engineId,
          trialIndex: 0,
          totalTrials: trials,
          phase: "ladder",
          runOrderForTrial: ladderOrder,
        });
        await yieldMacrotask();

        const worldConfig = resolveWorldConfig(
          workload,
          "matched-accuracy",
          cand.config,
        );
        const execOut = executeSingleTrial({
          adapter,
          engineId,
          workload,
          profile: "matched-accuracy",
          worldConfig,
          seed,
          trialIndex: 0,
          runOrderPosition: pos,
          timerResolutionUs,
          warmupStepsOverride,
          steadyStepsOverride,
        });

        lastDisclosed = execOut.disclosedSettings;
        lastWarmupMs = execOut.warmupMs;

        if (execOut.validationFailed) {
          validationFailedOut = execOut;
          ladderAttempts.push({
            candidateId: cand.id,
            label: cand.label,
            passed: false,
            medianMs: null,
            failedInvariants: execOut.validationInvariants
              .filter((i) => !i.passed)
              .map((i) => i.id),
            disclosedSettings: execOut.disclosedSettings,
          });
          continue;
        }

        const tr = execOut.trial!;
        lastTrial = tr;
        ladderAttempts.push({
          candidateId: cand.id,
          label: cand.label,
          passed: tr.passed,
          medianMs: tr.medianMs,
          failedInvariants: tr.invariants
            .filter((i) => !i.passed)
            .map((i) => i.id),
          disclosedSettings: execOut.disclosedSettings,
        });

        if (
          tr.passed &&
          (!bestWinner || tr.medianMs < bestWinner.firstTrial.medianMs)
        ) {
          bestWinner = {
            candidateId: cand.id,
            config: worldConfig,
            firstTrial: tr,
            disclosed: execOut.disclosedSettings,
            warmupMs: execOut.warmupMs,
          };
        }
      }

      if (bestWinner) {
        const engineTrials: BenchmarkTrialRecord[] = [bestWinner.firstTrial];
        for (let t = 1; t < trials; t++) {
          throwIfAborted(signal);
          const tPos = runOrder[t].indexOf(engineId);
          onProgress?.({
            completedCells: progress.completedCells,
            totalCells,
            workloadId: workload.id,
            workloadTitle: workload.title,
            engineId,
            trialIndex: t,
            totalTrials: trials,
            phase: "timing",
            runOrderForTrial: runOrder[t],
          });
          await yieldMacrotask();
          const extra = executeSingleTrial({
            adapter,
            engineId,
            workload,
            profile: "matched-accuracy",
            worldConfig: bestWinner.config,
            seed,
            trialIndex: t,
            runOrderPosition: tPos >= 0 ? tPos : 0,
            timerResolutionUs,
            warmupStepsOverride,
            steadyStepsOverride,
            skipWarmup: true,
            precomputedBatch: {
              granularity: bestWinner.firstTrial.timingGranularity,
              batchSize: bestWinner.firstTrial.batchSize,
            },
          });
          if (extra.trial) engineTrials.push(extra.trial);
        }
        const agg = aggregateTrials(workload.id, engineTrials);
        const allPassed = engineTrials.every((tr) => tr.passed);
        terminalResultByEngine.set(
          engineId,
          createResultRecord({
            workload,
            engineId,
            adapter,
            actualMode,
            status: allPassed ? "passed" : "failed-tolerance",
            rankingExclusionReason: allPassed
              ? null
              : `Failed tolerance on repeat trial (${agg.invariants
                  .filter((i) => !i.passed)
                  .map((i) => i.id)
                  .join(", ")})`,
            disclosedSettings: bestWinner.disclosed,
            startupMs,
            warmupMs: bestWinner.warmupMs,
            aggregate: agg,
            trials: engineTrials,
            ladderAttempts,
            selectedCandidateId: bestWinner.candidateId,
          }),
        );
      } else if (!lastTrial && validationFailedOut) {
        terminalResultByEngine.set(
          engineId,
          createResultRecord({
            workload,
            engineId,
            adapter,
            actualMode,
            status: "failed-validation",
            rankingExclusionReason: `Initial state validation failed (${validationFailedOut.validationInvariants
              .filter((i) => !i.passed)
              .map((i) => i.label)
              .join(", ")})`,
            disclosedSettings: lastDisclosed,
            startupMs,
            warmupMs: lastWarmupMs,
            aggregate: null,
            trials: [],
            ladderAttempts,
          }),
        );
      } else {
        const failTrials = lastTrial ? [lastTrial] : [];
        const agg =
          failTrials.length > 0
            ? aggregateTrials(workload.id, failTrials)
            : null;
        const failedNames = (agg?.invariants ?? [])
          .filter((i) => !i.passed)
          .map((i) => i.label)
          .join(", ");
        terminalResultByEngine.set(
          engineId,
          createResultRecord({
            workload,
            engineId,
            adapter,
            actualMode,
            status: "failed-tolerance",
            rankingExclusionReason: `No accuracy ladder rung met tolerance (${failedNames || "tolerance missed"})`,
            disclosedSettings: lastDisclosed,
            startupMs,
            warmupMs: lastWarmupMs,
            aggregate: agg,
            trials: failTrials,
            ladderAttempts,
          }),
        );
      }
    } catch (err) {
      terminalResultByEngine.set(
        engineId,
        createErrorResultRecord({
          err,
          workload,
          engineId,
          adapter,
          actualMode,
          disclosedSettings: lastDisclosed,
          startupMs,
          warmupMs: lastWarmupMs,
          ladderAttempts,
        }),
      );
    }
    progress.completedCells++;
  }
}

export async function runStandardProfileWorkload(
  ctx: WorkloadRunnerContext,
): Promise<void> {
  const {
    workload,
    profile,
    selectedEngines,
    trials,
    seed,
    runOrder,
    timerResolutionUs,
    warmupStepsOverride,
    steadyStepsOverride,
    signal,
    onProgress,
    loadedAdapters,
    terminalResultByEngine,
    totalCells,
    progress,
  } = ctx;

  // Track per-engine results for this workload so rotated trials accumulate cleanly
  const trialsByEngine = new Map<EngineId, BenchmarkTrialRecord[]>();
  const disclosedByEngine = new Map<EngineId, DisclosedEngineSettings>();
  const warmupByEngine = new Map<EngineId, number>();
  const batchDecisionByEngine = new Map<
    EngineId,
    { granularity: TimingGranularity; batchSize: number }
  >();

  for (const engineId of selectedEngines) {
    if (!terminalResultByEngine.has(engineId)) {
      trialsByEngine.set(engineId, []);
    }
  }

  // Standard Defaults or Matched Workload: execute rotated engine order across trials!
  const worldConfig = resolveWorldConfig(workload, profile);
  for (let t = 0; t < trials; t++) {
    const order = runOrder[t];
    for (let pos = 0; pos < order.length; pos++) {
      const engineId = order[pos];
      if (terminalResultByEngine.has(engineId)) continue;
      throwIfAborted(signal);

      const entry = loadedAdapters.get(engineId)!;
      const { adapter, actualMode, startupMs } = entry;

      onProgress?.({
        completedCells: progress.completedCells,
        totalCells,
        workloadId: workload.id,
        workloadTitle: workload.title,
        engineId,
        trialIndex: t,
        totalTrials: trials,
        phase: t === 0 ? "warmup" : "timing",
        runOrderForTrial: order,
      });
      await yieldMacrotask();

      try {
        const execOut = executeSingleTrial({
          adapter,
          engineId,
          workload,
          profile,
          worldConfig,
          seed,
          trialIndex: t,
          runOrderPosition: pos,
          timerResolutionUs,
          warmupStepsOverride,
          steadyStepsOverride,
          skipWarmup: t > 0,
          precomputedBatch: batchDecisionByEngine.get(engineId),
        });

        disclosedByEngine.set(engineId, execOut.disclosedSettings);
        if (t === 0) warmupByEngine.set(engineId, execOut.warmupMs);

        if (execOut.validationFailed) {
          const failedLabels = execOut.validationInvariants
            .filter((i) => !i.passed)
            .map((i) => `${i.label} (${i.expected})`)
            .join("; ");
          terminalResultByEngine.set(
            engineId,
            createResultRecord({
              workload,
              engineId,
              adapter,
              actualMode,
              status: "failed-validation",
              rankingExclusionReason: `Pre-timing validation failed: ${failedLabels}`,
              disclosedSettings: execOut.disclosedSettings,
              startupMs,
              warmupMs: warmupByEngine.get(engineId) ?? execOut.warmupMs,
              aggregate: null,
              trials: [],
            }),
          );
          progress.completedCells++;
          continue;
        }

        const tr = execOut.trial!;
        if (!batchDecisionByEngine.has(engineId)) {
          batchDecisionByEngine.set(engineId, {
            granularity: tr.timingGranularity,
            batchSize: tr.batchSize,
          });
        }
        trialsByEngine.get(engineId)!.push(tr);
      } catch (err) {
        terminalResultByEngine.set(
          engineId,
          createErrorResultRecord({
            err,
            workload,
            engineId,
            adapter,
            actualMode,
            disclosedSettings: disclosedByEngine.get(engineId) ?? null,
            startupMs,
            warmupMs: warmupByEngine.get(engineId) ?? 0,
          }),
        );
        progress.completedCells++;
      }
    }
  }

  // Finalize non-terminal engine records for this workload
  for (const engineId of selectedEngines) {
    if (terminalResultByEngine.has(engineId)) continue;
    const entry = loadedAdapters.get(engineId)!;
    const { adapter, actualMode, startupMs } = entry;
    const engineTrials = trialsByEngine.get(engineId) ?? [];
    const agg = aggregateTrials(workload.id, engineTrials);
    const allPassed = engineTrials.every((tr) => tr.passed);
    const failedLabels = agg.invariants
      .filter((i) => !i.passed)
      .map(
        (i) =>
          `${i.label} (obs=${Number(i.observed).toFixed(4)}, exp=${i.expected})`,
      )
      .join("; ");

    terminalResultByEngine.set(
      engineId,
      createResultRecord({
        workload,
        engineId,
        adapter,
        actualMode,
        status: allPassed ? "passed" : "failed-tolerance",
        rankingExclusionReason: allPassed
          ? null
          : `Failed physical tolerance: ${failedLabels}`,
        disclosedSettings: disclosedByEngine.get(engineId) ?? null,
        startupMs,
        warmupMs: warmupByEngine.get(engineId) ?? 0,
        aggregate: agg,
        trials: engineTrials,
      }),
    );
    progress.completedCells++;
  }
}
