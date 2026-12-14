import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "../performance/ladder-and-checks.js";

// ============================================================================
// 23. floating-equilibrium-buoyancy (Extended Fidelity 5 — Gearbox3D-only)
// ============================================================================
export const floatingEquilibriumBuoyancy: BenchmarkWorkloadDefinition = {
  id: "floating-equilibrium-buoyancy",
  revision: 1,
  title: "Archimedes Floating Equilibrium (Gearbox3D Only)",
  category: "fidelity",
  summary:
    "Half-water-density 1 m cube (ρ=500 kg/m³) dropped into water (ρ=1000 kg/m³, y=0), verifying analytical 50% draft equilibrium.",
  measureLabel: "Hydrostatic draft error",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [5, 2.5, 6],
    target: [0, 0, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 steps with Gearbox3D native 3D Archimedes buoyancy + hydrodynamic drag.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "draft-error", label: "Equilibrium draft error (y = 0.0 m)", expected: "< 0.08 m", unit: "m" },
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
  setup(world): WorkloadState {
    world.setWater({
      surfaceY: 0,
      density: 1000,
      drag: true,
    });
    world.createBody({
      id: 1,
      type: "dynamic",
      shape: "box",
      position: [0, 0.35, 0],
      size: [1.0, 1.0, 1.0],
      density: 500,
      canSleep: false,
      buoyancy: { linearDrag: 2.5, angularDrag: 1.5 },
    });
    return {
      bodyIds: [1],
      dynamicBodyIds: [1],
      visuals: [
        { id: 1, type: "dynamic", shape: "box", size: [1.0, 1.0, 1.0], colorHex: 0x38bdf8 },
      ],
      meta: {},
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  measure(world): Record<string, number> {
    const p = world.getBodyPose(1);
    const v = world.getBodyVelocity(1);
    return {
      equilibriumDraftErrorM: Math.abs(p?.y ?? 999),
      finalY: p?.y ?? 0,
      finalVy: v?.vy ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "draft-error",
        label: "Equilibrium draft error (y = 0.0 m)",
        passed: step < 180 || (measurements.equilibriumDraftErrorM ?? Infinity) < 0.08,
        step,
        observed: measurements.equilibriumDraftErrorM ?? Infinity,
        expected: "< 0.08 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 24. aero-drag-terminal-velocity (Extended Fidelity 6 — Gearbox3D-only)
// ============================================================================
export const aeroDragTerminalVelocity: BenchmarkWorkloadDefinition = {
  id: "aero-drag-terminal-velocity",
  revision: 1,
  title: "Aerodynamic Drag Terminal Velocity (Gearbox3D Only)",
  category: "fidelity",
  summary:
    "2 kg sphere (r=0.5 m, Cd=0.47) falling in uniform 1.225 kg/m³ atmosphere verifying convergence toward analytical terminal speed.",
  measureLabel: "Terminal velocity error",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [12, 5, 16],
    target: [0, 0, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 steps with Gearbox3D native 3D aerodynamic drag.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "terminal-vel-err", label: "Terminal velocity error vs analytical", expected: "<= 8.0%", unit: "%" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 4,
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
  setup(world): WorkloadState {
    const rho = 1.225;
    const mass = 2.0;
    const r = 0.5;
    const area = Math.PI * r * r;
    const cd = 0.47;
    const vt = Math.sqrt((2 * mass * 9.81) / (rho * cd * area));

    world.setAir({ density: rho, velocity: [0, 0, 0] });
    world.createBody({
      id: 1,
      type: "dynamic",
      shape: "sphere",
      position: [0, 80, 0],
      radius: r,
      mass,
      canSleep: false,
      aerodynamics: { cd, referenceArea: area },
    });
    return {
      bodyIds: [1],
      dynamicBodyIds: [1],
      visuals: [
        { id: 1, type: "dynamic", shape: "sphere", radius: r, colorHex: 0x34d399 },
      ],
      meta: { analyticalVt: vt },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  measure(world, state): Record<string, number> {
    const v = world.getBodyVelocity(1);
    const speed = Math.abs(v?.vy ?? 0);
    const vt = (state.meta.analyticalVt as number) || 1;
    const errPct = (Math.abs(speed - vt) / vt) * 100;
    return {
      observedSpeedMps: speed,
      analyticalTerminalSpeedMps: vt,
      terminalVelocityErrorPct: errPct,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "terminal-vel-err",
        label: "Terminal velocity error vs analytical",
        passed: step < 240 || (measurements.terminalVelocityErrorPct ?? Infinity) <= 8.0,
        step,
        observed: measurements.terminalVelocityErrorPct ?? Infinity,
        expected: "<= 8.0%",
        unit: "%",
      },
    ];
  },
};
