import type JoltTypes from "jolt-physics/wasm-compat";
import type { AdapterBodyConfig } from "../types.js";

type JoltModule = typeof JoltTypes;

export const LAYER_NON_MOVING = 0;
export const LAYER_MOVING = 1;

export interface JoltBodyContext {
  readonly Jolt: JoltModule;
  readonly bodyInterface: JoltTypes.BodyInterface;
  readonly defaultAllowSleeping: boolean;
  readonly defaultLinearDamping: number;
  readonly defaultAngularDamping: number;
  readonly bodyIdsByStableId: Map<number, JoltTypes.BodyID>;
  readonly stableIdByRawBodyId: Map<number, number>;
  readonly dynamicBodyIds: Set<number>;
  addDifferenceOnce(note: string): void;
}

export function createJoltBody(
  ctx: JoltBodyContext,
  config: AdapterBodyConfig,
): number {
  const J = ctx.Jolt;
  let shapeSettings: JoltTypes.ShapeSettings;
  let isConvexSettings = false;

  switch (config.shape) {
    case "box": {
      const s = config.size ?? [1, 1, 1];
      const half = new J.Vec3(s[0] * 0.5, s[1] * 0.5, s[2] * 0.5);
      const minHalf = Math.min(s[0], s[1], s[2]) * 0.5;
      const convexRadius = Math.min(0.05, minHalf * 0.25);
      shapeSettings = new J.BoxShapeSettings(half, convexRadius);
      J.destroy(half);
      isConvexSettings = true;
      break;
    }
    case "sphere": {
      shapeSettings = new J.SphereShapeSettings(config.radius ?? 0.5);
      isConvexSettings = true;
      break;
    }
    case "capsule": {
      shapeSettings = new J.CapsuleShapeSettings(
        config.halfHeight ?? 0.5,
        config.radius ?? 0.5,
      );
      isConvexSettings = true;
      break;
    }
    case "cylinder": {
      const hh = config.halfHeight ?? 0.5;
      const r = config.radius ?? 0.5;
      const convexRadius = Math.min(0.05, Math.min(hh, r) * 0.25);
      shapeSettings = new J.CylinderShapeSettings(hh, r, convexRadius);
      isConvexSettings = true;
      break;
    }
    case "plane": {
      const n = config.normal ?? [0, 1, 0];
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      const nVec = new J.Vec3(n[0] / len, n[1] / len, n[2] / len);
      const plane = new J.Plane(nVec, 0);
      shapeSettings = new J.PlaneShapeSettings(plane, undefined, 1000);
      J.destroy(plane);
      J.destroy(nVec);
      break;
    }
    case "convex-hull": {
      const ch = new J.ConvexHullShapeSettings();
      const verts = config.vertices ?? [];
      const pts = ch.mPoints;
      for (let i = 0; i + 2 < verts.length; i += 3) {
        const v = new J.Vec3(verts[i], verts[i + 1], verts[i + 2]);
        pts.push_back(v);
        J.destroy(v);
      }
      shapeSettings = ch;
      isConvexSettings = true;
      break;
    }
    case "triangle-mesh": {
      const verts = config.vertices ?? [];
      const idxs = config.indices ?? [];
      const triList = new J.TriangleList();
      const triCount = Math.floor(idxs.length / 3);
      triList.resize(triCount);
      for (let t = 0; t < triCount; t++) {
        const i0 = idxs[t * 3] * 3;
        const i1 = idxs[t * 3 + 1] * 3;
        const i2 = idxs[t * 3 + 2] * 3;
        const tri = triList.at(t);
        const v0 = tri.get_mV(0);
        v0.x = verts[i0];
        v0.y = verts[i0 + 1];
        v0.z = verts[i0 + 2];
        const v1 = tri.get_mV(1);
        v1.x = verts[i1];
        v1.y = verts[i1 + 1];
        v1.z = verts[i1 + 2];
        const v2 = tri.get_mV(2);
        v2.x = verts[i2];
        v2.y = verts[i2 + 1];
        v2.z = verts[i2 + 2];
      }
      const mats = new J.PhysicsMaterialList();
      shapeSettings = new J.MeshShapeSettings(triList, mats);
      J.destroy(triList);
      J.destroy(mats);
      break;
    }
    case "heightfield": {
      const rows = config.rows ?? 2;
      const cols = config.cols ?? 2;
      const n = Math.max(2, Math.min(rows, cols));
      const hf = new J.HeightFieldShapeSettings();
      const offset = new J.Vec3(
        -((n - 1) * (config.cellSizeX ?? 1)) * 0.5,
        0,
        -((n - 1) * (config.cellSizeZ ?? 1)) * 0.5,
      );
      const scale = new J.Vec3(
        config.cellSizeX ?? 1,
        1,
        config.cellSizeZ ?? 1,
      );
      hf.mOffset = offset;
      hf.mScale = scale;
      hf.mSampleCount = n;
      const heights = config.heights ?? [];
      hf.mHeightSamples.reserve(n * n);
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          hf.mHeightSamples.push_back(heights[r * cols + c] ?? 0);
        }
      }
      J.destroy(offset);
      J.destroy(scale);
      shapeSettings = hf;
      break;
    }
  }

  if (
    isConvexSettings &&
    config.type === "dynamic" &&
    config.mass === undefined &&
    config.density !== undefined
  ) {
    (shapeSettings as JoltTypes.ConvexShapeSettings).mDensity = config.density;
  }

  const shapeResult = shapeSettings.Create();
  if (shapeResult.HasError()) {
    const errMsg = shapeResult.GetError().c_str();
    J.destroy(shapeSettings);
    throw new Error(`Jolt shape creation failed (${config.shape}): ${errMsg}`);
  }
  const shape = shapeResult.Get();

  const pos = config.position ?? [0, 0, 0];
  const rPos = new J.RVec3(pos[0], pos[1], pos[2]);
  const q = config.quaternion ?? [0, 0, 0, 1];
  const rQuat = new J.Quat(q[0], q[1], q[2], q[3]);
  const motionType =
    config.type === "fixed"
      ? J.EMotionType_Static
      : config.type === "kinematic"
        ? J.EMotionType_Kinematic
        : J.EMotionType_Dynamic;
  const layer = config.type === "fixed" ? LAYER_NON_MOVING : LAYER_MOVING;

  const bcs = new J.BodyCreationSettings(
    shape,
    rPos,
    rQuat,
    motionType,
    layer,
  );

  if (
    config.sFriction !== undefined &&
    config.kFriction !== undefined &&
    Math.abs(config.sFriction - config.kFriction) > 1e-6
  ) {
    ctx.addDifferenceOnce(
      `Jolt uses a single isotropic friction coefficient; used kFriction (${config.kFriction}) rather than distinct sFriction (${config.sFriction}).`,
    );
  }

  const friction = config.kFriction ?? config.sFriction ?? config.friction;
  if (friction !== undefined) {
    bcs.mFriction = friction;
  }
  if (config.restitution !== undefined) {
    bcs.mRestitution = config.restitution;
  }
  if (config.isSensor) {
    bcs.mIsSensor = true;
  }

  if (config.type === "dynamic") {
    bcs.mAllowSleeping =
      config.canSleep !== undefined
        ? config.canSleep
        : ctx.defaultAllowSleeping;
    bcs.mLinearDamping = config.linearDamping ?? ctx.defaultLinearDamping;
    bcs.mAngularDamping = config.angularDamping ?? ctx.defaultAngularDamping;
    if (config.gravityScale !== undefined) {
      bcs.mGravityFactor = config.gravityScale;
    }
    if (config.mass !== undefined) {
      bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      bcs.mMassPropertiesOverride.mMass = config.mass;
    }
    if (config.linearVelocity) {
      const lv = new J.Vec3(
        config.linearVelocity[0],
        config.linearVelocity[1],
        config.linearVelocity[2],
      );
      bcs.mLinearVelocity = lv;
      J.destroy(lv);
    }
    if (config.angularVelocity) {
      const av = new J.Vec3(
        config.angularVelocity[0],
        config.angularVelocity[1],
        config.angularVelocity[2],
      );
      bcs.mAngularVelocity = av;
      J.destroy(av);
    }
  }

  if (
    config.frictionCombineRule &&
    config.frictionCombineRule !== "multiply"
  ) {
    ctx.addDifferenceOnce(
      `Jolt combines friction via sqrt(f1 * f2) rather than requested "${config.frictionCombineRule}".`,
    );
  }
  if (
    config.restitutionCombineRule &&
    config.restitutionCombineRule !== "max"
  ) {
    ctx.addDifferenceOnce(
      `Jolt combines restitution via max(e1, e2) rather than requested "${config.restitutionCombineRule}".`,
    );
  }

  const body = ctx.bodyInterface.CreateBody(bcs);
  J.destroy(bcs);
  J.destroy(rPos);
  J.destroy(rQuat);
  J.destroy(shapeSettings);

  if (!body) {
    throw new Error(`Jolt CreateBody returned null for body id=${config.id}`);
  }

  const bid = body.GetID();
  const bidCopy = new J.BodyID(bid.GetIndexAndSequenceNumber());
  ctx.bodyInterface.AddBody(
    bidCopy,
    config.type === "fixed"
      ? J.EActivation_DontActivate
      : J.EActivation_Activate,
  );

  ctx.bodyIdsByStableId.set(config.id, bidCopy);
  ctx.stableIdByRawBodyId.set(bidCopy.GetIndexAndSequenceNumber(), config.id);
  if (config.type === "dynamic") {
    ctx.dynamicBodyIds.add(config.id);
  }
  return config.id;
}

export function removeJoltBody(ctx: JoltBodyContext, id: number): void {
  const bid = ctx.bodyIdsByStableId.get(id);
  if (!bid) return;
  ctx.bodyInterface.RemoveBody(bid);
  ctx.bodyInterface.DestroyBody(bid);
  ctx.stableIdByRawBodyId.delete(bid.GetIndexAndSequenceNumber());
  ctx.Jolt.destroy(bid);
  ctx.bodyIdsByStableId.delete(id);
  ctx.dynamicBodyIds.delete(id);
}
