import { BUILD_METADATA } from "virtual:build-metadata";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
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
  type CombineRule,
  type DisclosedEngineSettings,
  type EngineTranslationSpec,
  type PhysicsEngineAdapter,
} from "./types.js";

type RapierModule = typeof RAPIER_NS;

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export const RAPIER3D_CAPABILITIES: Record<EngineCapability, CapabilityReport> = {
  "rigid-body-3d": {
    status: "supported",
    notes:
      "6-DOF rigid bodies in SI units (Y-up) via @dimforge/rapier3d-compat WASM.",
  },
  krb: {
    status: "unsupported",
    notes:
      "Rapier 3D does not implement Gearbox3D's analytic 3D Kinematic Restitution Balancing (KRB) energy tax.",
  },
  "joints-hinge": {
    status: "supported",
    notes: "Revolute impulse joint (JointData.revolute) with optional angle limits and motor.",
  },
  "joints-ball-socket": {
    status: "supported",
    notes: "Spherical impulse joint (JointData.spherical).",
  },
  "joints-distance": {
    status: "partial",
    notes:
      "Rapier JS exposes JointData.rope (unilateral max distance) and JointData.spring (soft bilateral), not a hard bilateral distance constraint.",
  },
  "joints-spring": {
    status: "supported",
    notes:
      "Soft bilateral spring joint (JointData.spring) using stiffness k and damping c translated from (frequencyHz, dampingRatio) via reduced mass.",
  },
  "joints-slider": {
    status: "supported",
    notes: "Prismatic impulse joint (JointData.prismatic) with optional translation limits and motor.",
  },
  "joints-gear": {
    status: "unsupported",
    notes: "Rapier 3D JS does not expose a native gear transmission joint.",
  },
  "shape-convex-hull": {
    status: "supported",
    notes: "Convex polyhedron collider via ColliderDesc.convexHull.",
  },
  "shape-triangle-mesh": {
    status: "supported",
    notes: "Static triangle mesh collider via ColliderDesc.trimesh(vertices, indices).",
  },
  "shape-heightfield": {
    status: "supported",
    notes: "Heightfield collider via ColliderDesc.heightfield.",
  },
  buoyancy: {
    status: "unsupported",
    notes: "Rapier 3D does not include a built-in Archimedes buoyancy or hydrodynamic drag solver.",
  },
  aerodynamics: {
    status: "unsupported",
    notes: "Rapier 3D does not include a built-in 3D aerodynamic drag/lift or atmosphere grid solver.",
  },
  "spatial-queries": {
    status: "supported",
    notes:
      "BVH spatial queries via world.castRayAndGetNormal, world.collidersWithAabbIntersectingAabb, and world.intersectionsWithShape.",
  },
  "batch-queries": {
    status: "unsupported",
    notes: "Rapier 3D JS does not expose a zero-copy native batched spatial query API.",
  },
};

export const RAPIER3D_TRANSLATION: EngineTranslationSpec = {
  materialMixing:
    "Single isotropic friction coefficient (mapped from kFriction ?? sFriction ?? friction) and restitution with configurable CoefficientCombineRule (Average, Min, Multiply, Max).",
  massAndInertia:
    "SI units (kg, m, s), Y-up right-handed coordinates. Explicit mass via ColliderDesc.setMass computes analytic principal inertia; otherwise density is used.",
  sleeping:
    "Per-body RigidBodyDesc.setCanSleep(canSleep) flag; sleeping bodies wake on contact, impulse, or joint interaction.",
  joints:
    "Sequential-impulse TGS-soft solver with configurable integrationParameters.numSolverIterations and outer substeps; springs translate (f, ζ) to k = m_eff*(2πf)^2, c = 2*ζ*m_eff*(2πf).",
  queries:
    "Per-query WASM boundary calls: castRayAndGetNormal (exact raycast), collidersWithAabbIntersectingAabb (AABB overlap), and intersectionsWithShape(Ball) (radius query).",
  determinism:
    "Single-threaded (ST) WASM build only (@dimforge/rapier3d-compat); no SharedArrayBuffer multithreading.",
};

let cachedRapierPromise: Promise<{ mod: RapierModule; startupMs: number }> | null =
  null;

async function loadRapierSingleton(): Promise<{
  mod: RapierModule;
  startupMs: number;
}> {
  if (!cachedRapierPromise) {
    cachedRapierPromise = (async () => {
      const t0 = nowMs();
      const imported = await import("@dimforge/rapier3d-compat");
      const RAPIER = ((imported as unknown as { default?: RapierModule }).default ??
        imported) as RapierModule;
      await RAPIER.init();
      return { mod: RAPIER, startupMs: Math.max(0, nowMs() - t0) };
    })();
  }
  return cachedRapierPromise;
}

function quatFromUpToNormal(
  nx: number,
  ny: number,
  nz: number,
): { x: number; y: number; z: number; w: number } {
  const len = Math.hypot(nx, ny, nz) || 1;
  const x = nx / len;
  const y = ny / len;
  const z = nz / len;
  if (y > 0.999999) return { x: 0, y: 0, z: 0, w: 1 };
  if (y < -0.999999) return { x: 1, y: 0, z: 0, w: 0 };
  // cross((0,1,0), (x,y,z)) = (z, 0, -x)
  const cx = z;
  const cy = 0;
  const cz = -x;
  const w = 1 + y;
  const qLen = Math.hypot(cx, cy, cz, w) || 1;
  return { x: cx / qLen, y: cy / qLen, z: cz / qLen, w: w / qLen };
}

function worldToLocalPoint(
  bodyPos: { x: number; y: number; z: number },
  bodyQuat: { x: number; y: number; z: number; w: number },
  wp: [number, number, number],
): { x: number; y: number; z: number } {
  const dx = wp[0] - bodyPos.x;
  const dy = wp[1] - bodyPos.y;
  const dz = wp[2] - bodyPos.z;
  // Rotate by conjugate quaternion (-qx, -qy, -qz, qw)
  const qx = -bodyQuat.x;
  const qy = -bodyQuat.y;
  const qz = -bodyQuat.z;
  const qw = bodyQuat.w;
  const tx = 2 * (qy * dz - qz * dy);
  const ty = 2 * (qz * dx - qx * dz);
  const tz = 2 * (qx * dy - qy * dx);
  return {
    x: dx + qw * tx + (qy * tz - qz * ty),
    y: dy + qw * ty + (qz * tx - qx * tz),
    z: dz + qw * tz + (qx * ty - qy * tx),
  };
}

function worldToLocalDir(
  bodyQuat: { x: number; y: number; z: number; w: number },
  wd: [number, number, number],
): { x: number; y: number; z: number } {
  return worldToLocalPoint({ x: 0, y: 0, z: 0 }, bodyQuat, wd);
}

function toRapierCombineRule(
  RAPIER: RapierModule,
  rule?: CombineRule,
): RAPIER_NS.CoefficientCombineRule | undefined {
  if (!rule) return undefined;
  switch (rule) {
    case "average":
      return RAPIER.CoefficientCombineRule.Average;
    case "min":
      return RAPIER.CoefficientCombineRule.Min;
    case "multiply":
      return RAPIER.CoefficientCombineRule.Multiply;
    case "max":
      return RAPIER.CoefficientCombineRule.Max;
  }
}

class Rapier3DAdapterWorld implements AdapterWorld {
  private readonly adapterId = "rapier3d";
  private readonly RAPIER: RapierModule;
  private readonly world: RAPIER_NS.World;
  private readonly activeWorlds: Set<Rapier3DAdapterWorld>;
  private readonly bodiesByStableId = new Map<number, RAPIER_NS.RigidBody>();
  private readonly dynamicBodyIds = new Set<number>();
  private readonly colliderHandleToStableId = new Map<number, number>();
  private readonly disclosed: DisclosedEngineSettings;
  private readonly outerSubsteps: number;
  private readonly defaultAllowSleeping: boolean;
  private readonly defaultLinearDamping: number;
  private readonly defaultAngularDamping: number;
  private readonly defaultFrictionRule?: CombineRule;
  private readonly defaultRestitutionRule?: CombineRule;
  private readonly useEngineDefaults: boolean;
  private nextJointId = 1;
  private destroyed = false;

  constructor(
    RAPIER: RapierModule,
    world: RAPIER_NS.World,
    activeWorlds: Set<Rapier3DAdapterWorld>,
    disclosed: DisclosedEngineSettings,
    opts: {
      outerSubsteps: number;
      defaultAllowSleeping: boolean;
      defaultLinearDamping: number;
      defaultAngularDamping: number;
      defaultFrictionRule?: CombineRule;
      defaultRestitutionRule?: CombineRule;
      useEngineDefaults: boolean;
    },
  ) {
    this.RAPIER = RAPIER;
    this.world = world;
    this.activeWorlds = activeWorlds;
    this.disclosed = disclosed;
    this.outerSubsteps = opts.outerSubsteps;
    this.defaultAllowSleeping = opts.defaultAllowSleeping;
    this.defaultLinearDamping = opts.defaultLinearDamping;
    this.defaultAngularDamping = opts.defaultAngularDamping;
    this.defaultFrictionRule = opts.defaultFrictionRule;
    this.defaultRestitutionRule = opts.defaultRestitutionRule;
    this.useEngineDefaults = opts.useEngineDefaults;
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
        RAPIER3D_CAPABILITIES.buoyancy.notes,
      );
    }
    if (config.aerodynamics) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "aerodynamics",
        RAPIER3D_CAPABILITIES.aerodynamics.notes,
      );
    }

    const R = this.RAPIER;
    let rbDesc: RAPIER_NS.RigidBodyDesc;
    if (config.type === "fixed") {
      rbDesc = R.RigidBodyDesc.fixed();
    } else if (config.type === "kinematic") {
      rbDesc = R.RigidBodyDesc.kinematicPositionBased();
    } else {
      rbDesc = R.RigidBodyDesc.dynamic();
    }

    const pos = config.position ?? [0, 0, 0];
    let tx = pos[0];
    let ty = pos[1];
    let tz = pos[2];
    let quat: { x: number; y: number; z: number; w: number } = config.quaternion
      ? {
          x: config.quaternion[0],
          y: config.quaternion[1],
          z: config.quaternion[2],
          w: config.quaternion[3],
        }
      : { x: 0, y: 0, z: 0, w: 1 };

    let colDesc: RAPIER_NS.ColliderDesc | null = null;
    switch (config.shape) {
      case "box": {
        const s = config.size ?? [1, 1, 1];
        colDesc = R.ColliderDesc.cuboid(s[0] * 0.5, s[1] * 0.5, s[2] * 0.5);
        break;
      }
      case "sphere":
        colDesc = R.ColliderDesc.ball(config.radius ?? 0.5);
        break;
      case "capsule":
        colDesc = R.ColliderDesc.capsule(
          config.halfHeight ?? 0.5,
          config.radius ?? 0.5,
        );
        break;
      case "cylinder":
        colDesc = R.ColliderDesc.cylinder(
          config.halfHeight ?? 0.5,
          config.radius ?? 0.5,
        );
        break;
      case "plane": {
        const n = config.normal ?? [0, 1, 0];
        const nLen = Math.hypot(n[0], n[1], n[2]) || 1;
        const nx = n[0] / nLen;
        const ny = n[1] / nLen;
        const nz = n[2] / nLen;
        tx -= nx * 1.0;
        ty -= ny * 1.0;
        tz -= nz * 1.0;
        if (!config.quaternion) {
          quat = quatFromUpToNormal(nx, ny, nz);
        }
        colDesc = R.ColliderDesc.cuboid(100, 1, 100);
        this.addDifferenceOnce(
          "Rapier compat 0.21.0 has no infinite halfspace collider; plane translated to 200x2x200 static cuboid slab shifted -1m along normal.",
        );
        break;
      }
      case "convex-hull": {
        const verts =
          config.vertices instanceof Float32Array
            ? config.vertices
            : new Float32Array(config.vertices ?? []);
        colDesc = R.ColliderDesc.convexHull(verts);
        if (!colDesc) {
          throw new Error("Rapier ColliderDesc.convexHull returned null.");
        }
        break;
      }
      case "triangle-mesh": {
        const verts =
          config.vertices instanceof Float32Array
            ? config.vertices
            : new Float32Array(config.vertices ?? []);
        const idxs =
          config.indices instanceof Uint32Array
            ? config.indices
            : new Uint32Array(config.indices ?? []);
        colDesc = R.ColliderDesc.trimesh(
          verts,
          idxs,
          R.TriMeshFlags.FIX_INTERNAL_EDGES,
        );
        break;
      }
      case "heightfield": {
        const rows = config.rows ?? 2;
        const cols = config.cols ?? 2;
        const heights =
          config.heights instanceof Float32Array
            ? config.heights
            : new Float32Array(config.heights ?? []);
        colDesc = R.ColliderDesc.heightfield(
          Math.max(1, rows - 1),
          Math.max(1, cols - 1),
          heights,
          {
            x: Math.max(1, cols - 1) * (config.cellSizeX ?? 1),
            y: 1,
            z: Math.max(1, rows - 1) * (config.cellSizeZ ?? 1),
          },
        );
        break;
      }
    }

    rbDesc.setTranslation(tx, ty, tz);
    rbDesc.setRotation(quat);

    if (config.linearVelocity) {
      rbDesc.setLinvel(
        config.linearVelocity[0],
        config.linearVelocity[1],
        config.linearVelocity[2],
      );
    }
    if (config.angularVelocity) {
      rbDesc.setAngvel({
        x: config.angularVelocity[0],
        y: config.angularVelocity[1],
        z: config.angularVelocity[2],
      });
    }

    if (config.type === "dynamic") {
      const canSleep =
        config.canSleep !== undefined
          ? config.canSleep
          : this.defaultAllowSleeping;
      rbDesc.setCanSleep(canSleep);
      const linDamp = config.linearDamping ?? this.defaultLinearDamping;
      const angDamp = config.angularDamping ?? this.defaultAngularDamping;
      rbDesc.setLinearDamping(linDamp);
      rbDesc.setAngularDamping(angDamp);
      if (config.gravityScale !== undefined) {
        rbDesc.setGravityScale(config.gravityScale);
      }
    }

    if (
      config.sFriction !== undefined &&
      config.kFriction !== undefined &&
      Math.abs(config.sFriction - config.kFriction) > 1e-6
    ) {
      this.addDifferenceOnce(
        `Rapier uses a single isotropic friction coefficient; used kFriction (${config.kFriction}) rather than distinct sFriction (${config.sFriction}).`,
      );
    }

    const friction = config.kFriction ?? config.sFriction ?? config.friction;
    if (friction !== undefined) {
      colDesc.setFriction(friction);
    }
    if (config.restitution !== undefined) {
      colDesc.setRestitution(config.restitution);
    }
    if (!this.useEngineDefaults) {
      const fRule = toRapierCombineRule(
        R,
        config.frictionCombineRule ?? this.defaultFrictionRule,
      );
      if (fRule !== undefined) colDesc.setFrictionCombineRule(fRule);
      const rRule = toRapierCombineRule(
        R,
        config.restitutionCombineRule ?? this.defaultRestitutionRule,
      );
      if (rRule !== undefined) colDesc.setRestitutionCombineRule(rRule);
    }

    if (config.isSensor) {
      colDesc.setSensor(true);
    }

    if (config.type === "dynamic") {
      if (config.mass !== undefined) {
        colDesc.setMass(config.mass);
      } else if (config.density !== undefined) {
        colDesc.setDensity(config.density);
      }
    }

    const body = this.world.createRigidBody(rbDesc);
    const collider = this.world.createCollider(colDesc, body);
    this.bodiesByStableId.set(config.id, body);
    this.colliderHandleToStableId.set(collider.handle, config.id);
    if (config.type === "dynamic") {
      this.dynamicBodyIds.add(config.id);
    }
    return config.id;
  }

  removeBody(id: number): void {
    this.assertAlive();
    const body = this.bodiesByStableId.get(id);
    if (!body) return;
    const numCols = body.numColliders();
    for (let i = 0; i < numCols; i++) {
      const col = body.collider(i);
      this.colliderHandleToStableId.delete(col.handle);
    }
    this.world.removeRigidBody(body);
    this.bodiesByStableId.delete(id);
    this.dynamicBodyIds.delete(id);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    if (config.type === "gear") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-gear",
        RAPIER3D_CAPABILITIES["joints-gear"].notes,
      );
    }
    if (config.type === "distance") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-distance",
        RAPIER3D_CAPABILITIES["joints-distance"].notes,
      );
    }

    const bodyA =
      config.bodyAId !== undefined
        ? this.bodiesByStableId.get(config.bodyAId)
        : undefined;
    const bodyB =
      config.bodyBId !== undefined
        ? this.bodiesByStableId.get(config.bodyBId)
        : undefined;
    if (!bodyA || !bodyB) {
      throw new Error("Joint requires valid bodyAId and bodyBId.");
    }

    const posA = bodyA.translation();
    const rotA = bodyA.rotation();
    const posB = bodyB.translation();
    const rotB = bodyB.rotation();

    const anchorA = config.worldAnchor
      ? worldToLocalPoint(posA, rotA, config.worldAnchor)
      : config.anchorA
        ? { x: config.anchorA[0], y: config.anchorA[1], z: config.anchorA[2] }
        : { x: 0, y: 0, z: 0 };
    const anchorB = config.worldAnchor
      ? worldToLocalPoint(posB, rotB, config.worldAnchor)
      : config.anchorB
        ? { x: config.anchorB[0], y: config.anchorB[1], z: config.anchorB[2] }
        : { x: 0, y: 0, z: 0 };

    const R = this.RAPIER;
    let jointData: RAPIER_NS.JointData;
    switch (config.type) {
      case "hinge": {
        const axis = config.axisA
          ? { x: config.axisA[0], y: config.axisA[1], z: config.axisA[2] }
          : config.worldAxis
            ? worldToLocalDir(rotA, config.worldAxis)
            : { x: 0, y: 1, z: 0 };
        jointData = R.JointData.revolute(anchorA, anchorB, axis);
        if (
          config.enableLimit &&
          config.lowerAngle !== undefined &&
          config.upperAngle !== undefined
        ) {
          jointData.limitsEnabled = true;
          jointData.limits = [config.lowerAngle, config.upperAngle];
        }
        break;
      }
      case "ball-socket":
        jointData = R.JointData.spherical(anchorA, anchorB);
        break;
      case "slider": {
        const axis = config.axisA
          ? { x: config.axisA[0], y: config.axisA[1], z: config.axisA[2] }
          : config.worldAxis
            ? worldToLocalDir(rotA, config.worldAxis)
            : { x: 1, y: 0, z: 0 };
        jointData = R.JointData.prismatic(anchorA, anchorB, axis);
        if (
          config.enableLimit &&
          config.lowerTranslation !== undefined &&
          config.upperTranslation !== undefined
        ) {
          jointData.limitsEnabled = true;
          jointData.limits = [config.lowerTranslation, config.upperTranslation];
        }
        break;
      }
      case "spring": {
        const mA = bodyA.isDynamic() ? bodyA.mass() : 0;
        const mB = bodyB.isDynamic() ? bodyB.mass() : 0;
        const mEff =
          mA > 0 && mB > 0
            ? (mA * mB) / (mA + mB)
            : mA > 0
              ? mA
              : mB > 0
                ? mB
                : 1.0;

        let k: number;
        let c: number;
        if (config.stiffness !== undefined) {
          k = config.stiffness;
          c = config.damping ?? 0;
        } else {
          const f = config.frequencyHz ?? 5.0;
          const zeta = config.dampingRatio ?? 0.7;
          const omega = 2 * Math.PI * f;
          k = mEff * omega * omega;
          c = 2 * zeta * mEff * omega;
        }

        let restLen = config.length;
        if (restLen === undefined) {
          const dx = posB.x + anchorB.x - (posA.x + anchorA.x);
          const dy = posB.y + anchorB.y - (posA.y + anchorA.y);
          const dz = posB.z + anchorB.z - (posA.z + anchorA.z);
          restLen = Math.hypot(dx, dy, dz);
        }
        jointData = R.JointData.spring(restLen, k, c, anchorA, anchorB);
        break;
      }
    }

    const joint = this.world.createImpulseJoint(
      jointData,
      bodyA,
      bodyB,
      !(config.collideConnected ?? false),
    );
    if (config.type === "hinge" && config.enableMotor) {
      (joint as RAPIER_NS.RevoluteImpulseJoint).configureMotorVelocity(
        config.motorSpeed ?? 0,
        config.maxMotorTorque ?? 100,
      );
    } else if (config.type === "slider" && config.enableMotor) {
      (joint as RAPIER_NS.PrismaticImpulseJoint).configureMotorVelocity(
        config.motorSpeed ?? 0,
        config.maxMotorForce ?? 100,
      );
    }
    return config.id ?? this.nextJointId++;
  }

  setWater(_config: AdapterWaterConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "buoyancy",
      RAPIER3D_CAPABILITIES.buoyancy.notes,
    );
  }

  setAir(_config: AdapterAirConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "aerodynamics",
      RAPIER3D_CAPABILITIES.aerodynamics.notes,
    );
  }

  setGravity(x: number, y: number, z: number): void {
    this.assertAlive();
    this.world.gravity = { x, y, z };
    this.disclosed.gravity = [x, y, z];
  }

  step(): void {
    this.assertAlive();
    for (let s = 0; s < this.outerSubsteps; s++) {
      this.world.step();
    }
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    const t = b.translation();
    const r = b.rotation();
    return { x: t.x, y: t.y, z: t.z, qx: r.x, qy: r.y, qz: r.z, qw: r.w };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    const v = b.linvel();
    const w = b.angvel();
    return { vx: v.x, vy: v.y, vz: v.z, wx: w.x, wy: w.y, wz: w.z };
  }

  getBodyCount(): number {
    this.assertAlive();
    return this.bodiesByStableId.size;
  }

  getActiveBodyCount(): number {
    this.assertAlive();
    let active = 0;
    for (const id of this.dynamicBodyIds) {
      const b = this.bodiesByStableId.get(id);
      if (b && !b.isSleeping()) active++;
    }
    return active;
  }

  getSleepingBodyCount(): number {
    this.assertAlive();
    let sleeping = 0;
    for (const id of this.dynamicBodyIds) {
      const b = this.bodiesByStableId.get(id);
      if (b && b.isSleeping()) sleeping++;
    }
    return sleeping;
  }

  getBodyMassProperties(id: number): AdapterBodyMassProperties | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    if (!b.isDynamic()) {
      return { mass: 0, inertiaDiag: [0, 0, 0] };
    }
    const pi = b.principalInertia();
    return {
      mass: b.mass(),
      inertiaDiag: [pi.x, pi.y, pi.z],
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
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return null;
    const invLen = 1 / len;
    const dirX = dx * invLen;
    const dirY = dy * invLen;
    const dirZ = dz * invLen;
    const ray = new this.RAPIER.Ray(
      { x: x1, y: y1, z: z1 },
      { x: dirX, y: dirY, z: dirZ },
    );
    const hit = this.world.castRayAndGetNormal(ray, len, true);
    if (!hit) return null;
    const toi = hit.timeOfImpact;
    const bodyId = this.colliderHandleToStableId.get(hit.collider.handle);
    return {
      bodyId,
      fraction: toi * invLen,
      x: x1 + dirX * toi,
      y: y1 + dirY * toi,
      z: z1 + dirZ * toi,
      nx: hit.normal.x,
      ny: hit.normal.y,
      nz: hit.normal.z,
    };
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
    const seen = new Set<number>();
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const hx = Math.max(1e-5, (maxX - minX) * 0.5);
    const hy = Math.max(1e-5, (maxY - minY) * 0.5);
    const hz = Math.max(1e-5, (maxZ - minZ) * 0.5);
    this.world.collidersWithAabbIntersectingAabb(
      { x: cx, y: cy, z: cz },
      { x: hx, y: hy, z: hz },
      (collider) => {
        const id = this.colliderHandleToStableId.get(collider.handle);
        if (id !== undefined) seen.add(id);
        return true;
      },
    );
    return Array.from(seen);
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    this.assertAlive();
    const seen = new Set<number>();
    const shape = new this.RAPIER.Ball(Math.max(1e-5, radius));
    this.world.intersectionsWithShape(
      { x, y, z },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      (collider) => {
        const id = this.colliderHandleToStableId.get(collider.handle);
        if (id !== undefined) seen.add(id);
        return true;
      },
    );
    return Array.from(seen);
  }

  queryRadiusBatch(
    _queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][] {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "batch-queries",
      RAPIER3D_CAPABILITIES["batch-queries"].notes,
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
    return 0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.bodiesByStableId.clear();
    this.dynamicBodyIds.clear();
    this.colliderHandleToStableId.clear();
    this.world.free();
    this.activeWorlds.delete(this);
  }
}

export class Rapier3DAdapter implements PhysicsEngineAdapter {
  readonly id = "rapier3d" as const;
  readonly name = "Rapier 3D";
  readonly version = BUILD_METADATA.engines.rapier3d.version;
  readonly license = BUILD_METADATA.engines.rapier3d.license;
  readonly packageName = BUILD_METADATA.engines.rapier3d.packageName;
  readonly supportsMultithreading = false;
  readonly capabilities: Record<EngineCapability, CapabilityReport> = {
    ...RAPIER3D_CAPABILITIES,
  };
  readonly translation: EngineTranslationSpec = RAPIER3D_TRANSLATION;

  private rapier: RapierModule | null = null;
  private startupMs = 0;
  private readonly activeWorlds = new Set<Rapier3DAdapterWorld>();

  async init(
    opts: { mode?: "auto" | "st" | "mt" } = {},
  ): Promise<AdapterInitResult> {
    const iso = detectRuntimeIsolation();
    const workerAvailable = typeof Worker !== "undefined";
    if (!this.rapier) {
      const loaded = await loadRapierSingleton();
      this.rapier = loaded.mod;
      this.startupMs = loaded.startupMs;
    }
    const fallbackReason =
      opts.mode === "mt"
        ? "Rapier 3D compat WASM (@dimforge/rapier3d-compat) is single-threaded (ST only)."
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
    if (!this.rapier) {
      throw new Error(
        "Rapier3DAdapter is not initialized. Call await adapter.init() first.",
      );
    }
    if (config.hasKrb === true) {
      throw new UnsupportedCapabilityError(
        this.id,
        "krb",
        this.capabilities.krb.notes,
      );
    }

    const g: [number, number, number] = config.gravity ?? [0, -9.81, 0];
    const dt = config.dt ?? 1 / 60;
    const useDefaults = Boolean(config.useEngineDefaults);
    const world = new this.rapier.World({ x: g[0], y: g[1], z: g[2] });
    const ip = world.integrationParameters;

    let velocityIterations = ip.numSolverIterations;
    let outerSubsteps = 1;
    let allowSleeping = true;
    let linearDamping = 0;
    let angularDamping = 0;
    const differences: string[] = [];

    if (useDefaults) {
      ip.dt = dt;
    } else {
      if (config.velocityIterations !== undefined) {
        velocityIterations = Math.max(1, Math.trunc(config.velocityIterations));
        ip.numSolverIterations = velocityIterations;
      }
      if (config.positionIterations !== undefined) {
        differences.push(
          `Rapier TGS-soft integrates position stabilization inside numSolverIterations (${velocityIterations}) rather than separate positionIterations (${config.positionIterations}).`,
        );
      }
      const reqSubsteps = config.substeps ?? config.velocitySubSteps;
      if (reqSubsteps !== undefined) {
        outerSubsteps = Math.max(1, Math.trunc(reqSubsteps));
      }
      ip.dt = dt / outerSubsteps;
      if (config.allowSleeping !== undefined) {
        allowSleeping = config.allowSleeping;
      }
      if (config.linearDamping !== undefined) {
        linearDamping = config.linearDamping;
      }
      if (config.angularDamping !== undefined) {
        angularDamping = config.angularDamping;
      }
      if (config.restitutionVelocityThreshold !== undefined) {
        differences.push(
          "Rapier compat does not expose a configurable restitutionVelocityThreshold parameter.",
        );
      }
    }

    const frictionRule = useDefaults
      ? "average (Rapier default)"
      : config.frictionCombineRule ?? "average";
    const restitutionRule = useDefaults
      ? "average (Rapier default)"
      : config.restitutionCombineRule ?? "average";

    const disclosed: DisclosedEngineSettings = {
      engineId: "rapier3d",
      engineVersion: this.version,
      actualMode: "st",
      threads: 1,
      dt,
      gravity: [g[0], g[1], g[2]],
      velocityIterations,
      positionIterations: null,
      substeps: outerSubsteps,
      allowSleeping,
      linearDamping,
      angularDamping,
      restitutionVelocityThreshold: null,
      frictionCombineRule: frictionRule,
      restitutionCombineRule: restitutionRule,
      hasKrb: false,
      collisionMarginOrSlop: `normalizedAllowedLinearError=${ip.normalizedAllowedLinearError.toFixed(4)}m, normalizedPredictionDistance=${ip.normalizedPredictionDistance.toFixed(4)}m`,
      timingBoundary:
        outerSubsteps > 1
          ? `AdapterWorld.step() -> ${outerSubsteps}x Rapier World.step() at dt/${outerSubsteps} (zero render)`
          : "AdapterWorld.step() -> Rapier World.step() (single fixed dt step, zero render)",
      differencesFromRequested: differences,
    };

    const wrapped = new Rapier3DAdapterWorld(
      this.rapier,
      world,
      this.activeWorlds,
      disclosed,
      {
        outerSubsteps,
        defaultAllowSleeping: allowSleeping,
        defaultLinearDamping: linearDamping,
        defaultAngularDamping: angularDamping,
        defaultFrictionRule: config.frictionCombineRule,
        defaultRestitutionRule: config.restitutionCombineRule,
        useEngineDefaults: useDefaults,
      },
    );
    this.activeWorlds.add(wrapped);
    return wrapped;
  }

  getMemoryBytes(): number {
    return 0;
  }

  dispose(): void {
    for (const world of Array.from(this.activeWorlds)) {
      world.destroy();
    }
    this.activeWorlds.clear();
  }
}
