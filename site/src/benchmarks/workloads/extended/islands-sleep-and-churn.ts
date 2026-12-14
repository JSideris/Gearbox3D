import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "../performance/ladder-and-checks.js";

// ============================================================================
// 15. independent-vs-large-island (Extended Performance 3)
// ============================================================================
export const independentVsLargeIsland: BenchmarkWorkloadDefinition = {
  id: "independent-vs-large-island",
  revision: 1,
  title: "Independent Contact Islands (40 × 4-Box Stacks)",
  category: "performance",
  summary:
    "40 spatially separated 4-box stacks (160 dynamic boxes) measuring island-splitting throughput and parallel constraint decoupling.",
  measureLabel: "Step time & stack integrity",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [22, 16, 26],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() across 40 independent 4-box stacks (160 dynamic boxes).",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "upright-tops", label: "Top boxes still standing (y > 2.8m)", expected: ">= 36 / 40" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 8,
    positionIterations: 3,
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
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.7,
      restitution: 0,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const topIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    let nextId = 10;
    for (let s = 0; s < 40; s++) {
      const gx = (s % 8) - 3.5;
      const gz = Math.floor(s / 8) - 2.0;
      const x = gx * 3.5;
      const z = gz * 3.5;
      for (let k = 0; k < 4; k++) {
        const id = nextId++;
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: [x, 0.5 + k * 1.0, z],
          size: [1, 1, 1],
          mass: 1.0,
          friction: 0.7,
          restitution: 0,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        bodyIds.push(id);
        dynamicBodyIds.push(id);
        if (k === 3) topIds.push(id);
        visuals.push({
          id,
          type: "dynamic",
          shape: "box",
          size: [1, 1, 1],
          colorHex: k === 3 ? 0xf59e0b : 0x38bdf8,
        });
      }
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { topIds } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "160 dynamic + floor",
        passed: world.getBodyCount() === 161,
        step: 0,
        observed: world.getBodyCount(),
        expected: "161 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const topIds = state.meta.topIds as number[];
    let upright = 0;
    let sumTopY = 0;
    for (const id of topIds) {
      const p = world.getBodyPose(id);
      if (p) {
        sumTopY += p.y;
        if (p.y > 2.8) upright++;
      }
    }
    return {
      uprightTops: upright,
      meanTopY: topIds.length > 0 ? sumTopY / topIds.length : 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "upright-tops",
        label: "Top boxes still standing (y > 2.8m)",
        passed: (measurements.uprightTops ?? 0) >= 36,
        step,
        observed: measurements.uprightTops ?? 0,
        expected: ">= 36 / 40",
      },
    ];
  },
};

// ============================================================================
// 16. sleeping-city-wake-cascade (Extended Performance 4)
// ============================================================================
export const sleepingCityWakeCascade: BenchmarkWorkloadDefinition = {
  id: "sleeping-city-wake-cascade",
  revision: 1,
  title: "Sleeping City & Wake Cascade (120 Blocks)",
  category: "performance",
  summary:
    "120 stacked blocks allowed to sleep followed by a high-speed wrecking sphere triggering a wake cascade.",
  measureLabel: "Step time & wake propagation",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [15, 10, 18],
    target: [0, 2.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() with sleeping enabled on 120 stacked blocks plus 1 dynamic impactor sphere.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "cascade-displacement", label: "Impactor displaced blocks", expected: ">= 2 displaced" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 8,
    positionIterations: 3,
    substeps: 1,
    allowSleeping: true,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: true,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.7,
      restitution: 0.05,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const blockInitial = new Map<number, [number, number, number]>();
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    let nextId = 10;
    // 5 rows x 6 cols x 4 high = 120 blocks
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 6; c++) {
        for (let h = 0; h < 4; h++) {
          const id = nextId++;
          const x = (c - 2.5) * 1.15;
          const y = 0.5 + h * 1.0;
          const z = (r - 2.0) * 1.15;
          world.createBody({
            id,
            type: "dynamic",
            shape: "box",
            position: [x, y, z],
            size: [0.98, 0.98, 0.98],
            mass: 1.0,
            friction: 0.7,
            restitution: 0.05,
            canSleep: true,
            linearDamping: damping,
            angularDamping: damping,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
          blockInitial.set(id, [x, y, z]);
          visuals.push({
            id,
            type: "dynamic",
            shape: "box",
            size: [0.98, 0.98, 0.98],
            colorHex: h === 3 ? 0x38bdf8 : 0x64748b,
          });
        }
      }
    }

    // Wrecking ball approaching from -X after ~1.1s so blocks sleep first
    const ballId = 500;
    world.createBody({
      id: ballId,
      type: "dynamic",
      shape: "sphere",
      position: [-14, 1.8, 0],
      linearVelocity: [12, 1.5, 0],
      radius: 1.1,
      mass: 25.0,
      friction: 0.4,
      restitution: 0.3,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    bodyIds.push(ballId);
    dynamicBodyIds.push(ballId);
    visuals.push({ id: ballId, type: "dynamic", shape: "sphere", radius: 1.1, colorHex: 0xf43f5e });

    return { bodyIds, dynamicBodyIds, visuals, meta: { blockInitial } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "121 dynamic + floor",
        passed: world.getBodyCount() === 122,
        step: 0,
        observed: world.getBodyCount(),
        expected: "122 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const blockInitial = state.meta.blockInitial as Map<number, [number, number, number]>;
    let displaced = 0;
    for (const [id, initPos] of blockInitial.entries()) {
      const p = world.getBodyPose(id);
      if (!p) continue;
      if (Math.hypot(p.x - initPos[0], p.y - initPos[1], p.z - initPos[2]) > 0.25) {
        displaced++;
      }
    }
    return {
      displacedBlocks: displaced,
      sleepingBodies: world.getSleepingBodyCount(),
      activeBodies: world.getActiveBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "cascade-displacement",
        label: "Impactor displaced blocks",
        passed: step < 40 || (measurements.displacedBlocks ?? 0) >= 2,
        step,
        observed: measurements.displacedBlocks ?? 0,
        expected: ">= 2 displaced",
      },
    ];
  },
};

// ============================================================================
// 17. body-churn-swap-pop (Extended Performance 5)
// ============================================================================
export const bodyChurnSwapPop: BenchmarkWorkloadDefinition = {
  id: "body-churn-swap-pop",
  revision: 1,
  title: "Body Churn / Swap-and-Pop (100 Live Bodies)",
  category: "performance",
  summary:
    "100 live dynamic bodies with deterministic periodic removeBody + createBody recycling each step exercising BVH and slot integrity.",
  measureLabel: "Step + churn time & slot integrity",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [12, 9, 14],
    target: [0, 3, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around removing 2 oldest bodies, creating 2 replacement bodies, and executing AdapterWorld.step().",
  tolerances: [
    { id: "finite-state", label: "All live bodies finite", expected: "0 non-finite" },
    { id: "live-count", label: "Live body count invariant", expected: "101 bodies" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 6,
    positionIterations: 2,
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
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.5,
      restitution: 0.2,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    for (let i = 0; i < 100; i++) {
      const id = 10 + i;
      const x = ((i % 10) - 4.5) * 1.1;
      const z = (Math.floor(i / 10) - 4.5) * 1.1;
      const y = 2.0 + (i % 5) * 0.9;
      world.createBody({
        id,
        type: "dynamic",
        shape: i % 2 === 0 ? "sphere" : "box",
        position: [x, y, z],
        radius: 0.35,
        size: [0.65, 0.65, 0.65],
        mass: 1.0,
        friction: 0.5,
        restitution: 0.2,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      bodyIds.push(id);
      dynamicBodyIds.push(id);
      visuals.push(
        i % 2 === 0
          ? { id, type: "dynamic", shape: "sphere", radius: 0.35, colorHex: 0x38bdf8 }
          : { id, type: "dynamic", shape: "box", size: [0.65, 0.65, 0.65], colorHex: 0x818cf8 },
      );
    }

    return {
      bodyIds,
      dynamicBodyIds,
      visuals,
      meta: {
        nextId: 1000,
        churnCount: 0,
        damping,
        rng: ctx.rng,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "live-count",
        label: "Live body count invariant",
        passed: world.getBodyCount() === 101,
        step: 0,
        observed: world.getBodyCount(),
        expected: "101 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  runStep(world, state): void {
    const rng = state.meta.rng as { next(): number };
    const damping = state.meta.damping as number | undefined;
    for (let k = 0; k < 2; k++) {
      const oldId = state.dynamicBodyIds.shift();
      if (oldId !== undefined) {
        world.removeBody(oldId);
        const idx = state.bodyIds.indexOf(oldId);
        if (idx >= 0) state.bodyIds.splice(idx, 1);
      }
      const newId = (state.meta.nextId as number)++;
      const x = (rng.next() - 0.5) * 9.0;
      const z = (rng.next() - 0.5) * 9.0;
      const y = 5.0 + rng.next() * 2.5;
      world.createBody({
        id: newId,
        type: "dynamic",
        shape: newId % 2 === 0 ? "sphere" : "box",
        position: [x, y, z],
        radius: 0.35,
        size: [0.65, 0.65, 0.65],
        mass: 1.0,
        friction: 0.5,
        restitution: 0.2,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      state.dynamicBodyIds.push(newId);
      state.bodyIds.push(newId);
      state.meta.churnCount = ((state.meta.churnCount as number) ?? 0) + 1;
    }
    world.step();
  },
  measure(world, state): Record<string, number> {
    return {
      liveBodies: world.getBodyCount(),
      totalChurned: (state.meta.churnCount as number) ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "live-count",
        label: "Live body count invariant",
        passed: measurements.liveBodies === 101,
        step,
        observed: measurements.liveBodies ?? 0,
        expected: "101 bodies",
      },
    ];
  },
};
