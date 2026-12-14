import { BUILD_METADATA } from "virtual:build-metadata";
import type JoltTypes from "jolt-physics/wasm-compat";
import { detectRuntimeIsolation } from "../runner/engine-loader.js";
import type { EngineCapability } from "../scenarios/types.js";
import {
  UnsupportedCapabilityError,
  type AdapterAirConfig,
  type AdapterBodyConfig,
  type AdapterBodyMassProperties,
  type AdapterBodyPose,
  type AdapterBodyVelocity,
  type AdapterInitResult,
  type AdapterJointConfig,
  type AdapterRaycastHit,
  type AdapterWaterConfig,
  type AdapterWorld,
  type AdapterWorldConfig,
  type CapabilityCheckResult,
  type CapabilityReport,
  type DisclosedEngineSettings,
  type EngineTranslationSpec,
  type PhysicsEngineAdapter,
} from "./types.js";

type JoltModule = typeof JoltTypes;

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export const JOLT_CAPABILITIES: Record<EngineCapability, CapabilityReport> = {
  "rigid-body-3d": {
    status: "supported",
    notes:
      "6-DOF rigid bodies in SI units (Y-up) via jolt-physics/wasm-compat (single-threaded WASM).",
  },
  krb: {
    status: "unsupported",
    notes:
      "Jolt Physics does not implement Gearbox3D's analytic 3D Kinematic Restitution Balancing (KRB) energy tax.",
  },
  "joints-hinge": {
    status: "supported",
    notes: "HingeConstraintSettings with angle limits and velocity motor.",
  },
  "joints-ball-socket": {
    status: "supported",
    notes: "PointConstraintSettings 3-DOF spherical constraint.",
  },
  "joints-distance": {
    status: "supported",
    notes: "DistanceConstraintSettings bilateral distance constraint.",
  },
  "joints-spring": {
    status: "supported",
    notes:
      "DistanceConstraintSettings with mLimitsSpringSettings supporting both FrequencyAndDamping and StiffnessAndDamping modes.",
  },
  "joints-slider": {
    status: "supported",
    notes: "SliderConstraintSettings 1-DOF prismatic constraint with limits and motor.",
  },
  "joints-gear": {
    status: "supported",
    notes: "GearConstraintSettings exposed in jolt-physics 1.1.2 IDL coupling two hinge constraints.",
  },
  "shape-convex-hull": {
    status: "supported",
    notes: "ConvexHullShapeSettings built from vertex point cloud.",
  },
  "shape-triangle-mesh": {
    status: "supported",
    notes: "Static MeshShapeSettings with active-edge contact handling.",
  },
  "shape-heightfield": {
    status: "supported",
    notes: "HeightFieldShapeSettings terrain mesh (requires square sample grid).",
  },
  buoyancy: {
    status: "unsupported",
    notes:
      "Jolt WASM adapter does not expose a world-level Archimedes buoyancy plane equivalent to Gearbox3D setWater().",
  },
  aerodynamics: {
    status: "unsupported",
    notes:
      "Jolt Physics does not include a built-in 3D aerodynamic drag/lift or atmosphere grid solver.",
  },
  "spatial-queries": {
    status: "supported",
    notes:
      "NarrowPhaseQuery.CastRay (CastRayClosestHitCollisionCollector) and NarrowPhaseQuery.CollideShape (CollideShapeAllHitCollisionCollector) for exact AABB/sphere overlaps.",
  },
  "batch-queries": {
    status: "unsupported",
    notes: "jolt-physics WASM does not expose a zero-copy native batched spatial query API.",
  },
};

export const JOLT_TRANSLATION: EngineTranslationSpec = {
  materialMixing:
    "Jolt combines friction via geometric mean sqrt(f1 * f2) and restitution via max(e1, e2); single isotropic friction per body.",
  massAndInertia:
    "SI units (kg, m, s), Y-up right-handed coordinates. Explicit mass uses EOverrideMassProperties_CalculateInertia; density sets ConvexShapeSettings.mDensity.",
  sleeping:
    "World PhysicsSettings.mAllowSleeping plus per-body BodyCreationSettings.mAllowSleeping; Jolt default linear/angular damping is 0.05 (explicitly zeroed in matched profiles).",
  joints:
    "Impulse solver with PhysicsSettings.mNumVelocitySteps (default 10), mNumPositionSteps (default 2), and JoltInterface.Step(dt, substeps); springs use mLimitsSpringSettings.",
  queries:
    "Per-query NarrowPhaseQuery.CastRay and NarrowPhaseQuery.CollideShape (BoxShape / SphereShape) with preallocated C++ collision collectors.",
  determinism:
    "Single-threaded (ST) jolt-physics/wasm-compat build; deterministic for identical initial state in ST mode. Every Emscripten wrapper object is explicitly freed via Jolt.destroy().",
};

const LAYER_NON_MOVING = 0;
const LAYER_MOVING = 1;

let cachedJoltPromise: Promise<{ mod: JoltModule; startupMs: number }> | null =
  null;

async function loadJoltSingleton(): Promise<{
  mod: JoltModule;
  startupMs: number;
}> {
  if (!cachedJoltPromise) {
    cachedJoltPromise = (async () => {
      const t0 = nowMs();
      const imported = await import("jolt-physics/wasm-compat");
      const initFn = (
        imported as unknown as { default: () => Promise<JoltModule> }
      ).default;
      const Jolt = await initFn();
      return { mod: Jolt, startupMs: Math.max(0, nowMs() - t0) };
    })();
  }
  return cachedJoltPromise;
}

function perpVector(
  ax: number,
  ay: number,
  az: number,
): [number, number, number] {
  const len = Math.hypot(ax, ay, az) || 1;
  const x = ax / len;
  const y = ay / len;
  const z = az / len;
  const ref: [number, number, number] =
    Math.abs(y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const px = y * ref[2] - z * ref[1];
  const py = z * ref[0] - x * ref[2];
  const pz = x * ref[1] - y * ref[0];
  const pLen = Math.hypot(px, py, pz) || 1;
  return [px / pLen, py / pLen, pz / pLen];
}

class JoltWasmAdapterWorld implements AdapterWorld {
  private readonly adapterId = "jolt";
  private readonly Jolt: JoltModule;
  private readonly joltInterface: JoltTypes.JoltInterface;
  private readonly physicsSystem: JoltTypes.PhysicsSystem;
  private readonly bodyInterface: JoltTypes.BodyInterface;
  private readonly activeWorlds: Set<JoltWasmAdapterWorld>;
  private readonly dt: number;
  private readonly substeps: number;
  private readonly defaultAllowSleeping: boolean;
  private readonly defaultLinearDamping: number;
  private readonly defaultAngularDamping: number;
  private readonly disclosed: DisclosedEngineSettings;

  private readonly bodyIdsByStableId = new Map<number, JoltTypes.BodyID>();
  private readonly stableIdByRawBodyId = new Map<number, number>();
  private readonly dynamicBodyIds = new Set<number>();
  private readonly constraintsByJointId = new Map<number, JoltTypes.Constraint>();
  private readonly hingeInfoByJointId = new Map<
    number,
    { constraint: JoltTypes.Constraint; bodyAId: number; bodyBId: number; axis: [number, number, number] }
  >();
  private readonly ownedConstraints: JoltTypes.Constraint[] = [];

  // Reusable query filters & collectors (destroyed on world.destroy())
  private readonly bpFilter: JoltTypes.BroadPhaseLayerFilter;
  private readonly objFilter: JoltTypes.ObjectLayerFilter;
  private readonly bodyFilter: JoltTypes.BodyFilter;
  private readonly shapeFilter: JoltTypes.ShapeFilter;
  private readonly raySettings: JoltTypes.RayCastSettings;
  private readonly rayCollector: JoltTypes.CastRayClosestHitCollisionCollector;
  private readonly collideSettings: JoltTypes.CollideShapeSettings;
  private readonly collideCollector: JoltTypes.CollideShapeAllHitCollisionCollector;
  private readonly unitScale: JoltTypes.Vec3;
  private readonly zeroOffset: JoltTypes.RVec3;

  private nextJointId = 1;
  private destroyed = false;

  constructor(
    Jolt: JoltModule,
    joltInterface: JoltTypes.JoltInterface,
    activeWorlds: Set<JoltWasmAdapterWorld>,
    disclosed: DisclosedEngineSettings,
  ) {
    this.Jolt = Jolt;
    this.joltInterface = joltInterface;
    this.physicsSystem = joltInterface.GetPhysicsSystem();
    this.bodyInterface = this.physicsSystem.GetBodyInterface();
    this.activeWorlds = activeWorlds;
    this.disclosed = disclosed;
    this.dt = disclosed.dt;
    this.substeps = disclosed.substeps;
    this.defaultAllowSleeping = disclosed.allowSleeping;
    this.defaultLinearDamping = disclosed.linearDamping;
    this.defaultAngularDamping = disclosed.angularDamping;

    this.bpFilter = new Jolt.BroadPhaseLayerFilter();
    this.objFilter = new Jolt.ObjectLayerFilter();
    this.bodyFilter = new Jolt.BodyFilter();
    this.shapeFilter = new Jolt.ShapeFilter();
    this.raySettings = new Jolt.RayCastSettings();
    this.rayCollector = new Jolt.CastRayClosestHitCollisionCollector();
    this.collideSettings = new Jolt.CollideShapeSettings();
    this.collideCollector = new Jolt.CollideShapeAllHitCollisionCollector();
    this.unitScale = new Jolt.Vec3(1, 1, 1);
    this.zeroOffset = new Jolt.RVec3(0, 0, 0);
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error(`AdapterWorld (${this.adapterId}) has been destroyed.`);
    }
  }

  private addDifferenceOnce(note: string): void {
    if (!this.disclosed.differencesFromRequested.includes(note)) {
      this.disclosed.differencesFromRequested.push(note);
    }
  }

  createBody(config: AdapterBodyConfig): number {
    this.assertAlive();
    if (config.buoyancy) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "buoyancy",
        JOLT_CAPABILITIES.buoyancy.notes,
      );
    }
    if (config.aerodynamics) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "aerodynamics",
        JOLT_CAPABILITIES.aerodynamics.notes,
      );
    }

    const J = this.Jolt;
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
      this.addDifferenceOnce(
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
          : this.defaultAllowSleeping;
      bcs.mLinearDamping = config.linearDamping ?? this.defaultLinearDamping;
      bcs.mAngularDamping = config.angularDamping ?? this.defaultAngularDamping;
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
      this.addDifferenceOnce(
        `Jolt combines friction via sqrt(f1 * f2) rather than requested "${config.frictionCombineRule}".`,
      );
    }
    if (
      config.restitutionCombineRule &&
      config.restitutionCombineRule !== "max"
    ) {
      this.addDifferenceOnce(
        `Jolt combines restitution via max(e1, e2) rather than requested "${config.restitutionCombineRule}".`,
      );
    }

    const body = this.bodyInterface.CreateBody(bcs);
    J.destroy(bcs);
    J.destroy(rPos);
    J.destroy(rQuat);
    J.destroy(shapeSettings);

    if (!body) {
      throw new Error(`Jolt CreateBody returned null for body id=${config.id}`);
    }

    const bid = body.GetID();
    const bidCopy = new J.BodyID(bid.GetIndexAndSequenceNumber());
    this.bodyInterface.AddBody(
      bidCopy,
      config.type === "fixed"
        ? J.EActivation_DontActivate
        : J.EActivation_Activate,
    );

    this.bodyIdsByStableId.set(config.id, bidCopy);
    this.stableIdByRawBodyId.set(bidCopy.GetIndexAndSequenceNumber(), config.id);
    if (config.type === "dynamic") {
      this.dynamicBodyIds.add(config.id);
    }
    return config.id;
  }

  removeBody(id: number): void {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return;
    this.bodyInterface.RemoveBody(bid);
    this.bodyInterface.DestroyBody(bid);
    this.stableIdByRawBodyId.delete(bid.GetIndexAndSequenceNumber());
    this.Jolt.destroy(bid);
    this.bodyIdsByStableId.delete(id);
    this.dynamicBodyIds.delete(id);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    const J = this.Jolt;
    const jointId = config.id ?? this.nextJointId++;
    const lockIface = this.physicsSystem.GetBodyLockInterfaceNoLock();

    if (config.type === "gear") {
      const h1 =
        config.joint1Id !== undefined
          ? this.hingeInfoByJointId.get(config.joint1Id)
          : undefined;
      const h2 =
        config.joint2Id !== undefined
          ? this.hingeInfoByJointId.get(config.joint2Id)
          : undefined;
      if (!h1 || !h2) {
        throw new Error(
          "Jolt GearConstraint requires valid hinge joint1Id and joint2Id.",
        );
      }
      const b1Id = this.bodyIdsByStableId.get(h1.bodyBId);
      const b2Id = this.bodyIdsByStableId.get(h2.bodyBId);
      if (!b1Id || !b2Id) {
        throw new Error("Jolt GearConstraint could not resolve hinge bodies.");
      }
      const body1 = lockIface.TryGetBody(b1Id);
      const body2 = lockIface.TryGetBody(b2Id);
      const gs = new J.GearConstraintSettings();
      gs.mSpace = J.EConstraintSpace_LocalToBodyCOM;
      const a1 = new J.Vec3(h1.axis[0], h1.axis[1], h1.axis[2]);
      const a2 = new J.Vec3(h2.axis[0], h2.axis[1], h2.axis[2]);
      gs.mHingeAxis1 = a1;
      gs.mHingeAxis2 = a2;
      gs.mRatio = config.ratio ?? 1.0;
      const constraint = gs.Create(body1, body2);
      const gearConstraint = J.castObject(constraint, J.GearConstraint);
      gearConstraint.SetConstraints(h1.constraint, h2.constraint);
      this.physicsSystem.AddConstraint(constraint);
      this.ownedConstraints.push(constraint);
      this.constraintsByJointId.set(jointId, constraint);
      J.destroy(a1);
      J.destroy(a2);
      J.destroy(gs);
      return jointId;
    }

    const bidA =
      config.bodyAId !== undefined
        ? this.bodyIdsByStableId.get(config.bodyAId)
        : undefined;
    const bidB =
      config.bodyBId !== undefined
        ? this.bodyIdsByStableId.get(config.bodyBId)
        : undefined;
    if (!bidA || !bidB) {
      throw new Error("Joint requires valid bodyAId and bodyBId.");
    }
    const bodyA = lockIface.TryGetBody(bidA);
    const bodyB = lockIface.TryGetBody(bidB);

    const useWorld = Boolean(config.worldAnchor);
    const p1Coords: [number, number, number] = useWorld
      ? config.worldAnchor!
      : (config.anchorA ?? [0, 0, 0]);
    const p2Coords: [number, number, number] = useWorld
      ? config.worldAnchor!
      : (config.anchorB ?? [0, 0, 0]);

    let constraint: JoltTypes.Constraint;
    switch (config.type) {
      case "hinge": {
        const hs = new J.HingeConstraintSettings();
        hs.mSpace = useWorld
          ? J.EConstraintSpace_WorldSpace
          : J.EConstraintSpace_LocalToBodyCOM;
        const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
        const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
        const ax1Arr = config.worldAxis ?? config.axisA ?? [0, 1, 0];
        const ax2Arr = config.worldAxis ?? config.axisB ?? ax1Arr;
        const n1Arr = perpVector(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
        const n2Arr = perpVector(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
        const a1 = new J.Vec3(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
        const a2 = new J.Vec3(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
        const n1 = new J.Vec3(n1Arr[0], n1Arr[1], n1Arr[2]);
        const n2 = new J.Vec3(n2Arr[0], n2Arr[1], n2Arr[2]);
        hs.mPoint1 = p1;
        hs.mPoint2 = p2;
        hs.mHingeAxis1 = a1;
        hs.mHingeAxis2 = a2;
        hs.mNormalAxis1 = n1;
        hs.mNormalAxis2 = n2;
        if (config.enableLimit) {
          hs.mLimitsMin = config.lowerAngle ?? -Math.PI;
          hs.mLimitsMax = config.upperAngle ?? Math.PI;
        }
        constraint = hs.Create(bodyA, bodyB);
        if (config.enableMotor) {
          const hc = J.castObject(constraint, J.HingeConstraint);
          hc.SetMotorState(J.EMotorState_Velocity);
          hc.SetTargetAngularVelocity(config.motorSpeed ?? 0);
          if (config.maxMotorTorque !== undefined) {
            const ms = hc.GetMotorSettings();
            ms.mMinTorqueLimit = -Math.abs(config.maxMotorTorque);
            ms.mMaxTorqueLimit = Math.abs(config.maxMotorTorque);
          }
        }
        this.hingeInfoByJointId.set(jointId, {
          constraint,
          bodyAId: config.bodyAId!,
          bodyBId: config.bodyBId!,
          axis: [ax1Arr[0], ax1Arr[1], ax1Arr[2]],
        });
        J.destroy(p1);
        J.destroy(p2);
        J.destroy(a1);
        J.destroy(a2);
        J.destroy(n1);
        J.destroy(n2);
        J.destroy(hs);
        break;
      }
      case "ball-socket": {
        const ps = new J.PointConstraintSettings();
        ps.mSpace = useWorld
          ? J.EConstraintSpace_WorldSpace
          : J.EConstraintSpace_LocalToBodyCOM;
        const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
        const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
        ps.mPoint1 = p1;
        ps.mPoint2 = p2;
        constraint = ps.Create(bodyA, bodyB);
        J.destroy(p1);
        J.destroy(p2);
        J.destroy(ps);
        break;
      }
      case "distance":
      case "spring": {
        const ds = new J.DistanceConstraintSettings();
        ds.mSpace = useWorld
          ? J.EConstraintSpace_WorldSpace
          : J.EConstraintSpace_LocalToBodyCOM;
        const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
        const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
        ds.mPoint1 = p1;
        ds.mPoint2 = p2;
        let dist = config.length;
        if (dist === undefined) {
          const pa = bodyA.GetPosition();
          const pb = bodyB.GetPosition();
          dist = Math.hypot(
            pb.GetX() - pa.GetX(),
            pb.GetY() - pa.GetY(),
            pb.GetZ() - pa.GetZ(),
          );
        }
        ds.mMinDistance = dist;
        ds.mMaxDistance = dist;
        if (config.type === "spring") {
          const sp = ds.mLimitsSpringSettings;
          if (config.stiffness !== undefined) {
            sp.mMode = J.ESpringMode_StiffnessAndDamping;
            sp.mStiffness = config.stiffness;
            sp.mDamping = config.damping ?? 0;
          } else {
            sp.mMode = J.ESpringMode_FrequencyAndDamping;
            sp.mFrequency = config.frequencyHz ?? 5.0;
            sp.mDamping = config.dampingRatio ?? 0.7;
          }
        }
        constraint = ds.Create(bodyA, bodyB);
        J.destroy(p1);
        J.destroy(p2);
        J.destroy(ds);
        break;
      }
      case "slider": {
        const ss = new J.SliderConstraintSettings();
        ss.mSpace = useWorld
          ? J.EConstraintSpace_WorldSpace
          : J.EConstraintSpace_LocalToBodyCOM;
        const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
        const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
        const ax1Arr = config.worldAxis ?? config.axisA ?? [1, 0, 0];
        const ax2Arr = config.worldAxis ?? config.axisB ?? ax1Arr;
        const n1Arr = perpVector(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
        const n2Arr = perpVector(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
        const a1 = new J.Vec3(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
        const a2 = new J.Vec3(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
        const n1 = new J.Vec3(n1Arr[0], n1Arr[1], n1Arr[2]);
        const n2 = new J.Vec3(n2Arr[0], n2Arr[1], n2Arr[2]);
        ss.mPoint1 = p1;
        ss.mPoint2 = p2;
        ss.mSliderAxis1 = a1;
        ss.mSliderAxis2 = a2;
        ss.mNormalAxis1 = n1;
        ss.mNormalAxis2 = n2;
        if (config.enableLimit) {
          ss.mLimitsMin = config.lowerTranslation ?? -10;
          ss.mLimitsMax = config.upperTranslation ?? 10;
        }
        constraint = ss.Create(bodyA, bodyB);
        if (config.enableMotor) {
          const sc = J.castObject(constraint, J.SliderConstraint);
          sc.SetMotorState(J.EMotorState_Velocity);
          sc.SetTargetVelocity(config.motorSpeed ?? 0);
          if (config.maxMotorForce !== undefined) {
            const ms = sc.GetMotorSettings();
            ms.mMinForceLimit = -Math.abs(config.maxMotorForce);
            ms.mMaxForceLimit = Math.abs(config.maxMotorForce);
          }
        }
        J.destroy(p1);
        J.destroy(p2);
        J.destroy(a1);
        J.destroy(a2);
        J.destroy(n1);
        J.destroy(n2);
        J.destroy(ss);
        break;
      }
    }

    this.physicsSystem.AddConstraint(constraint);
    this.ownedConstraints.push(constraint);
    this.constraintsByJointId.set(jointId, constraint);
    return jointId;
  }

  setWater(_config: AdapterWaterConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "buoyancy",
      JOLT_CAPABILITIES.buoyancy.notes,
    );
  }

  setAir(_config: AdapterAirConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "aerodynamics",
      JOLT_CAPABILITIES.aerodynamics.notes,
    );
  }

  setGravity(x: number, y: number, z: number): void {
    this.assertAlive();
    const g = new this.Jolt.Vec3(x, y, z);
    this.physicsSystem.SetGravity(g);
    this.Jolt.destroy(g);
    this.disclosed.gravity = [x, y, z];
  }

  step(): void {
    this.assertAlive();
    this.joltInterface.Step(this.dt, this.substeps);
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    const p = body.GetPosition();
    const r = body.GetRotation();
    return {
      x: p.GetX(),
      y: p.GetY(),
      z: p.GetZ(),
      qx: r.GetX(),
      qy: r.GetY(),
      qz: r.GetZ(),
      qw: r.GetW(),
    };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    const v = body.GetLinearVelocity();
    const w = body.GetAngularVelocity();
    return {
      vx: v.GetX(),
      vy: v.GetY(),
      vz: v.GetZ(),
      wx: w.GetX(),
      wy: w.GetY(),
      wz: w.GetZ(),
    };
  }

  getBodyCount(): number {
    this.assertAlive();
    return this.bodyIdsByStableId.size;
  }

  getActiveBodyCount(): number {
    this.assertAlive();
    let active = 0;
    for (const id of this.dynamicBodyIds) {
      const bid = this.bodyIdsByStableId.get(id);
      if (bid && this.bodyInterface.IsActive(bid)) active++;
    }
    return active;
  }

  getSleepingBodyCount(): number {
    this.assertAlive();
    let sleeping = 0;
    for (const id of this.dynamicBodyIds) {
      const bid = this.bodyIdsByStableId.get(id);
      if (bid && !this.bodyInterface.IsActive(bid)) sleeping++;
    }
    return sleeping;
  }

  getBodyMassProperties(id: number): AdapterBodyMassProperties | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    if (!body.IsDynamic()) {
      return { mass: 0, inertiaDiag: [0, 0, 0] };
    }
    const mp = body.GetMotionProperties();
    const invM = mp.GetInverseMass();
    const invI = mp.GetInverseInertiaDiagonal();
    const p0 = invI.GetX() > 1e-8 ? 1 / invI.GetX() : 0;
    const p1 = invI.GetY() > 1e-8 ? 1 / invI.GetY() : 0;
    const p2 = invI.GetZ() > 1e-8 ? 1 / invI.GetZ() : 0;
    // Rotate Jolt's principal inertia diagonal back to body-local (X, Y, Z) axes via GetInertiaRotation()
    const iq = mp.GetInertiaRotation();
    const qx = iq.GetX();
    const qy = iq.GetY();
    const qz = iq.GetZ();
    const qw = iq.GetW();
    const r00 = 1 - 2 * (qy * qy + qz * qz);
    const r01 = 2 * (qx * qy - qz * qw);
    const r02 = 2 * (qx * qz + qy * qw);
    const r10 = 2 * (qx * qy + qz * qw);
    const r11 = 1 - 2 * (qx * qx + qz * qz);
    const r12 = 2 * (qy * qz - qx * qw);
    const r20 = 2 * (qx * qz - qy * qw);
    const r21 = 2 * (qy * qz + qx * qw);
    const r22 = 1 - 2 * (qx * qx + qy * qy);
    return {
      mass: invM > 1e-8 ? 1 / invM : 0,
      inertiaDiag: [
        r00 * r00 * p0 + r01 * r01 * p1 + r02 * r02 * p2,
        r10 * r10 * p0 + r11 * r11 * p1 + r12 * r12 * p2,
        r20 * r20 * p0 + r21 * r21 * p1 + r22 * r22 * p2,
      ],
    };
  }

  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): AdapterRaycastHit | null {
    this.assertAlive();
    const J = this.Jolt;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    if (dx * dx + dy * dy + dz * dz < 1e-18) return null;

    const origin = new J.RVec3(x1, y1, z1);
    const dir = new J.Vec3(dx, dy, dz);
    const ray = new J.RRayCast(origin, dir);
    this.rayCollector.Reset();

    const narrow = this.physicsSystem.GetNarrowPhaseQuery();
    narrow.CastRay(
      ray,
      this.raySettings,
      this.rayCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    let out: AdapterRaycastHit | null = null;
    if (this.rayCollector.HadHit()) {
      const hit = this.rayCollector.mHit;
      const fraction = hit.mFraction;
      const hx = x1 + dx * fraction;
      const hy = y1 + dy * fraction;
      const hz = z1 + dz * fraction;
      const hitBid = hit.mBodyID;
      const stableId = this.stableIdByRawBodyId.get(
        hitBid.GetIndexAndSequenceNumber(),
      );
      let nx = 0;
      let ny = 1;
      let nz = 0;
      const body = this.physicsSystem
        .GetBodyLockInterfaceNoLock()
        .TryGetBody(hitBid);
      if (body) {
        const hitPt = new J.RVec3(hx, hy, hz);
        const normal = body.GetWorldSpaceSurfaceNormal(hit.mSubShapeID2, hitPt);
        nx = normal.GetX();
        ny = normal.GetY();
        nz = normal.GetZ();
        J.destroy(hitPt);
      }
      out = {
        bodyId: stableId,
        fraction,
        x: hx,
        y: hy,
        z: hz,
        nx,
        ny,
        nz,
      };
    }

    J.destroy(ray);
    J.destroy(dir);
    J.destroy(origin);
    return out;
  }

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): number[] {
    this.assertAlive();
    const J = this.Jolt;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const hx = Math.max(1e-4, (maxX - minX) * 0.5);
    const hy = Math.max(1e-4, (maxY - minY) * 0.5);
    const hz = Math.max(1e-4, (maxZ - minZ) * 0.5);

    const halfExtents = new J.Vec3(hx, hy, hz);
    const boxShape = new J.BoxShape(halfExtents, 0);
    const center = new J.RVec3(cx, cy, cz);
    const transform = J.RMat44.prototype.sTranslation(center);

    this.collideCollector.Reset();
    this.physicsSystem.GetNarrowPhaseQuery().CollideShape(
      boxShape,
      this.unitScale,
      transform,
      this.collideSettings,
      this.zeroOffset,
      this.collideCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    const seen = new Set<number>();
    const hits = this.collideCollector.mHits;
    const count = hits.size();
    for (let i = 0; i < count; i++) {
      const h = hits.at(i);
      const id = this.stableIdByRawBodyId.get(
        h.mBodyID2.GetIndexAndSequenceNumber(),
      );
      if (id !== undefined) seen.add(id);
    }

    J.destroy(transform);
    J.destroy(center);
    J.destroy(boxShape);
    J.destroy(halfExtents);
    return Array.from(seen);
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    this.assertAlive();
    const J = this.Jolt;
    const sphereShape = new J.SphereShape(Math.max(1e-4, radius));
    const center = new J.RVec3(x, y, z);
    const transform = J.RMat44.prototype.sTranslation(center);

    this.collideCollector.Reset();
    this.physicsSystem.GetNarrowPhaseQuery().CollideShape(
      sphereShape,
      this.unitScale,
      transform,
      this.collideSettings,
      this.zeroOffset,
      this.collideCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    const seen = new Set<number>();
    const hits = this.collideCollector.mHits;
    const count = hits.size();
    for (let i = 0; i < count; i++) {
      const h = hits.at(i);
      const id = this.stableIdByRawBodyId.get(
        h.mBodyID2.GetIndexAndSequenceNumber(),
      );
      if (id !== undefined) seen.add(id);
    }

    J.destroy(transform);
    J.destroy(center);
    J.destroy(sphereShape);
    return Array.from(seen);
  }

  queryRadiusBatch(
    _queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][] {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "batch-queries",
      JOLT_CAPABILITIES["batch-queries"].notes,
    );
  }

  getEffectiveSettings(): DisclosedEngineSettings {
    this.assertAlive();
    return {
      ...this.disclosed,
      gravity: [...this.disclosed.gravity] as [number, number, number],
      differencesFromRequested: [...this.disclosed.differencesFromRequested],
    };
  }

  getMemoryUsage(): number {
    this.assertAlive();
    return this.Jolt.HEAPU8?.byteLength ?? 0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const J = this.Jolt;

    for (const c of this.ownedConstraints) {
      this.physicsSystem.RemoveConstraint(c);
    }
    this.ownedConstraints.length = 0;
    this.constraintsByJointId.clear();
    this.hingeInfoByJointId.clear();

    for (const bid of this.bodyIdsByStableId.values()) {
      this.bodyInterface.RemoveBody(bid);
      this.bodyInterface.DestroyBody(bid);
      J.destroy(bid);
    }
    this.bodyIdsByStableId.clear();
    this.stableIdByRawBodyId.clear();
    this.dynamicBodyIds.clear();

    J.destroy(this.bpFilter);
    J.destroy(this.objFilter);
    J.destroy(this.bodyFilter);
    J.destroy(this.shapeFilter);
    J.destroy(this.raySettings);
    J.destroy(this.rayCollector);
    J.destroy(this.collideSettings);
    J.destroy(this.collideCollector);
    J.destroy(this.unitScale);
    J.destroy(this.zeroOffset);

    J.destroy(this.joltInterface);
    this.activeWorlds.delete(this);
  }
}

export class JoltWasmAdapter implements PhysicsEngineAdapter {
  readonly id = "jolt" as const;
  readonly name = "Jolt WASM";
  readonly version = BUILD_METADATA.engines.jolt.version;
  readonly license = BUILD_METADATA.engines.jolt.license;
  readonly packageName = BUILD_METADATA.engines.jolt.packageName;
  readonly supportsMultithreading = false;
  readonly capabilities: Record<EngineCapability, CapabilityReport> = {
    ...JOLT_CAPABILITIES,
  };
  readonly translation: EngineTranslationSpec = JOLT_TRANSLATION;

  private jolt: JoltModule | null = null;
  private startupMs = 0;
  private readonly activeWorlds = new Set<JoltWasmAdapterWorld>();

  async init(
    opts: { mode?: "auto" | "st" | "mt" } = {},
  ): Promise<AdapterInitResult> {
    const iso = detectRuntimeIsolation();
    const workerAvailable = typeof Worker !== "undefined";
    if (!this.jolt) {
      const loaded = await loadJoltSingleton();
      this.jolt = loaded.mod;
      this.startupMs = loaded.startupMs;
    }
    const fallbackReason =
      opts.mode === "mt"
        ? "Jolt WASM compat build (jolt-physics/wasm-compat) is single-threaded (ST only)."
        : undefined;
    return {
      actualMode: "st",
      crossOriginIsolated: iso.crossOriginIsolated,
      workerAvailable,
      threads: 1,
      startupMs: this.startupMs,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  supports(required: EngineCapability[]): CapabilityCheckResult {
    const unsupported: Array<{ capability: EngineCapability; reason: string }> =
      [];
    for (const cap of required) {
      const report = this.capabilities[cap];
      if (!report || report.status === "unsupported") {
        unsupported.push({
          capability: cap,
          reason: report?.notes ?? "Unsupported capability.",
        });
      }
    }
    return { ok: unsupported.length === 0, unsupported };
  }

  createWorld(config: AdapterWorldConfig = {}): AdapterWorld {
    if (!this.jolt) {
      throw new Error(
        "JoltWasmAdapter is not initialized. Call await adapter.init() first.",
      );
    }
    if (config.hasKrb === true) {
      throw new UnsupportedCapabilityError(
        this.id,
        "krb",
        this.capabilities.krb.notes,
      );
    }

    const J = this.jolt;
    const settings = new J.JoltSettings();
    settings.mMaxBodies = 4096;
    settings.mMaxBodyPairs = 65536;
    settings.mMaxContactConstraints = 16384;

    const objectFilter = new J.ObjectLayerPairFilterTable(2);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

    const bpNonMoving = new J.BroadPhaseLayer(LAYER_NON_MOVING);
    const bpMoving = new J.BroadPhaseLayer(LAYER_MOVING);
    const bpInterface = new J.BroadPhaseLayerInterfaceTable(2, 2);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
    J.destroy(bpNonMoving);
    J.destroy(bpMoving);

    settings.mObjectLayerPairFilter = objectFilter;
    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectVsBroadPhaseLayerFilter =
      new J.ObjectVsBroadPhaseLayerFilterTable(bpInterface, 2, objectFilter, 2);

    const joltInterface = new J.JoltInterface(settings);
    J.destroy(settings);

    const ps = joltInterface.GetPhysicsSystem();
    const g: [number, number, number] = config.gravity ?? [0, -9.81, 0];
    const gVec = new J.Vec3(g[0], g[1], g[2]);
    ps.SetGravity(gVec);
    J.destroy(gVec);

    const dt = config.dt ?? 1 / 60;
    const useDefaults = Boolean(config.useEngineDefaults);
    const physSettings = ps.GetPhysicsSettings();

    let velocityIterations = physSettings.mNumVelocitySteps;
    let positionIterations = physSettings.mNumPositionSteps;
    let substeps = 1;
    let allowSleeping = physSettings.mAllowSleeping;
    let linearDamping = 0.05;
    let angularDamping = 0.05;
    let restitutionThreshold = physSettings.mMinVelocityForRestitution;
    const differences: string[] = [];

    if (!useDefaults) {
      if (config.velocityIterations !== undefined) {
        velocityIterations = Math.max(1, Math.trunc(config.velocityIterations));
        physSettings.mNumVelocitySteps = velocityIterations;
      }
      if (config.positionIterations !== undefined) {
        positionIterations = Math.max(1, Math.trunc(config.positionIterations));
        physSettings.mNumPositionSteps = positionIterations;
      }
      const reqSubsteps = config.substeps ?? config.velocitySubSteps;
      if (reqSubsteps !== undefined) {
        substeps = Math.max(1, Math.trunc(reqSubsteps));
      }
      if (config.allowSleeping !== undefined) {
        allowSleeping = config.allowSleeping;
        physSettings.mAllowSleeping = allowSleeping;
      }
      if (config.linearDamping !== undefined) {
        linearDamping = config.linearDamping;
      }
      if (config.angularDamping !== undefined) {
        angularDamping = config.angularDamping;
      }
      if (config.restitutionVelocityThreshold !== undefined) {
        restitutionThreshold = config.restitutionVelocityThreshold;
        physSettings.mMinVelocityForRestitution = restitutionThreshold;
      }
      if (
        config.frictionCombineRule &&
        config.frictionCombineRule !== "multiply"
      ) {
        differences.push(
          `Jolt combines friction via sqrt(f1 * f2) rather than requested "${config.frictionCombineRule}".`,
        );
      }
      if (
        config.restitutionCombineRule &&
        config.restitutionCombineRule !== "max"
      ) {
        differences.push(
          `Jolt combines restitution via max(e1, e2) rather than requested "${config.restitutionCombineRule}".`,
        );
      }
      ps.SetPhysicsSettings(physSettings);
    }

    const slop = physSettings.mPenetrationSlop;
    const specDist = physSettings.mSpeculativeContactDistance;

    const disclosed: DisclosedEngineSettings = {
      engineId: "jolt",
      engineVersion: this.version,
      actualMode: "st",
      threads: 1,
      dt,
      gravity: [g[0], g[1], g[2]],
      velocityIterations,
      positionIterations,
      substeps,
      allowSleeping,
      linearDamping,
      angularDamping,
      restitutionVelocityThreshold: restitutionThreshold,
      frictionCombineRule: "geometric-mean (sqrt(f1 * f2))",
      restitutionCombineRule: "max(e1, e2)",
      hasKrb: false,
      collisionMarginOrSlop: `mPenetrationSlop=${slop.toFixed(3)}m, mSpeculativeContactDistance=${specDist.toFixed(3)}m, boxConvexRadius<=0.05m`,
      timingBoundary: `AdapterWorld.step() -> JoltInterface.Step(dt, ${substeps}) (zero render)`,
      differencesFromRequested: differences,
    };

    const wrapped = new JoltWasmAdapterWorld(
      J,
      joltInterface,
      this.activeWorlds,
      disclosed,
    );
    this.activeWorlds.add(wrapped);
    return wrapped;
  }

  getMemoryBytes(): number {
    return this.jolt?.HEAPU8?.byteLength ?? 0;
  }

  dispose(): void {
    for (const world of Array.from(this.activeWorlds)) {
      world.destroy();
    }
    this.activeWorlds.clear();
  }
}
