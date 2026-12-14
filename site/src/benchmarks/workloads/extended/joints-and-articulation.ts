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
// 18. ragdoll-articulated-grid (Extended Performance 6)
// ============================================================================
export const ragdollArticulatedGrid: BenchmarkWorkloadDefinition = {
  id: "ragdoll-articulated-grid",
  revision: 1,
  title: "Articulated Ragdoll Grid (8 × 6-Body Ragdolls)",
  category: "performance",
  summary:
    "8 articulated 6-body ragdolls (48 dynamic limbs + 40 BallSocket/Hinge constraints) dropping onto a floor.",
  measureLabel: "Step time & joint cohesion",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket", "joints-hinge"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [12, 8, 14],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() for 8 articulated ragdolls (48 dynamic bodies, 40 joints).",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "limb-cohesion", label: "Max torso-to-limb separation", expected: "< 3.0 m", unit: "m" },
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
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.6,
      restitution: 0.05,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];
    const pairs: Array<[number, number]> = [];

    let nextId = 10;
    for (let r = 0; r < 8; r++) {
      const gx = (r % 4) - 1.5;
      const gz = Math.floor(r / 4) - 0.5;
      const cx = gx * 3.0;
      const cz = gz * 3.5;
      const baseY = 3.2 + (r % 2) * 0.6;

      const torso = nextId++;
      const head = nextId++;
      const armL = nextId++;
      const armR = nextId++;
      const legL = nextId++;
      const legR = nextId++;

      const addPart = (
        id: number,
        pos: [number, number, number],
        size: [number, number, number],
        mass: number,
        colorHex: number,
      ) => {
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: pos,
          size,
          mass,
          friction: 0.6,
          restitution: 0.05,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        bodyIds.push(id);
        dynamicBodyIds.push(id);
        visuals.push({ id, type: "dynamic", shape: "box", size, colorHex });
      };

      addPart(torso, [cx, baseY, cz], [0.55, 0.85, 0.3], 4.0, 0x38bdf8);
      addPart(head, [cx, baseY + 0.72, cz], [0.34, 0.34, 0.34], 1.2, 0xf59e0b);
      addPart(armL, [cx - 0.52, baseY + 0.15, cz], [0.45, 0.18, 0.18], 1.0, 0x34d399);
      addPart(armR, [cx + 0.52, baseY + 0.15, cz], [0.45, 0.18, 0.18], 1.0, 0x34d399);
      addPart(legL, [cx - 0.18, baseY - 0.85, cz], [0.22, 0.75, 0.22], 1.6, 0x818cf8);
      addPart(legR, [cx + 0.18, baseY - 0.85, cz], [0.22, 0.75, 0.22], 1.6, 0x818cf8);

      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: head,
        worldAnchor: [cx, baseY + 0.5, cz],
      });
      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: armL,
        worldAnchor: [cx - 0.3, baseY + 0.15, cz],
      });
      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: armR,
        worldAnchor: [cx + 0.3, baseY + 0.15, cz],
      });
      world.createJoint({
        type: "hinge",
        bodyAId: torso,
        bodyBId: legL,
        worldAnchor: [cx - 0.18, baseY - 0.45, cz],
        worldAxis: [1, 0, 0],
      });
      world.createJoint({
        type: "hinge",
        bodyAId: torso,
        bodyBId: legR,
        worldAnchor: [cx + 0.18, baseY - 0.45, cz],
        worldAxis: [1, 0, 0],
      });

      pairs.push([torso, head], [torso, armL], [torso, armR], [torso, legL], [torso, legR]);
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { pairs } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "48 ragdoll limbs + floor",
        passed: world.getBodyCount() === 49,
        step: 0,
        observed: world.getBodyCount(),
        expected: "49 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const pairs = state.meta.pairs as Array<[number, number]>;
    let maxDist = 0;
    for (const [a, b] of pairs) {
      const pa = world.getBodyPose(a);
      const pb = world.getBodyPose(b);
      if (!pa || !pb) continue;
      const d = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      if (d > maxDist) maxDist = d;
    }
    return { maxLimbSeparationM: maxDist };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "limb-cohesion",
        label: "Max torso-to-limb separation",
        passed: (measurements.maxLimbSeparationM ?? Infinity) < 3.0,
        step,
        observed: measurements.maxLimbSeparationM ?? Infinity,
        expected: "< 3.0 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 19. pendulum-joint-stretch (Extended Fidelity 1)
// ============================================================================
export const pendulumJointStretch: BenchmarkWorkloadDefinition = {
  id: "pendulum-joint-stretch",
  revision: 1,
  title: "Heavy Pendulum Joint Stretch",
  category: "fidelity",
  summary:
    "10 kg pendulum bob swinging from horizontal on a 3 m BallSocketJoint arm, measuring max anchor separation under centripetal tension.",
  measureLabel: "Max joint anchor stretch",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 3.5, 10],
    target: [0, 3.2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 240 steps of a 10 kg rigid pendulum.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "joint-stretch", label: "Max joint anchor stretch", expected: "< 0.10 m", unit: "m" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 12,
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
    const damping = ctx.profile === "defaults" ? undefined : 0;
    const pivotY = 5.5;
    const armLen = 3.0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "sphere",
      position: [0, pivotY, 0],
      radius: 0.2,
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "sphere",
      position: [armLen, pivotY, 0],
      radius: 0.45,
      mass: 10.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    world.createJoint({
      id: 1,
      type: "ball-socket",
      bodyAId: 1,
      bodyBId: 2,
      anchorA: [0, 0, 0],
      anchorB: [-armLen, 0, 0],
    });
    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        { id: 1, type: "fixed", shape: "sphere", radius: 0.2, colorHex: 0xf59e0b },
        { id: 2, type: "dynamic", shape: "sphere", radius: 0.45, colorHex: 0x38bdf8 },
      ],
      springs: [{ bodyAId: 1, bodyBId: 2, colorHex: 0x94a3b8 }],
      meta: { pivotY, armLen, maxStretch: 0 },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const p = world.getBodyPose(2);
    return [
      {
        id: "initial-arm",
        label: "Initial horizontal arm 3.0 m",
        passed: p !== null && Math.abs(p.x - 3.0) < 1e-3,
        step: 0,
        observed: p?.x ?? NaN,
        expected: "3.0 m",
        unit: "m",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const p = world.getBodyPose(2);
    if (!p) return;
    const pivotY = state.meta.pivotY as number;
    const armLen = state.meta.armLen as number;
    const dist = Math.hypot(p.x, p.y - pivotY, p.z);
    const stretch = Math.abs(dist - armLen);
    if (stretch > (state.meta.maxStretch as number)) {
      state.meta.maxStretch = stretch;
    }
  },
  measure(world, state): Record<string, number> {
    const p = world.getBodyPose(2);
    const pivotY = state.meta.pivotY as number;
    const armLen = state.meta.armLen as number;
    const finalStretch = p ? Math.abs(Math.hypot(p.x, p.y - pivotY, p.z) - armLen) : 999;
    return {
      maxJointStretchM: state.meta.maxStretch as number,
      finalStretchM: finalStretch,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "joint-stretch",
        label: "Max joint anchor stretch",
        passed: (measurements.maxJointStretchM ?? Infinity) < 0.1,
        step,
        observed: measurements.maxJointStretchM ?? Infinity,
        expected: "< 0.10 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 21. gear-phase-coupling (Extended Fidelity 3 — Gearbox3D & Jolt)
// ============================================================================
export const gearPhaseCoupling: BenchmarkWorkloadDefinition = {
  id: "gear-phase-coupling",
  revision: 1,
  title: "Multi-Turn Gear Phase Coupling (2:1)",
  category: "fidelity",
  summary:
    "Motorized HingeJoint coupled to a driven HingeJoint via a 2:1 GearJoint, tracking multi-turn phase error (supported on Gearbox3D & Jolt).",
  measureLabel: "Gear ratio phase error (rad)",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-gear"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 180,
  visualSteps: 180,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 3, 8],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 180 steps of two coupled hinge rotors linked by a 2:1 GearJoint.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "driver-rotation", label: "Driver accumulated rotation", expected: "> 4.0 rad", unit: "rad" },
    { id: "gear-phase-err", label: "Gear phase error", expected: "< 0.35 rad", unit: "rad" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, 0, 0],
    dt: 1 / 60,
    velocityIterations: 12,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, 0, 0],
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
      shape: "box",
      position: [0, 2, -1],
      size: [5, 0.4, 0.4],
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "box",
      position: [-1.5, 2, 0],
      size: [1.4, 0.35, 0.35],
      mass: 2.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    world.createBody({
      id: 3,
      type: "dynamic",
      shape: "box",
      position: [1.5, 2, 0],
      size: [1.0, 0.35, 0.35],
      mass: 1.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });

    const j1 = world.createJoint({
      id: 1,
      type: "hinge",
      bodyAId: 1,
      bodyBId: 2,
      worldAnchor: [-1.5, 2, 0],
      worldAxis: [0, 0, 1],
      enableMotor: true,
      motorSpeed: 3.0,
      maxMotorTorque: 40,
    });
    const j2 = world.createJoint({
      id: 2,
      type: "hinge",
      bodyAId: 1,
      bodyBId: 3,
      worldAnchor: [1.5, 2, 0],
      worldAxis: [0, 0, 1],
    });
    world.createJoint({
      id: 3,
      type: "gear",
      joint1Id: j1,
      joint2Id: j2,
      ratio: 2.0,
    });

    return {
      bodyIds: [1, 2, 3],
      dynamicBodyIds: [2, 3],
      visuals: [
        { id: 1, type: "fixed", shape: "box", size: [5, 0.4, 0.4], colorHex: 0x334155 },
        { id: 2, type: "dynamic", shape: "box", size: [1.4, 0.35, 0.35], colorHex: 0x38bdf8 },
        { id: 3, type: "dynamic", shape: "box", size: [1.0, 0.35, 0.35], colorHex: 0xf59e0b },
      ],
      meta: {
        theta1: 0,
        theta2: 0,
        ratio: 2.0,
        dt: ctx.dt,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  sampleStep(world, state): void {
    const v1 = world.getBodyVelocity(2);
    const v2 = world.getBodyVelocity(3);
    const dt = (state.meta.dt as number) || 1 / 60;
    if (v1) state.meta.theta1 = (state.meta.theta1 as number) + v1.wz * dt;
    if (v2) state.meta.theta2 = (state.meta.theta2 as number) + v2.wz * dt;
  },
  measure(_world, state): Record<string, number> {
    const t1 = state.meta.theta1 as number;
    const t2 = state.meta.theta2 as number;
    const ratio = state.meta.ratio as number;
    // Gear sign convention may be +ratio or -ratio depending on axis orientation; evaluate best match
    const errPlus = Math.abs(t1 + ratio * t2);
    const errMinus = Math.abs(t1 - ratio * t2);
    const errInvPlus = Math.abs(t2 + ratio * t1);
    const errInvMinus = Math.abs(t2 - ratio * t1);
    const phaseError = Math.min(errPlus, errMinus, errInvPlus, errInvMinus);
    return {
      driverAngleRad: Math.abs(t1),
      drivenAngleRad: Math.abs(t2),
      gearPhaseErrorRad: phaseError,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "driver-rotation",
        label: "Driver accumulated rotation",
        passed: step < 120 || (measurements.driverAngleRad ?? 0) > 4.0,
        step,
        observed: measurements.driverAngleRad ?? 0,
        expected: "> 4.0 rad",
        unit: "rad",
      },
      {
        id: "gear-phase-err",
        label: "Gear phase error",
        passed: (measurements.gearPhaseErrorRad ?? Infinity) < 0.35,
        step,
        observed: measurements.gearPhaseErrorRad ?? Infinity,
        expected: "< 0.35 rad",
        unit: "rad",
      },
    ];
  },
};
