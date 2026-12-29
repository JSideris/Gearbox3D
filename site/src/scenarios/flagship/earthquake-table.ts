import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  quakeAmplitudeM: 0.45,
  quakeFreqHz: 1.4,
  isolatorFreqHz: 0.7,
  isolatorDamping: 0.35,
} as const;

const ROOF_LOSS_M = 0.8;

// Zero means the threshold has not been crossed. Keep the first crossing
// even if a block rebounds or lands back on the table.
function firstRoofDrop(
  ctx: ScenarioContext,
  tower: "rigid" | "isolated",
  y: number,
  step: number,
): number {
  const key = tower + "RoofDropStep";
  const previous = ctx.getMeta<number>(key);
  if (previous !== undefined) return previous;
  const start = ctx.getMeta<number>(tower + "RoofStartY");
  if (start === undefined || start - y < ROOF_LOSS_M) return 0;
  ctx.setMeta(key, step);
  return step;
}

export const earthquakeTableScenario: ScenarioDefinition = {
  id: "earthquake-table",
  revision: 2,
  title: "Earthquake Shake Table & Base-Isolated Tower",
  summary:
    "Flagship seismic contact-and-spring showcase: a kinematically driven shake table comparing a rigid-foundation 5-story block tower side-by-side with a SpringJoint base-isolated tower.",
  category: "flagship",
  tags: [
    "flagship",
    "earthquake",
    "shake-table",
    "base-isolation",
    "spring-joint",
    "stacking",
    "kinematic",
  ],
  learningObjective:
    "Compare ground-motion transmission through dry Coulomb contacts vs. a low-frequency SpringJoint seismic base isolator under sinusoidal horizontal shaking.",
  requiredCapabilities: ["rigid-body-3d", "joints-spring", "joints-slider"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "quakeAmplitudeM",
      label: "Shake amplitude",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.quakeAmplitudeM,
      min: 0.0,
      max: 1.2,
      step: 0.05,
    },
    {
      key: "quakeFreqHz",
      label: "Shake frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.quakeFreqHz,
      min: 0.4,
      max: 3.5,
      step: 0.1,
    },
    {
      key: "isolatorFreqHz",
      label: "Base isolator frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.isolatorFreqHz,
      min: 0.3,
      max: 4.0,
      step: 0.1,
    },
    {
      key: "isolatorDamping",
      label: "Isolator damping ratio ζ",
      type: "number",
      default: DEFAULT_PARAMS.isolatorDamping,
      min: 0.05,
      max: 1.0,
      step: 0.05,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (1.4 Hz Quake vs 0.7 Hz Isolator)",
      description:
        "Moderate 0.45 m ground oscillation where the soft base-isolated sled attenuates roof drift relative to the rigid foundation.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "resonant-quake",
      label: "Strong Resonant Quake (0.85 m, 1.9 Hz)",
      description:
        "Compare when each roof first drops 0.8 m from its own starting height. The unisolated tower should reach that threshold first.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: {
        ...DEFAULT_PARAMS,
        quakeAmplitudeM: 0.85,
        quakeFreqHz: 1.9,
      },
      isReference: false,
    },
    {
      id: "base-isolated-stiff",
      label: "Stiff Isolator Comparison (3.2 Hz)",
      description:
        "Stiffening the isolator springs removes seismic decoupling so both towers experience similar shaking.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, isolatorFreqHz: 3.2, isolatorDamping: 0.2 },
      isReference: false,
    },
    {
      id: "calm-baseline",
      label: "Calm Baseline (0 m Amplitude)",
      description:
        "Zero ground motion verifying static settling of both 5-story towers.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS, quakeAmplitudeM: 0.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "front-comparison",
    label: "Side-by-Side Front",
    projection: "perspective",
    position: [0, 5.2, 13.5],
    target: [0, 3.0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
  },
  sourceFiles: ["site/src/scenarios/flagship/earthquake-table.ts"],
  docLinks: [
    { label: "Interleaved PGS Springs", href: "research/?article=interleaved-pgs-springs" },
    { label: "Persistent Contact Manifolds", href: "research/?article=persistent-contact-manifolds" },
  ],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const amp = Number(params.quakeAmplitudeM ?? DEFAULT_PARAMS.quakeAmplitudeM);
    const freq = Number(params.quakeFreqHz ?? DEFAULT_PARAMS.quakeFreqHz);
    const isoFreq = Number(params.isolatorFreqHz ?? DEFAULT_PARAMS.isolatorFreqHz);
    const isoZeta = Number(params.isolatorDamping ?? DEFAULT_PARAMS.isolatorDamping);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    // Kinematic shake table driven deterministically each step
    const table = world.createBody({
      id: 1,
      type: BODY_TYPES.KINEMATIC_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 0.25,
      z: 0,
      width: 14.0,
      height: 0.5,
      depth: 5.0,
      sFriction: 0.85,
      kFriction: 0.8,
      restitution: 0,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "box",
      size: [14.0, 0.5, 5.0],
      colorHex: 0x475569,
    });

    // Left: rigid-foundation 5-story tower directly on the shake table (x = -3.2)
    for (let i = 0; i < 5; i++) {
      const id = 100 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x: -3.2,
        y: 0.95 + i * 0.9,
        z: 0,
        width: 1.4,
        height: 0.9,
        depth: 1.4,
        mass: 2.0,
        sFriction: 0.85,
        kFriction: 0.8,
        restitution: 0,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [1.4, 0.9, 1.4],
        colorHex: 0xf43f5e,
      });
    }

    // Right: base-isolated sled coupled to shake table via low-friction slider + SpringJoint (x = +3.2)
    const sled = world.createBody({
      id: 200,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 3.2,
      y: 0.75,
      z: 0,
      width: 2.2,
      height: 0.4,
      depth: 2.2,
      mass: 6.0,
      sFriction: 0.85,
      kFriction: 0.8,
      restitution: 0,
      canSleep: false,
      categoryBits: 0x0002,
      maskBits: 0x0004,
    });
    ctx.registerVisual({
      bodyId: 200,
      shape: "box",
      size: [2.2, 0.4, 2.2],
      colorHex: 0xf59e0b,
    });

    world.createSliderJoint(table, sled, {
      worldAnchor: { x: 3.2, y: 0.75, z: 0 },
      worldAxis: { x: 1, y: 0, z: 0 },
      enableLimit: true,
      lowerTranslation: -2.0,
      upperTranslation: 2.0,
    });
    world.createSpringJoint(table, sled, {
      anchorA: { x: 3.2, y: 0.5, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: 0.0,
      frequencyHz: isoFreq,
      dampingRatio: isoZeta,
    });

    for (let i = 0; i < 5; i++) {
      const id = 210 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x: 3.2,
        y: 1.4 + i * 0.9,
        z: 0,
        width: 1.4,
        height: 0.9,
        depth: 1.4,
        mass: 2.0,
        sFriction: 0.85,
        kFriction: 0.8,
        restitution: 0,
        canSleep: false,
        categoryBits: 0x0004,
        maskBits: 0x0007,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [1.4, 0.9, 1.4],
        colorHex: 0x34d399,
      });
    }

    // Debris can leave the edges of the moving platform during strong shaking.
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
      y: -0.5,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution: 0,
    });
    ctx.registerVisual({ bodyId: 2, shape: "plane", colorHex: 0x334155 });

    ctx.setMeta("rigidRoofStartY", world.getBodyById(104)!.y);
    ctx.setMeta("isolatedRoofStartY", world.getBodyById(214)!.y);
    ctx.setMeta("amp", amp);
    ctx.setMeta("freq", freq);
    ctx.setMeta("maxRigidDrift", 0);
    ctx.setMeta("maxIsoDrift", 0);
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const table = ctx.world.getBodyById(1);
    const amp = ctx.getMeta<number>("amp") ?? 0.45;
    const freq = ctx.getMeta<number>("freq") ?? 1.4;
    if (table && amp > 0) {
      const t = step * ctx.dt;
      const ramp = Math.min(1, t / 0.5);
      const omega = 2 * Math.PI * freq;
      const targetVx = ramp * amp * omega * Math.cos(omega * t);
      table.vx = targetVx;
      table.vy = 0;
      table.vz = 0;
    } else if (table) {
      table.vx = 0;
    }

    const rigidTop = ctx.world.getBodyById(104);
    const rigidBase = ctx.world.getBodyById(100);
    const isoTop = ctx.world.getBodyById(214);
    const isoSled = ctx.world.getBodyById(200);

    const rigidDrift =
      rigidTop && rigidBase ? Math.abs(rigidTop.x - rigidBase.x) : 0;
    const isoDrift = isoTop && isoSled ? Math.abs(isoTop.x - isoSled.x) : 0;
    const maxRigid = Math.max(
      ctx.getMeta<number>("maxRigidDrift") ?? 0,
      rigidDrift,
    );
    const maxIso = Math.max(ctx.getMeta<number>("maxIsoDrift") ?? 0, isoDrift);
    ctx.setMeta("maxRigidDrift", maxRigid);
    ctx.setMeta("maxIsoDrift", maxIso);

    return {
      tableX: table?.x ?? 0,
      rigidTopY: rigidTop?.y ?? 0,
      isolatedTopY: isoTop?.y ?? 0,
      rigidRoofDropStep: firstRoofDrop(ctx, "rigid", rigidTop?.y ?? 0, step),
      isolatedRoofDropStep: firstRoofDrop(ctx, "isolated", isoTop?.y ?? 0, step),
      maxRigidStoryDriftM: maxRigid,
      maxIsolatedStoryDriftM: maxIso,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    m: Record<string, number>,
  ): InvariantResult[] {
    const invs: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const isoFreq = Number(
      ctx.params.isolatorFreqHz ?? DEFAULT_PARAMS.isolatorFreqHz,
    );
    const amp = Number(
      ctx.params.quakeAmplitudeM ?? DEFAULT_PARAMS.quakeAmplitudeM,
    );
    if (ctx.preset.id === "resonant-quake") {
      const deadline = ctx.preset.targetSteps;
      const rigid = m.rigidRoofDropStep;
      const isolated = m.isolatedRoofDropStep;
      if (rigid > 0 || isolated > 0 || step >= deadline) {
        invs.push({
          id: "rigid-tower-drops-first",
          label: "Unisolated roof loses 0.8 m first",
          passed:
            rigid > 0 && rigid <= deadline && (isolated === 0 || rigid < isolated),
          step,
          observed: rigid,
          expected:
            isolated > 0 && isolated <= deadline
              ? `before step ${isolated}`
              : `by step ${deadline}`,
          unit: "steps",
        });
      }
    } else if (step >= 180) {
      if (isoFreq <= 1.5) {
        invs.push({
          id: "isolated-tower-standing",
          label: "Base-isolated tower remains upright",
          passed: (m.isolatedTopY ?? 0) > 4.2,
          step,
          observed: m.isolatedTopY ?? 0,
          expected: "> 4.2 m",
          unit: "m",
        });
      } else if (amp > 0.2) {
        invs.push({
          id: "stiff-isolator-transmits-motion",
          label: "Stiffened isolator transmits seismic drift",
          passed: (m.maxIsolatedStoryDriftM ?? 0) > 0.5,
          step,
          observed: m.maxIsolatedStoryDriftM ?? 0,
          expected: "> 0.5 m",
          unit: "m",
        });
      }
    }
    return invs;
  },
};
