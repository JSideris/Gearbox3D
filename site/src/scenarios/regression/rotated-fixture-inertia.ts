import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  torqueNm: 2.0,
  density: 1.0,
} as const;

export const rotatedFixtureInertiaScenario: ScenarioDefinition = {
  id: "rotated-fixture-inertia",
  revision: 1,
  title: "Rotated Fixture & Hull Inertia",
  summary:
    "Zero-G exact inertia validation: a 90°-rotated rod fixture, a 2-rod parallel-axis compound, and a shifted tetrahedral ConvexHull must match analytical principal moments within 2%.",
  category: "energy",
  tags: ["regression", "inertia", "parallel-axis", "convex-hull", "compound"],
  learningObjective:
    "Verify rotated fixture similarity transforms (R I R^T), Steiner parallel-axis offsets, and exact tetrahedral ConvexHull inertia tensors.",
  failureSignature:
    "Ignoring fixture local orientation leaves Ix swapped with Iy on the rotated rod (causing ~10× wrong angular acceleration under X-axis torque).",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "torqueNm",
      label: "Test torque (X-axis)",
      type: "number",
      unit: "N·m",
      default: DEFAULT_PARAMS.torqueNm,
      min: 0.5,
      max: 10,
      step: 0.5,
    },
    {
      key: "density",
      label: "Material density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.density,
      min: 0.5,
      max: 5.0,
      step: 0.25,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Zero-G Analytical Match)",
      description:
        "Matches RotatedFixtureInertiaMatchesPrincipalAxes and ConvexHullExactTetrahedralMassAndInertia.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 60,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-torque",
      label: "High Torque Spin (6 N·m)",
      description: "Faster angular acceleration to inspect principal axes.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 90,
      params: { torqueNm: 6.0, density: 1.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "overview",
    label: "Trio Overview",
    projection: "perspective",
    position: [0, 3.2, 11.5],
    target: [0, 1.5, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/regression/rotated-fixture-inertia.ts"],
  docLinks: [{ label: "Mass Properties & Inertia Tensor", href: "docs/?doc=fixtures" }],
  relatedTests: [
    "cpp/tests/phase_b_solver_krb_inertia_tests.cpp::RotatedFixtureInertiaMatchesPrincipalAxes",
    "cpp/tests/phase_b_solver_krb_inertia_tests.cpp::ConvexHullExactTetrahedralMassAndInertia",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const torqueNm = Number(params.torqueNm ?? 2.0);
    const density = Number(params.density ?? 1.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    // 1. Rod (4 x 0.4 x 0.4) rotated 90 deg around local Z -> long axis becomes Y
    // Analytical: mass = 0.64 * density, I_long (Iy) = m*(0.4^2+0.4^2)/12, I_trans (Ix=Iz) = m*(4^2+0.4^2)/12
    const [rqx, rqy, rqz, rqw] = quatFromAxisAngle(0, 0, 1, Math.PI * 0.5);
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -4.0,
      y: 2.0,
      z: 0,
      canSleep: false,
      linearDamping: 0,
      angularDamping: 0,
      fixtures: [
        {
          shape: SHAPES.BOX,
          width: 4.0,
          height: 0.4,
          depth: 0.4,
          localQx: rqx,
          localQy: rqy,
          localQz: rqz,
          localQw: rqw,
          density,
        },
      ],
    });
    ctx.registerVisual({ bodyId: 10, shape: "compound", colorIndex: 0 });

    // 2. Two parallel cubes (1x1x1) at local y = ±1.5 -> Steiner parallel axis theorem
    // m_each = 1 * density, M = 2*density, I_cube = m/6, Ix = Iz = 2*(m/6 + m*1.5^2) = 2*m*(1/6 + 2.25)
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0.0,
      y: 2.0,
      z: 0,
      canSleep: false,
      linearDamping: 0,
      angularDamping: 0,
      fixtures: [
        {
          shape: SHAPES.BOX,
          width: 1.0,
          height: 1.0,
          depth: 1.0,
          localY: -1.5,
          density,
        },
        {
          shape: SHAPES.BOX,
          width: 1.0,
          height: 1.0,
          depth: 1.0,
          localY: 1.5,
          density,
        },
      ],
    });
    ctx.registerVisual({ bodyId: 11, shape: "compound", colorIndex: 1 });

    // 3. Shifted 2x2x2 cube ConvexHull (centered at local (0, 0, 0), vol = 8, I = M*(4+4)/12 = 2/3*M)
    const hullVerts = [
      -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1,
      -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
    ];
    const hullHandle = world.createConvexHullShape(hullVerts);
    world.createBody({
      id: 12,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 4.0,
      y: 2.0,
      z: 0,
      shape: SHAPES.CONVEX_HULL,
      shapeHandle: hullHandle,
      density,
      canSleep: false,
      linearDamping: 0,
      angularDamping: 0,
    });
    ctx.registerVisual({ bodyId: 12, shape: "hull", colorIndex: 2 });

    // Apply uniform test torque for 60 steps
    for (let s = 0; s < 60; s++) {
      ctx.scheduleScenarioAction({
        step: s,
        type: "applyTestTorque",
        payload: { tx: torqueNm },
      });
    }

    const mRod = 4.0 * 0.4 * 0.4 * density;
    const expRodIx = (mRod * (4.0 * 4.0 + 0.4 * 0.4)) / 12;
    const expRodIy = (mRod * (0.4 * 0.4 + 0.4 * 0.4)) / 12;

    const mCube = 1.0 * density;
    const expCompIx = 2 * (mCube / 6 + mCube * 1.5 * 1.5);

    const mHull = 8.0 * density;
    const expHullI = (mHull * (4.0 + 4.0)) / 12;

    ctx.setMeta("expected", {
      torqueNm,
      expRodIx,
      expRodIy,
      expCompIx,
      expHullI,
    });
  },

  applyAction(ctx, action): void {
    if (action.type === "applyTestTorque") {
      const tx = Number(action.payload.tx ?? 2.0);
      for (const id of [10, 11, 12]) {
        ctx.world.getBodyById(id)?.applyTorque(tx, 0, 0);
      }
    }
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const rod = ctx.world.getBodyById(10);
    const comp = ctx.world.getBodyById(11);
    const hull = ctx.world.getBodyById(12);
    const exp = ctx.getMeta<{
      torqueNm: number;
      expRodIx: number;
      expRodIy: number;
      expCompIx: number;
      expHullI: number;
    }>("expected")!;

    const invI = (b: typeof rod) =>
      b ? b.localInverseInertia : { x: 0, y: 0, z: 0 };
    const toI = (v: number) => (v > 1e-8 ? 1 / v : 0);

    const rodInv = invI(rod);
    const compInv = invI(comp);
    const hullInv = invI(hull);

    const rodIx = toI(rodInv.x);
    const rodIy = toI(rodInv.y);
    const compIx = toI(compInv.x);
    const hullIx = toI(hullInv.x);

    const rodErr =
      Math.max(
        Math.abs(rodIx - exp.expRodIx) / exp.expRodIx,
        Math.abs(rodIy - exp.expRodIy) / exp.expRodIy,
      );
    const compErr = Math.abs(compIx - exp.expCompIx) / exp.expCompIx;
    const hullErr = Math.abs(hullIx - exp.expHullI) / exp.expHullI;

    const t = step * ctx.dt;
    const expRodWx = (exp.torqueNm / exp.expRodIx) * t;
    const rodSpinErr =
      expRodWx > 1e-4 && rod ? Math.abs(rod.wx - expRodWx) / expRodWx : 0;

    return {
      rodIx,
      rodIy,
      compIx,
      hullIx,
      rodInertiaRelErr: rodErr,
      compInertiaRelErr: compErr,
      hullInertiaRelErr: hullErr,
      rodWx: rod ? rod.wx : 0,
      rodSpinRelErr: rodSpinErr,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 60) {
      results.push({
        id: "rotated-rod-inertia",
        label: "Rotated rod principal inertia error",
        passed: (measurements.rodInertiaRelErr ?? 1) < 0.02,
        step,
        observed: measurements.rodInertiaRelErr ?? 1,
        expected: "< 0.02 (2%)",
        bodyId: 10,
      });
      results.push({
        id: "parallel-axis-inertia",
        label: "Compound parallel-axis inertia error",
        passed: (measurements.compInertiaRelErr ?? 1) < 0.02,
        step,
        observed: measurements.compInertiaRelErr ?? 1,
        expected: "< 0.02 (2%)",
        bodyId: 11,
      });
      results.push({
        id: "hull-tetrahedral-inertia",
        label: "ConvexHull exact tetrahedral inertia error",
        passed: (measurements.hullInertiaRelErr ?? 1) < 0.02,
        step,
        observed: measurements.hullInertiaRelErr ?? 1,
        expected: "< 0.02 (2%)",
        bodyId: 12,
      });
      results.push({
        id: "rod-spin-response",
        label: "Rotated rod angular velocity response error",
        passed: (measurements.rodSpinRelErr ?? 1) < 0.02,
        step,
        observed: measurements.rodSpinRelErr ?? 1,
        expected: "< 0.02 (2%)",
        bodyId: 10,
      });
    }
    return results;
  },
};
