import type { BenchmarkCategory, BenchmarkWorkloadDefinition } from "../types.js";
import { EXTENDED_BENCHMARK_WORKLOADS } from "./extended.js";
import { FIDELITY_WORKLOADS } from "./fidelity.js";
import { PERFORMANCE_WORKLOADS } from "./performance.js";

export { EXTENDED_BENCHMARK_WORKLOADS };

/** Core 12 benchmark workloads (preserved for Phase 4 contract & CLI default). */
export const BENCHMARK_WORKLOADS: readonly BenchmarkWorkloadDefinition[] = [
  ...PERFORMANCE_WORKLOADS,
  ...FIDELITY_WORKLOADS,
];

/** All 24 benchmark workloads (12 core + 12 extended). */
export const ALL_BENCHMARK_WORKLOADS: readonly BenchmarkWorkloadDefinition[] = [
  ...BENCHMARK_WORKLOADS,
  ...EXTENDED_BENCHMARK_WORKLOADS,
];

const WORKLOAD_BY_ID = new Map<string, BenchmarkWorkloadDefinition>(
  ALL_BENCHMARK_WORKLOADS.map((w) => [w.id, w]),
);

export function getBenchmarkWorkload(
  id: string,
): BenchmarkWorkloadDefinition | undefined {
  return WORKLOAD_BY_ID.get(id);
}

export function listBenchmarkWorkloads(
  category?: BenchmarkCategory,
  includeExtended = false,
): BenchmarkWorkloadDefinition[] {
  const source = includeExtended ? ALL_BENCHMARK_WORKLOADS : BENCHMARK_WORKLOADS;
  if (!category) return [...source];
  return source.filter((w) => w.category === category);
}
