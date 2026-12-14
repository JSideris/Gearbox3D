import type { BenchmarkWorkloadDefinition } from "../types.js";
import {
  aeroDragTerminalVelocity,
  floatingEquilibriumBuoyancy,
} from "./extended/fluids-and-aero.js";
import {
  bodyChurnSwapPop,
  independentVsLargeIsland,
  sleepingCityWakeCascade,
} from "./extended/islands-sleep-and-churn.js";
import {
  gearPhaseCoupling,
  pendulumJointStretch,
  ragdollArticulatedGrid,
} from "./extended/joints-and-articulation.js";
import {
  freeRotationDzhanibekov,
  rollingCylinderChatter,
} from "./extended/rolling-and-free-rotation.js";
import {
  mixedConvexPile,
  terrainHeightfieldCascade,
} from "./extended/shapes-and-terrain.js";

export const EXTENDED_BENCHMARK_WORKLOADS: readonly BenchmarkWorkloadDefinition[] = [
  mixedConvexPile,
  terrainHeightfieldCascade,
  independentVsLargeIsland,
  sleepingCityWakeCascade,
  bodyChurnSwapPop,
  ragdollArticulatedGrid,
  pendulumJointStretch,
  rollingCylinderChatter,
  gearPhaseCoupling,
  freeRotationDzhanibekov,
  floatingEquilibriumBuoyancy,
  aeroDragTerminalVelocity,
];
