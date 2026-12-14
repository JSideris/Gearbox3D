import type { BenchmarkCategory, BenchmarkWorkloadDefinition } from "../types.js";
import { FIDELITY_WORKLOADS } from "./fidelity.js";
import { PERFORMANCE_WORKLOADS } from "./performance.js";

export const BENCHMARK_WORKLOADS: readonly BenchmarkWorkloadDefinition[] = [
  ...PERFORMANCE_WORKLOADS,
  ...FIDELITY_WORKLOADS,
];

const WORKLOAD_BY_ID = new Map<string, BenchmarkWorkloadDefinition>(
  BENCHMARK_WORKLOADS.map((w) => [w.id, w]),
);

export function getBenchmarkWorkload(
  id: string,
): BenchmarkWorkloadDefinition | undefined {
  return WORKLOAD_BY_ID.get(id);
}

export function listBenchmarkWorkloads(
  category?: BenchmarkCategory,
): BenchmarkWorkloadDefinition[] {
  if (!category) return [...BENCHMARK_WORKLOADS];
  return BENCHMARK_WORKLOADS.filter((w) => w.category === category);
}
