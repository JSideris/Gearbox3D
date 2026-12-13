import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { HingeJoint, SliderJoint } from "../../../typescript/src/joints.js";
import type { World } from "../../../typescript/src/world.js";
import {
  detectRuntimeIsolation,
  loadBrowserEngine,
  loadNodeEngine,
  type LoadedEngineResult,
} from "../runner/engine-loader.js";
import type { EngineCapability } from "../scenarios/types.js";
import {
  UnsupportedCapabilityError,
  type AdapterAirConfig,
  type AdapterBodyConfig,
  type AdapterBodyPose,
  type AdapterBodyVelocity,
  type AdapterJointConfig,
  type AdapterRaycastHit,
  type AdapterWaterConfig,
  type AdapterWorld,
  type AdapterWorldConfig,
  type CapabilityCheckResult,
  type CapabilityReport,
  type EngineTranslationSpec,
  type PhysicsEngineAdapter,
} from "./types.js";

const DEFAULT_CAPABILITIES: Record<EngineCapability, CapabilityReport> = {
  "rigid-body-3d": {
    status: "supported",
    notes:
      "6-DOF rigid bodies in SI units (Y-up), SoA WASM layout with Highway 4-wide SIMD integration and persistent 4-point contact manifolds.",
  },
  krb: {
    status: "supported",
    notes:
      "3D Kinematic Restitution Balancing (world.setHasKrb) applies analytic linear + rotational energy tax on position-correction displacement.",
  },
  "joints-hinge": {
    status: "supported",
    notes:
      "3D revolute hinge joint with angle limits, motors, and unwrapped multi-turn angle tracking.",
  },
  "joints-ball-socket": {
    status: "supported",
    notes: "3-DOF spherical point-to-point ball-socket constraint.",
  },
  "joints-distance": {
    status: "supported",
    notes: "Rigid bilateral distance constraint with optional soft frequency/damping.",
  },
  "joints-spring": {
    status: "supported",
    notes:
      "CFM / Baumgarte+gamma velocity-space soft spring solved in interleaved PGS order (joints → contacts → soft springs).",
  },
  "joints-slider": {
    status: "supported",
    notes: "1-DOF prismatic slider joint with translation limits and motors.",
  },
  "joints-gear": {
    status: "supported",
    notes: "Couples two hinge or slider joints by a fixed transmission ratio.",
  },
  "shape-convex-hull": {
    status: "supported",
    notes:
      "Pooled convex hulls via ShapePool handle (world.createConvexHullShape), supporting indexless point clouds.",
  },
  "shape-triangle-mesh": {
    status: "supported",
    notes:
      "Static concave triangle meshes via ShapePool handle (world.createTriangleMeshShape) with BVH acceleration.",
  },
  "shape-heightfield": {
    status: "supported",
    notes:
      "Terrain heightfields via ShapePool handle (world.createHeightfieldShape) with analytic grid cell lookup.",
  },
  buoyancy: {
    status: "supported",
    notes:
      "Archimedes submerged volume + exact center-of-buoyancy torque + inertia-aware hydrodynamic drag (world.setWater / body.setBuoyancy).",
  },
  aerodynamics: {
    status: "supported",
    notes:
      "Uniform atmosphere or 3D AirGrid velocity/density field with automatic drag, drag panels, and lifting surfaces.",
  },
  "spatial-queries": {
    status: "supported",
    notes:
      "Zero-copy BVH spatial queries (queryAABB, queryRadius, raycast) reading shared WASM hit views.",
  },
  "batch-queries": {
    status: "supported",
    notes:
      "Zero-copy batched radius queries (world.queryRadiusBatch) via preallocated input/offset buffers.",
  },
};

const GEARBOX3D_TRANSLATION: EngineTranslationSpec = {
  materialMixing:
    "Static/kinetic Coulomb friction (sFriction, kFriction) and restitution per fixture; combined per contact manifold across 2 orthogonal tangent axes.",
  massAndInertia:
    "SI units (kg, m, s), Y-up right-handed coordinates. Explicit mass overrides density; analytic inertia tensor for primitives and convex hulls transformed via R I⁻¹ Rᵀ.",
  sleeping:
    "Per-body canSleep flag with motion threshold and sleepTimeRequired timer; contact/impulse/joint events wake sleeping islands.",
  joints:
    "Single-pass sequential-impulse PGS solver in interleaved order (joints → contacts → soft springs) with configurable velocityIterations and positionIterations.",
  queries:
    "Shared WASM typed-array query buffers returning stable user body IDs, hit point, outward surface normal, and ray fraction in [0, 1].",
  determinism:
    "Bit-deterministic across browser and Node in single-threaded (ST) mode on the same WASM binary; MT mode requires COOP/COEP SharedArrayBuffer isolation.",
};

function toVec3(v?: [number, number, number]): { x: number; y: number; z: number } | undefined {
  if (!v) return undefined;
  return { x: v[0], y: v[1], z: v[2] };
}

class Gearbox3DAdapterWorld implements AdapterWorld {
  private readonly adapterId: string;
  private readonly capabilities: Record<EngineCapability, CapabilityReport>;
  private readonly world: World;
  private readonly activeWorlds: Set<World>;
  private readonly ownedShapeHandles: number[] = [];
  private nextJointId = 1;
  private destroyed = false;

  constructor(
    adapterId: string,
    capabilities: Record<EngineCapability, CapabilityReport>,
    world: World,
    activeWorlds: Set<World>,
  ) {
    this.adapterId = adapterId;
    this.capabilities = capabilities;
    this.world = world;
    this.activeWorlds = activeWorlds;
  }

  private assertCapability(cap: EngineCapability): void {
    const report = this.capabilities[cap];
    if (!report || report.status === "unsupported") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        cap,
        report?.notes ?? "Capability not implemented by this adapter.",
      );
    }
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error(`AdapterWorld (${this.adapterId}) has been destroyed.`);
    }
  }

  createBody(config: AdapterBodyConfig): number {
    this.assertAlive();
    this.assertCapability("rigid-body-3d");
    if (config.buoyancy) this.assertCapability("buoyancy");
    if (config.aerodynamics) this.assertCapability("aerodynamics");

    const bodyType =
      config.type === "fixed"
        ? BODY_TYPES.FIXED_OBJECT
        : config.type === "kinematic"
          ? BODY_TYPES.KINEMATIC_OBJECT
          : BODY_TYPES.DYNAMIC_OBJECT;

    let shape: number;
    let shapeHandle: number | undefined;
    switch (config.shape) {
      case "box":
        shape = SHAPES.BOX;
        break;
      case "sphere":
        shape = SHAPES.SPHERE;
        break;
      case "plane":
        shape = SHAPES.PLANE;
        break;
      case "capsule":
        shape = SHAPES.CAPSULE;
        break;
      case "cylinder":
        shape = SHAPES.CYLINDER;
        break;
      case "convex-hull":
        this.assertCapability("shape-convex-hull");
        shape = SHAPES.CONVEX_HULL;
        shapeHandle = this.world.createConvexHullShape(
          config.vertices ?? [],
          config.indices,
        );
        if (shapeHandle >= 0) this.ownedShapeHandles.push(shapeHandle);
        break;
      case "triangle-mesh":
        this.assertCapability("shape-triangle-mesh");
        shape = SHAPES.TRIANGLE_MESH;
        shapeHandle = this.world.createTriangleMeshShape(
          config.vertices ?? [],
          config.indices ?? [],
        );
        if (shapeHandle >= 0) this.ownedShapeHandles.push(shapeHandle);
        break;
      case "heightfield":
        this.assertCapability("shape-heightfield");
        shape = SHAPES.HEIGHTFIELD;
        shapeHandle = this.world.createHeightfieldShape(
          config.rows ?? 2,
          config.cols ?? 2,
          config.cellSizeX ?? 1,
          config.cellSizeZ ?? 1,
          config.heights ?? [],
        );
        if (shapeHandle >= 0) this.ownedShapeHandles.push(shapeHandle);
        break;
    }

    const pos = config.position ?? [0, 0, 0];
    const quat = config.quaternion;
    const vel = config.linearVelocity;
    const angVel = config.angularVelocity;
    const size = config.size ?? [1, 1, 1];
    const normal = config.normal ?? [0, 1, 0];

    this.world.createBody({
      id: config.id,
      type: bodyType,
      shape,
      shapeHandle,
      x: pos[0],
      y: pos[1],
      z: pos[2],
      ...(quat
        ? { qx: quat[0], qy: quat[1], qz: quat[2], qw: quat[3] }
        : {}),
      ...(vel ? { vx: vel[0], vy: vel[1], vz: vel[2] } : {}),
      ...(angVel ? { wx: angVel[0], wy: angVel[1], wz: angVel[2] } : {}),
      width: size[0],
      height: size[1],
      depth: size[2],
      radius: config.radius ?? 0.5,
      halfHeight: config.halfHeight ?? 0.5,
      nx: normal[0],
      ny: normal[1],
      nz: normal[2],
      density: config.mass === undefined ? (config.density ?? 1.0) : undefined,
      mass: config.mass,
      restitution: config.restitution,
      sFriction: config.sFriction,
      kFriction: config.kFriction,
      canSleep: config.canSleep,
      isSensor: config.isSensor,
      buoyancy: config.buoyancy,
      aerodynamics: config.aerodynamics,
    });

    return config.id;
  }

  removeBody(id: number): void {
    this.assertAlive();
    const body = this.world.getBodyById(id);
    if (body) this.world.removeBody(body);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    const jointId = config.id ?? this.nextJointId++;

    if (config.type === "gear") {
      this.assertCapability("joints-gear");
      const j1 =
        config.joint1Id !== undefined
          ? this.world.getJointById(config.joint1Id)
          : undefined;
      const j2 =
        config.joint2Id !== undefined
          ? this.world.getJointById(config.joint2Id)
          : undefined;
      if (!j1 || !j2) {
        throw new Error("Gear joint requires valid joint1Id and joint2Id.");
      }
      this.world.createGearJoint(
        j1 as HingeJoint | SliderJoint,
        j2 as HingeJoint | SliderJoint,
        { id: jointId, ratio: config.ratio ?? 1.0 },
      );
      return jointId;
    }

    const bodyA =
      config.bodyAId !== undefined
        ? this.world.getBodyById(config.bodyAId)
        : undefined;
    const bodyB =
      config.bodyBId !== undefined
        ? this.world.getBodyById(config.bodyBId)
        : undefined;
    if (!bodyA || !bodyB) {
      throw new Error("Joint requires valid bodyAId and bodyBId.");
    }

    const common = {
      id: jointId,
      anchorA: toVec3(config.anchorA),
      anchorB: toVec3(config.anchorB),
      worldAnchor: toVec3(config.worldAnchor),
      axisA: toVec3(config.axisA),
      axisB: toVec3(config.axisB),
      worldAxis: toVec3(config.worldAxis),
      length: config.length,
      frequencyHz: config.frequencyHz,
      dampingRatio: config.dampingRatio,
      enableLimit: config.enableLimit,
      lowerAngle: config.lowerAngle,
      upperAngle: config.upperAngle,
      lowerTranslation: config.lowerTranslation,
      upperTranslation: config.upperTranslation,
      enableMotor: config.enableMotor,
      motorSpeed: config.motorSpeed,
      maxMotorTorque: config.maxMotorTorque,
      maxMotorForce: config.maxMotorForce,
    };

    switch (config.type) {
      case "hinge":
        this.assertCapability("joints-hinge");
        this.world.createHingeJoint(bodyA, bodyB, common);
        break;
      case "ball-socket":
        this.assertCapability("joints-ball-socket");
        this.world.createBallSocketJoint(bodyA, bodyB, common);
        break;
      case "distance":
        this.assertCapability("joints-distance");
        this.world.createDistanceJoint(bodyA, bodyB, common);
        break;
      case "spring":
        this.assertCapability("joints-spring");
        this.world.createSpringJoint(bodyA, bodyB, common);
        break;
      case "slider":
        this.assertCapability("joints-slider");
        this.world.createSliderJoint(bodyA, bodyB, common);
        break;
    }

    return jointId;
  }

  setWater(config: AdapterWaterConfig): void {
    this.assertAlive();
    this.assertCapability("buoyancy");
    this.world.setWater({
      surfacePoint: { x: 0, y: config.surfaceY, z: 0 },
      normal: toVec3(config.normal) ?? { x: 0, y: 1, z: 0 },
      density: config.density ?? 1000,
      drag: config.drag ?? true,
      velocity: toVec3(config.velocity) ?? { x: 0, y: 0, z: 0 },
    });
  }

  setAir(config: AdapterAirConfig): void {
    this.assertAlive();
    this.assertCapability("aerodynamics");
    this.world.setAir({
      density: config.density ?? 1.225,
      velocity: toVec3(config.velocity) ?? { x: 0, y: 0, z: 0 },
    });
  }

  setGravity(x: number, y: number, z: number): void {
    this.assertAlive();
    this.world.setGravity(x, y, z);
  }

  step(): void {
    this.assertAlive();
    this.world.step();
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const b = this.world.getBodyById(id);
    if (!b) return null;
    return {
      x: b.x,
      y: b.y,
      z: b.z,
      qx: b.qx,
      qy: b.qy,
      qz: b.qz,
      qw: b.qw,
    };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const b = this.world.getBodyById(id);
    if (!b) return null;
    return {
      vx: b.vx,
      vy: b.vy,
      vz: b.vz,
      wx: b.wx,
      wy: b.wy,
      wz: b.wz,
    };
  }

  getBodyCount(): number {
    this.assertAlive();
    return this.world.getBodyCount();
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
    this.assertCapability("spatial-queries");
    const hit = this.world.raycast(x1, y1, z1, x2, y2, z2);
    if (!hit) return null;
    return {
      bodyId: hit.body.id,
      fraction: hit.fraction,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      nx: hit.nx,
      ny: hit.ny,
      nz: hit.nz,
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
    this.assertCapability("spatial-queries");
    return this.world
      .queryAABB(minX, minY, minZ, maxX, maxY, maxZ)
      .map((b) => b.id ?? b.internalId);
  }

  queryRadiusBatch(
    queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][] {
    this.assertAlive();
    this.assertCapability("batch-queries");
    return this.world
      .queryRadiusBatch(queries)
      .map((hits) => hits.map((b) => b.id ?? b.internalId));
  }

  getMemoryUsage(): number {
    this.assertAlive();
    return this.world.getMemoryUsage();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const h of this.ownedShapeHandles) {
      this.world.releaseShape(h);
    }
    this.ownedShapeHandles.length = 0;
    this.world.destroy();
    this.activeWorlds.delete(this.world);
  }
}

export interface Gearbox3DAdapterOptions {
  engine?: Gearbox3D;
  loader?: (opts?: { mode?: "auto" | "st" | "mt" }) => Promise<LoadedEngineResult>;
  capabilityOverrides?: Partial<Record<EngineCapability, CapabilityReport>>;
}

export class Gearbox3DAdapter implements PhysicsEngineAdapter {
  readonly id = "gearbox3d";
  readonly name = "Gearbox3D";
  readonly version = "0.1.1";
  readonly license = "ISC";
  readonly capabilities: Record<EngineCapability, CapabilityReport>;
  readonly translation: EngineTranslationSpec = GEARBOX3D_TRANSLATION;

  private engine: Gearbox3D | null;
  private readonly loader?: (opts?: {
    mode?: "auto" | "st" | "mt";
  }) => Promise<LoadedEngineResult>;
  private readonly activeWorlds = new Set<World>();

  constructor(options: Gearbox3DAdapterOptions = {}) {
    this.engine = options.engine ?? null;
    this.loader = options.loader;
    this.capabilities = {
      ...DEFAULT_CAPABILITIES,
      ...(options.capabilityOverrides ?? {}),
    };
  }

  async init(
    opts: { mode?: "auto" | "st" | "mt" } = {},
  ): Promise<{ actualMode: "st" | "mt"; crossOriginIsolated: boolean }> {
    if (this.engine && this.engine.isInitialized) {
      const iso = detectRuntimeIsolation();
      return {
        actualMode: this.engine.mode,
        crossOriginIsolated: iso.crossOriginIsolated,
      };
    }

    if (this.loader) {
      const loaded = await this.loader(opts);
      this.engine = loaded.engine;
      return {
        actualMode: loaded.runtime.actualMode,
        crossOriginIsolated: loaded.runtime.crossOriginIsolated,
      };
    }

    const loaded =
      typeof window !== "undefined"
        ? await loadBrowserEngine({ mode: opts.mode })
        : await loadNodeEngine({ mode: "st" });
    this.engine = loaded.engine;
    return {
      actualMode: loaded.runtime.actualMode,
      crossOriginIsolated: loaded.runtime.crossOriginIsolated,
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
    return {
      ok: unsupported.length === 0,
      unsupported,
    };
  }

  createWorld(config: AdapterWorldConfig = {}): AdapterWorld {
    if (!this.engine || !this.engine.isInitialized) {
      throw new Error(
        "Gearbox3DAdapter is not initialized. Call await adapter.init() first.",
      );
    }
    const capCheck = this.supports(["rigid-body-3d"]);
    if (!capCheck.ok) {
      throw new UnsupportedCapabilityError(
        this.id,
        "rigid-body-3d",
        capCheck.unsupported[0].reason,
      );
    }
    if (config.hasKrb !== undefined) {
      const krbReport = this.capabilities.krb;
      if (!krbReport || krbReport.status === "unsupported") {
        throw new UnsupportedCapabilityError(
          this.id,
          "krb",
          krbReport?.notes ?? "KRB not supported.",
        );
      }
    }

    const world = this.engine.createWorld();
    const g = config.gravity ?? [0, -9.81, 0];
    world.setGravity(g[0], g[1], g[2]);
    world.setTimeStep(config.dt ?? 1 / 60);
    if (config.velocityIterations !== undefined) {
      world.setVelocityIterations(config.velocityIterations);
    }
    if (config.positionIterations !== undefined) {
      world.setPositionIterations(config.positionIterations);
    }
    if (config.velocitySubSteps !== undefined) {
      world.setVelocitySubSteps(config.velocitySubSteps);
    }
    if (config.hasKrb !== undefined) {
      world.setHasKrb(config.hasKrb);
    }

    this.activeWorlds.add(world);
    return new Gearbox3DAdapterWorld(
      this.id,
      this.capabilities,
      world,
      this.activeWorlds,
    );
  }

  getMemoryBytes(): number {
    if (!this.engine || !this.engine.isInitialized) return 0;
    return this.engine.getWasmMemory();
  }

  dispose(): void {
    for (const world of Array.from(this.activeWorlds)) {
      world.destroy();
      this.activeWorlds.delete(world);
    }
  }
}
