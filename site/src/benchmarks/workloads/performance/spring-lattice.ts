import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  VisualSpringDescriptor,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./ladder-and-checks.js";

// ============================================================================
// 5. spring-lattice
// ============================================================================
export const springLattice: BenchmarkWorkloadDefinition = {
  id: "spring-lattice",
  revision: 1,
  title: "Spring Lattice (8×8, 210 Springs)",
  category: "performance",
  summary:
    "Suspended 8×8 lattice (8 fixed top anchors + 56 dynamic spheres) linked by 210 structural & shear springs (f=4 Hz, ζ=0.35) testing soft-constraint solver scaling.",
  measureLabel: "Step latency & spring stretch",
  requiredCapabilities: ["rigid-body-3d", "joints-spring"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 6, 15],
    target: [0, 5.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 64 bodies connected by 210 soft spring constraints.",
  tolerances: [
    { id: "finite-state", label: "All 64 bodies finite", expected: "0 non-finite" },
    { id: "min-y", label: "Lattice supported", expected: "minY > -15 m", unit: "m" },
    { id: "max-stretch", label: "Bounded spring stretch", expected: "maxStretchRatio < 3.0" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const rows = 8;
    const cols = 8;
    const spacing = 1.0;
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const springs: VisualSpringDescriptor[] = [];
    const springPairs: Array<{ a: number; b: number; rest: number }> = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    const idAt = (r: number, c: number) => 1 + r * cols + c;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = idAt(r, c);
        const x = (c - (cols - 1) * 0.5) * spacing;
        const y = 10.0 - r * spacing;
        const z = r === 0 ? 0 : (ctx.rng.next() - 0.5) * 0.04;
        const isAnchor = r === 0;
        world.createBody({
          id,
          type: isAnchor ? "fixed" : "dynamic",
          shape: "sphere",
          position: [x, y, z],
          radius: 0.25,
          mass: isAnchor ? undefined : 1.0,
          canSleep: false,
          linearDamping: isAnchor ? undefined : damping,
          angularDamping: isAnchor ? undefined : damping,
        });
        bodyIds.push(id);
        if (!isAnchor) dynamicBodyIds.push(id);
        visuals.push({
          id,
          type: isAnchor ? "fixed" : "dynamic",
          shape: "sphere",
          radius: 0.25,
          colorHex: isAnchor ? 0xf59e0b : 0x38bdf8,
        });
      }
    }

    let jointId = 1;
    const addSpring = (a: number, b: number, rest: number) => {
      world.createJoint({
        id: jointId++,
        type: "spring",
        bodyAId: a,
        bodyBId: b,
        anchorA: [0, 0, 0],
        anchorB: [0, 0, 0],
        length: rest,
        frequencyHz: 4.0,
        dampingRatio: 0.35,
      });
      springPairs.push({ a, b, rest });
      springs.push({ bodyAId: a, bodyBId: b, colorHex: 0x94a3b8 });
    };

    // Structural horizontal (rows 1..7 -> 7*7 = 49)
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols - 1; c++) {
        addSpring(idAt(r, c), idAt(r, c + 1), spacing);
      }
    }
    // Structural vertical (rows 0..6 -> 7*8 = 56)
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        addSpring(idAt(r, c), idAt(r + 1, c), spacing);
      }
    }
    // Shear diagonals (rows 0..6 -> 7*7*2 = 98)
    const diag = spacing * Math.SQRT2;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        addSpring(idAt(r, c), idAt(r + 1, c + 1), diag);
        addSpring(idAt(r, c + 1), idAt(r + 1, c), diag);
      }
    }
    // 7 reinforcement vertical 2-hop springs from row 0 anchors to row 2 (49+56+98+7 = 210 springs, zero fixed-fixed)
    for (let c = 0; c < 7; c++) {
      addSpring(idAt(0, c), idAt(2, c), spacing * 2);
    }

    return {
      bodyIds,
      dynamicBodyIds,
      visuals,
      springs,
      meta: { springPairs, springCount: springPairs.length },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const springCount = (state.meta.springCount as number) ?? 0;
    return [
      {
        id: "initial-count",
        label: "Initial body & spring counts",
        passed: world.getBodyCount() === 64 && springCount === 210,
        step: 0,
        observed: springCount,
        expected: "64 bodies, 210 springs",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const springPairs = state.meta.springPairs as Array<{
      a: number;
      b: number;
      rest: number;
    }>;
    let minY = Infinity;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      if (p && p.y < minY) minY = p.y;
    }
    let sumRatio = 0;
    let maxRatio = 0;
    for (const sp of springPairs) {
      const pa = world.getBodyPose(sp.a);
      const pb = world.getBodyPose(sp.b);
      if (!pa || !pb) continue;
      const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      const ratio = dist / Math.max(1e-6, sp.rest);
      sumRatio += ratio;
      if (ratio > maxRatio) maxRatio = ratio;
    }
    return {
      minYM: minY,
      meanStretchRatio: sumRatio / Math.max(1, springPairs.length),
      maxStretchRatio: maxRatio,
      springCount: springPairs.length,
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "min-y",
        label: "Lattice supported",
        passed: (measurements.minYM ?? -999) > -15,
        step,
        observed: measurements.minYM ?? -999,
        expected: "> -15 m",
        unit: "m",
      },
      {
        id: "max-stretch",
        label: "Bounded spring stretch",
        passed: (measurements.maxStretchRatio ?? Infinity) < 3.0,
        step,
        observed: measurements.maxStretchRatio ?? Infinity,
        expected: "< 3.0",
      },
    ];
  },
};
