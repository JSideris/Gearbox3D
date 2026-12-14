import type {
  AdapterWorld,
  AdapterWorldConfig,
  EngineId,
} from "../../../adapters/types.js";
import type { InvariantResult } from "../../../scenarios/types.js";
import type { SolverTuningCandidate } from "../../types.js";

export function checkAllAdapterBodiesFinite(
  world: AdapterWorld,
  bodyIds: number[],
  step: number,
): InvariantResult {
  let nonFinite = 0;
  let firstBad: number | undefined;
  for (const id of bodyIds) {
    const p = world.getBodyPose(id);
    const v = world.getBodyVelocity(id);
    const ok =
      p !== null &&
      v !== null &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      Number.isFinite(p.z) &&
      Number.isFinite(p.qx) &&
      Number.isFinite(p.qy) &&
      Number.isFinite(p.qz) &&
      Number.isFinite(p.qw) &&
      Number.isFinite(v.vx) &&
      Number.isFinite(v.vy) &&
      Number.isFinite(v.vz) &&
      Number.isFinite(v.wx) &&
      Number.isFinite(v.wy) &&
      Number.isFinite(v.wz);
    if (!ok) {
      nonFinite++;
      if (firstBad === undefined) firstBad = id;
    }
  }
  return {
    id: "finite-state",
    label: "All body states finite",
    passed: nonFinite === 0,
    step,
    observed: nonFinite,
    expected: "0 non-finite bodies",
    bodyId: firstBad,
    message:
      nonFinite === 0
        ? `All ${bodyIds.length} bodies finite.`
        : `${nonFinite} body(ies) produced non-finite state.`,
  };
}

export function buildStandardLadder(
  base: Partial<AdapterWorldConfig>,
): Record<EngineId, SolverTuningCandidate[]> {
  return {
    gearbox3d: [
      {
        id: "gb-4v-2p-1s",
        label: "4 vel / 2 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 4,
          positionIterations: 2,
          substeps: 1,
        },
      },
      {
        id: "gb-8v-3p-1s",
        label: "8 vel / 3 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 8,
          positionIterations: 3,
          substeps: 1,
        },
      },
      {
        id: "gb-16v-6p-1s",
        label: "16 vel / 6 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 6,
          substeps: 1,
        },
      },
      {
        id: "gb-16v-6p-2s",
        label: "16 vel / 6 pos / 2 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 6,
          substeps: 2,
        },
      },
    ],
    rapier3d: [
      {
        id: "rp-2i-1s",
        label: "2 iters / 1 sub",
        config: { ...base, velocityIterations: 2, substeps: 1 },
      },
      {
        id: "rp-4i-1s",
        label: "4 iters / 1 sub",
        config: { ...base, velocityIterations: 4, substeps: 1 },
      },
      {
        id: "rp-8i-1s",
        label: "8 iters / 1 sub",
        config: { ...base, velocityIterations: 8, substeps: 1 },
      },
      {
        id: "rp-12i-2s",
        label: "12 iters / 2 sub",
        config: { ...base, velocityIterations: 12, substeps: 2 },
      },
    ],
    jolt: [
      {
        id: "jl-4v-1p-1s",
        label: "4 vel / 1 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 4,
          positionIterations: 1,
          substeps: 1,
        },
      },
      {
        id: "jl-10v-2p-1s",
        label: "10 vel / 2 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 10,
          positionIterations: 2,
          substeps: 1,
        },
      },
      {
        id: "jl-16v-4p-1s",
        label: "16 vel / 4 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 4,
          substeps: 1,
        },
      },
      {
        id: "jl-16v-4p-2s",
        label: "16 vel / 4 pos / 2 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 4,
          substeps: 2,
        },
      },
    ],
    "cannon-es": [
      {
        id: "ce-4i-1s",
        label: "4 iters / 1 sub",
        config: { ...base, velocityIterations: 4, substeps: 1 },
      },
      {
        id: "ce-10i-1s",
        label: "10 iters / 1 sub",
        config: { ...base, velocityIterations: 10, substeps: 1 },
      },
      {
        id: "ce-20i-1s",
        label: "20 iters / 1 sub",
        config: { ...base, velocityIterations: 20, substeps: 1 },
      },
      {
        id: "ce-20i-2s",
        label: "20 iters / 2 sub",
        config: { ...base, velocityIterations: 20, substeps: 2 },
      },
    ],
  };
}
