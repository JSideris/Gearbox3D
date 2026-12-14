import type { BenchmarkWorkloadDefinition } from "../types.js";
import {
  boxPyramid,
  denseSpherePile,
} from "./performance/dense-contacts.js";
import {
  independentCollisionPairs,
  separatedFreeFall,
} from "./performance/free-fall-and-islands.js";
import { batchedSpatialQueries } from "./performance/spatial-queries.js";
import { springLattice } from "./performance/spring-lattice.js";

export {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./performance/ladder-and-checks.js";

export const PERFORMANCE_WORKLOADS: BenchmarkWorkloadDefinition[] = [
  separatedFreeFall,
  independentCollisionPairs,
  denseSpherePile,
  boxPyramid,
  springLattice,
  batchedSpatialQueries,
];
