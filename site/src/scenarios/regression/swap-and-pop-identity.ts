import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  defragAtStep85: true,
} as const;

export const swapAndPopIdentityScenario: ScenarioDefinition = {
  id: "swap-and-pop-identity",
  revision: 1,
  title: "Swap-and-Pop SoA Identity",
  summary:
    "8 heterogeneous bodies with scheduled removals at steps 20, 45, and 70 exercising dense SoA swap-and-pop and optional internal ID defragmentation without corrupting surviving state.",
  category: "architecture",
  tags: ["regression", "soa", "swap-and-pop", "defrag", "identity"],
  learningObjective:
    "Verify that removing middle slots preserves dense contiguous SoA rows, fixture body-index links, stable external IDs, masses, and velocities.",
  failureSignature:
    "A stale body.index or FIXTURE_IDATA_BODY_INDEX corrupts surviving body positions/masses or leaves non-contiguous slot indices after removal.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "defragAtStep85",
      label: "Defragment IDs at step 85",
      type: "boolean",
      default: DEFAULT_PARAMS.defragAtStep85,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Removals @ 20, 45, 70 + Defrag)",
      description:
        "Matches SwapAndPopPreservesDenseSoAData and InternalIdDefragmentation across 100 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 100,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "no-defrag",
      label: "Removals Only (No Defrag)",
      description: "Skips step-85 defragmentation to isolate swap-and-pop.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 100,
      params: { defragAtStep85: false },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Lineup Overview",
    projection: "perspective",
    position: [0, 4.2, 13.5],
    target: [0, 1.5, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/regression/swap-and-pop-identity.ts"],
  docLinks: [{ label: "SoA Slot Lifecycle & Swap-and-Pop", href: "docs/?doc=lifecycle" }],
  relatedTests: [
    "cpp/tests/slot_lifecycle_tests.cpp::SwapAndPopPreservesDenseSoAData",
    "cpp/tests/slot_lifecycle_tests.cpp::InternalIdDefragmentation",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const defragAtStep85 = Boolean(params.defragAtStep85 ?? true);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Static floor (id 1)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      y: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution: 0.2,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    // 8 heterogeneous dynamic bodies (ids 10..17) with distinct masses and initial X positions
    const expectedMasses: Record<number, number> = {};
    for (let i = 0; i < 8; i++) {
      const id = 10 + i;
      const x = -5.25 + i * 1.5;
      const mass = 1.0 + i * 0.75;
      expectedMasses[id] = mass;

      if (i % 4 === 0) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y: 2.0 + i * 0.15,
          z: 0,
          shape: SHAPES.BOX,
          width: 0.9,
          height: 0.9,
          depth: 0.9,
          mass,
          restitution: 0.2,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "box", size: [0.9, 0.9, 0.9], colorIndex: i % 3 });
      } else if (i % 4 === 1) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y: 2.0 + i * 0.15,
          z: 0,
          shape: SHAPES.SPHERE,
          radius: 0.48,
          mass,
          restitution: 0.2,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.48, colorIndex: i % 3 });
      } else if (i % 4 === 2) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y: 2.0 + i * 0.15,
          z: 0,
          shape: SHAPES.CAPSULE,
          radius: 0.35,
          halfHeight: 0.45,
          mass,
          restitution: 0.2,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "capsule", radius: 0.35, halfHeight: 0.45, colorIndex: i % 3 });
      } else {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y: 2.0 + i * 0.15,
          z: 0,
          shape: SHAPES.CYLINDER,
          radius: 0.42,
          halfHeight: 0.5,
          mass,
          restitution: 0.2,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "cylinder", radius: 0.42, halfHeight: 0.5, colorIndex: i % 3 });
      }
    }

    // Schedule middle-slot removals at steps 20, 45, 70
    ctx.scheduleScenarioAction({ step: 20, type: "removeBody", payload: { bodyId: 11 } });
    ctx.scheduleScenarioAction({ step: 45, type: "removeBody", payload: { bodyId: 13 } });
    ctx.scheduleScenarioAction({ step: 70, type: "removeBody", payload: { bodyId: 15 } });
    if (defragAtStep85) {
      ctx.scheduleScenarioAction({ step: 85, type: "defragIds", payload: {} });
    }

    ctx.setMeta("expectedMasses", expectedMasses);
  },

  applyAction(ctx, action): void {
    if (action.type === "defragIds") {
      ctx.world.defragmentInternalIds();
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const expectedMasses = ctx.getMeta<Record<number, number>>("expectedMasses") ?? {};

    const bodyCount = world.getBodyCount();
    const seenSlots = new Set<number>();
    let maxSlot = -1;
    let maxMassErr = 0;
    let identityMismatches = 0;

    world.iterateBodies((b) => {
      seenSlots.add(b.index);
      if (b.index > maxSlot) maxSlot = b.index;
      if (b.id !== undefined && b.id in expectedMasses) {
        const err = Math.abs(b.mass - expectedMasses[b.id]);
        if (err > maxMassErr) maxMassErr = err;
      }
      if (b.id !== undefined && world.getBodyById(b.id) !== b) {
        identityMismatches++;
      }
    });

    const slotsContiguous =
      seenSlots.size === bodyCount && maxSlot === bodyCount - 1 ? 1 : 0;

    return {
      bodyCount,
      slotsContiguous,
      maxMassErr,
      identityMismatches,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 100) {
      const survivors = [10, 12, 14, 16, 17];
      const removed = [11, 13, 15];
      const allSurvivorsPresent = survivors.every((id) =>
        Boolean(ctx.world.getBodyById(id)),
      );
      const allRemovedGone = removed.every((id) => !ctx.world.getBodyById(id));

      results.push({
        id: "contiguous-soa-slots",
        label: "Dense SoA slots contiguous after swap-and-pop",
        passed:
          measurements.slotsContiguous === 1 &&
          measurements.bodyCount === 6 &&
          measurements.identityMismatches === 0,
        step,
        observed: measurements.bodyCount ?? 0,
        expected: "6 contiguous slots (floor + 5 survivors)",
      });
      results.push({
        id: "surviving-identities-and-masses",
        label: "Surviving stable IDs & masses intact",
        passed:
          allSurvivorsPresent &&
          allRemovedGone &&
          (measurements.maxMassErr ?? 1) < 1e-4,
        step,
        observed: measurements.maxMassErr ?? 1,
        expected: "< 1e-4 kg mass drift",
        unit: "kg",
      });
    }
    return results;
  },
};
