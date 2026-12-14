import { BUILD_METADATA } from "virtual:build-metadata";
import {
  ADAPTER_DESCRIPTORS,
  ENGINE_IDS,
  getAdapterStartupMs,
  loadAdapter,
} from "../adapters/registry.js";
import type { EngineId } from "../adapters/types.js";
import type {
  BenchmarkProfile,
  BenchmarkResultRecord,
  BenchmarkSuiteOptions,
  BenchmarkSuiteReportV1,
  BenchmarkWorkloadDefinition,
} from "./types.js";
import {
  assignRankings,
  detectBenchmarkEnvironment,
  probeTimerResolutionUs,
  rotateLeft,
} from "./protocol-runner/environment-and-stats.js";
import {
  createResultRecord,
  runMatchedAccuracyWorkload,
  runStandardProfileWorkload,
  throwIfAborted,
  yieldMacrotask,
  type LoadedAdapterEntry,
  type WorkloadRunnerContext,
} from "./protocol-runner/profile-runners.js";
import { BENCHMARK_WORKLOADS, getBenchmarkWorkload } from "./workloads/index.js";

export { detectBenchmarkEnvironment, probeTimerResolutionUs };

export async function runBenchmarkSuite(
  options: BenchmarkSuiteOptions = {},
): Promise<BenchmarkSuiteReportV1> {
  const profile: BenchmarkProfile = options.profile ?? "matched-workload";
  const requestedMode = options.requestedMode ?? "st";
  const trials = Math.max(1, Math.trunc(options.trials ?? 3));
  const seed = Math.max(0, Math.trunc(options.seed ?? 1));
  const selectedEngines: EngineId[] =
    options.engines && options.engines.length > 0
      ? [...options.engines]
      : [...ENGINE_IDS];

  const availableWorkloads = options.customWorkloads ?? BENCHMARK_WORKLOADS;
  const workloads: BenchmarkWorkloadDefinition[] =
    options.workloadIds && options.workloadIds.length > 0
      ? options.workloadIds.map((id) => {
          const w =
            availableWorkloads.find((item) => item.id === id) ??
            getBenchmarkWorkload(id);
          if (!w) throw new Error(`Unknown benchmark workload: "${id}"`);
          return w;
        })
      : [...availableWorkloads];

  const environment = detectBenchmarkEnvironment(
    options.timerResolutionOverrideUs,
  );
  const runOrder: EngineId[][] = [];
  for (let t = 0; t < trials; t++) {
    runOrder.push(rotateLeft(selectedEngines, t));
  }

  // Lazy-load and initialize selected adapters once, recording startupMs separately
  const loadedAdapters = new Map<EngineId, LoadedAdapterEntry>();

  const adapterLoader = options.customLoadAdapter ?? loadAdapter;
  const totalCells = workloads.length * selectedEngines.length;
  const progress = { completedCells: 0 };

  for (const engineId of selectedEngines) {
    throwIfAborted(options.signal);
    options.onProgress?.({
      completedCells: progress.completedCells,
      totalCells,
      workloadId: workloads[0]?.id ?? "",
      workloadTitle: workloads[0]?.title ?? "",
      engineId,
      trialIndex: 0,
      totalTrials: trials,
      phase: "loading",
      runOrderForTrial: runOrder[0] ?? selectedEngines,
    });
    await yieldMacrotask();

    const adapter = await adapterLoader(engineId);
    const loadMs = getAdapterStartupMs(engineId);
    const initRes = await adapter.init({ mode: requestedMode });
    const startupMs = loadMs + (initRes.startupMs ?? 0);

    let mtUnsupportedReason: string | undefined;
    if (requestedMode === "mt") {
      if (!adapter.supportsMultithreading || initRes.actualMode !== "mt") {
        mtUnsupportedReason =
          initRes.fallbackReason ??
          `Engine "${adapter.name}" or current runtime does not support multithreaded (MT) execution.`;
      }
    }

    loadedAdapters.set(engineId, {
      adapter,
      actualMode: initRes.actualMode,
      startupMs,
      mtUnsupportedReason,
    });
  }

  const results: BenchmarkResultRecord[] = [];

  for (const workload of workloads) {
    throwIfAborted(options.signal);

    const terminalResultByEngine = new Map<EngineId, BenchmarkResultRecord>();

    // Check capability & MT eligibility up front
    for (const engineId of selectedEngines) {
      const entry = loadedAdapters.get(engineId)!;
      const { adapter, actualMode, startupMs, mtUnsupportedReason } = entry;

      if (mtUnsupportedReason) {
        terminalResultByEngine.set(
          engineId,
          createResultRecord({
            workload,
            engineId,
            adapter,
            actualMode: "mt",
            status: "unsupported",
            rankingExclusionReason: mtUnsupportedReason,
            disclosedSettings: null,
            startupMs,
            warmupMs: 0,
            aggregate: null,
            trials: [],
          }),
        );
        progress.completedCells++;
        continue;
      }

      const capCheck = adapter.supports(workload.requiredCapabilities);
      if (!capCheck.ok) {
        const reason = capCheck.unsupported
          .map((u) => `${u.capability}: ${u.reason}`)
          .join("; ");
        terminalResultByEngine.set(
          engineId,
          createResultRecord({
            workload,
            engineId,
            adapter,
            actualMode,
            status: "unsupported",
            rankingExclusionReason: `Unsupported capability (${reason})`,
            disclosedSettings: null,
            startupMs,
            warmupMs: 0,
            aggregate: null,
            trials: [],
          }),
        );
        progress.completedCells++;
        continue;
      }
    }

    const ctx: WorkloadRunnerContext = {
      workload,
      profile,
      selectedEngines,
      trials,
      seed,
      runOrder,
      timerResolutionUs: environment.timerResolutionUs,
      warmupStepsOverride: options.warmupStepsOverride,
      steadyStepsOverride: options.steadyStepsOverride,
      signal: options.signal,
      onProgress: options.onProgress,
      loadedAdapters,
      terminalResultByEngine,
      totalCells,
      progress,
    };

    if (profile === "matched-accuracy") {
      await runMatchedAccuracyWorkload(ctx);
    } else {
      await runStandardProfileWorkload(ctx);
    }

    for (const engineId of selectedEngines) {
      const rec = terminalResultByEngine.get(engineId);
      if (rec) results.push(rec);
    }
  }

  assignRankings(results);

  options.onProgress?.({
    completedCells: totalCells,
    totalCells,
    workloadId: workloads[workloads.length - 1]?.id ?? "",
    workloadTitle: workloads[workloads.length - 1]?.title ?? "",
    engineId: selectedEngines[selectedEngines.length - 1] ?? "gearbox3d",
    trialIndex: trials - 1,
    totalTrials: trials,
    phase: "done",
    runOrderForTrial: runOrder[trials - 1] ?? selectedEngines,
  });

  const adaptersSummary = {} as BenchmarkSuiteReportV1["adapters"];
  for (const id of ENGINE_IDS) {
    const desc = ADAPTER_DESCRIPTORS[id];
    adaptersSummary[id] = {
      name: desc.name,
      version: desc.version,
      license: desc.license,
      packageName: desc.packageName,
      supportsMultithreading: desc.supportsMultithreading,
      capabilities: desc.capabilities,
      translation: desc.translation,
    };
  }

  return {
    schemaVersion: 1,
    kind: "gearbox3d-benchmark-report",
    createdAt: new Date().toISOString(),
    profile,
    requestedMode,
    seed,
    trials,
    runOrder,
    environment,
    build: BUILD_METADATA,
    adapters: adaptersSummary,
    workloads: workloads.map((w) => ({
      id: w.id,
      revision: w.revision,
      title: w.title,
      category: w.category,
      summary: w.summary,
      measureLabel: w.measureLabel,
      tolerances: w.tolerances,
      timingBoundaryDescription: w.timingBoundaryDescription,
    })),
    results,
  };
}
