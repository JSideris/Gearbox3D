import { BUILD_METADATA } from "virtual:build-metadata";
import type * as CANNON_NS from "cannon-es";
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

type CannonModule = typeof CANNON_NS;

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export const CANNON_CAPABILITIES: Record<EngineCapability, CapabilityReport> = {
  "rigid-body-3d": {
    status: "supported",
    notes:
      "6-DOF rigid bodies in SI units (Y-up) via pure-JavaScript cannon-es 0.20.0 ESM with GSSolver and SAPBroadphase.",
  },
  krb: {
    status: "unsupported",
    notes:
      "Cannon-es does not implement Gearbox3D's analytic 3D Kinematic Restitution Balancing (KRB) energy tax.",
  },
  "joints-hinge": {
    status: "supported",
    notes:
      "HingeConstraint revolute constraint with optional velocity motor (angle limits are not natively bounded).",
  },
  "joints-ball-socket": {
    status: "supported",
    notes: "PointToPointConstraint 3-DOF spherical constraint.",
  },
  "joints-distance": {
    status: "supported",
    notes: "DistanceConstraint bilateral distance constraint.",
  },
  "joints-spring": {
    status: "supported",
    notes:
      "Spring force generator applied before each solver substep using stiffness k and damping c translated from (frequencyHz, dampingRatio).",
  },
  "joints-slider": {
    status: "unsupported",
    notes:
      "Cannon-es does not provide a native 1-DOF prismatic slider constraint with translation limits and motors.",
  },
  "joints-gear": {
    status: "unsupported",
    notes: "Cannon-es does not provide a native gear transmission constraint.",
  },
  "shape-convex-hull": {
    status: "supported",
    notes:
      "ConvexPolyhedron shape constructed with outward-oriented CCW faces.",
  },
  "shape-triangle-mesh": {
    status: "supported",
    notes:
      "Static Trimesh shape (note: cannon-es narrowphase supports sphere/plane vs Trimesh only, not box vs Trimesh).",
  },
  "shape-heightfield": {
    status: "supported",
    notes:
      "Heightfield shape rotated -90° around X into Y-up world space with uniform elementSize grid.",
  },
  buoyancy: {
    status: "unsupported",
    notes:
      "Cannon-es does not include a built-in Archimedes buoyancy or hydrodynamic drag solver.",
  },
  aerodynamics: {
    status: "unsupported",
    notes:
      "Cannon-es does not include a built-in 3D aerodynamic drag/lift or atmosphere grid solver.",
  },
  "spatial-queries": {
    status: "supported",
    notes:
      "world.raycastClosest for segment raycasts plus AABB and sphere overlap traversal across world bodies.",
  },
  "batch-queries": {
    status: "unsupported",
    notes:
      "Cannon-es does not expose a zero-copy native batched spatial query API.",
  },
};

export const CANNON_TRANSLATION: EngineTranslationSpec = {
  materialMixing:
    "Single isotropic friction coefficient and restitution combined via cached Material + ContactMaterial pairs using the requested combine rule (default geometric mean friction / average restitution).",
  massAndInertia:
    "SI units (kg, m, s), Y-up right-handed coordinates. Explicit mass overrides volume*density; capsules are represented as compound sphere-cylinder-sphere shapes.",
  sleeping:
    "World allowSleep (default false) and per-body allowSleep flag; default body linearDamping=0.01, angularDamping=0.01 preserved in defaults profile and zeroed in matched profiles.",
  joints:
    "Gauss-Seidel GSSolver with configurable solver.iterations (default 10) and outer substeps; Spring force generators apply Hooke+damping forces prior to each substep.",
  queries:
    "Per-query JS calls: world.raycastClosest (exact raycast) plus body AABB and exact primitive-sphere overlap traversal for AABB and radius queries.",
  determinism:
    "Pure JavaScript ESM (zero WASM payload, single-threaded only); deterministic for identical initial state and fixed dt steps.",
};

let cachedCannonPromise: Promise<{ mod: CannonModule; startupMs: number }> | null =
  null;

async function loadCannonSingleton(): Promise<{
  mod: CannonModule;
  startupMs: number;
}> {
  if (!cachedCannonPromise) {
    cachedCannonPromise = (async () => {
      const t0 = nowMs();
      const mod = (await import("cannon-es")) as unknown as CannonModule;
      return { mod, startupMs: Math.max(0, nowMs() - t0) };
    })();
  }
  return cachedCannonPromise;
}

function combineCoefficients(
  a: number,
  b: number,
  rule: CombineRule,
): number {
  switch (rule) {
    case "min":
      return Math.min(a, b);
    case "max":
      return Math.max(a, b);
    case "multiply":
      return Math.sqrt(Math.max(0, a * b));
    case "average":
    default:
      return (a + b) * 0.5;
  }
}

function worldToLocalPoint(
  bodyPos: { x: number; y: number; z: number },
  bodyQuat: { x: number; y: number; z: number; w: number },
  wp: [number, number, number],
): { x: number; y: number; z: number } {
  const dx = wp[0] - bodyPos.x;
  const dy = wp[1] - bodyPos.y;
  const dz = wp[2] - bodyPos.z;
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

/**
 * Build outward-oriented triangular faces for a convex point cloud.
 * Deduplicates nearly-identical vertices and merges coplanar triangles cleanly.
 */
function buildConvexHullFaces(
  pts: Array<[number, number, number]>,
): { vertices: Array<[number, number, number]>; faces: number[][] } {
  const unique: Array<[number, number, number]> = [];
  for (const p of pts) {
    let dup = false;
    for (const q of unique) {
      if (
        Math.abs(p[0] - q[0]) < 1e-5 &&
        Math.abs(p[1] - q[1]) < 1e-5 &&
        Math.abs(p[2] - q[2]) < 1e-5
      ) {
        dup = true;
        break;
      }
    }
    if (!dup) unique.push(p);
  }

  const n = unique.length;
  if (n < 4) {
    return { vertices: unique, faces: [] };
  }

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of unique) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= n;
  cy /= n;
  cz /= n;

  const planes: Array<{ nx: number; ny: number; nz: number; d: number; indices: number[] }> =
    [];

  for (let i = 0; i < n; i++) {
    const a = unique[i];
    for (let j = i + 1; j < n; j++) {
      const b = unique[j];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      for (let k = j + 1; k < n; k++) {
        const c = unique[k];
        const acx = c[0] - a[0];
        const acy = c[1] - a[1];
        const acz = c[2] - a[2];
        let nx = aby * acz - abz * acy;
        let ny = abz * acx - abx * acz;
        let nz = abx * acy - aby * acx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-7) continue;
        nx /= len;
        ny /= len;
        nz /= len;

        // Orient outward away from interior centroid
        const dotC = nx * (cx - a[0]) + ny * (cy - a[1]) + nz * (cz - a[2]);
        if (dotC > 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const d = nx * a[0] + ny * a[1] + nz * a[2];

        let allInside = true;
        for (let m = 0; m < n; m++) {
          const p = unique[m];
          const dist = nx * p[0] + ny * p[1] + nz * p[2] - d;
          if (dist > 1e-4) {
            allInside = false;
            break;
          }
        }
        if (!allInside) continue;

        // Deduplicate coplanar plane
        let exists = false;
        for (const pl of planes) {
          if (
            pl.nx * nx + pl.ny * ny + pl.nz * nz > 0.9995 &&
            Math.abs(pl.d - d) < 1e-3
          ) {
            exists = true;
            break;
          }
        }
        if (exists) continue;

        // Collect all coplanar vertices on this face and sort CCW around normal
        const coplanar: number[] = [];
        for (let m = 0; m < n; m++) {
          const p = unique[m];
          if (Math.abs(nx * p[0] + ny * p[1] + nz * p[2] - d) <= 1e-4) {
            coplanar.push(m);
          }
        }
        if (coplanar.length < 3) continue;

        // Face center
        let fcx = 0;
        let fcy = 0;
        let fcz = 0;
        for (const idx of coplanar) {
          fcx += unique[idx][0];
          fcy += unique[idx][1];
          fcz += unique[idx][2];
        }
        fcx /= coplanar.length;
        fcy /= coplanar.length;
        fcz /= coplanar.length;

        // Orthonormal basis (u, v) in face plane
        const ref: [number, number, number] =
          Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        let ux = ref[1] * nz - ref[2] * ny;
        let uy = ref[2] * nx - ref[0] * nz;
        let uz = ref[0] * ny - ref[1] * nx;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        ux /= uLen;
        uy /= uLen;
        uz /= uLen;
        const vx = ny * uz - nz * uy;
        const vy = nz * ux - nx * uz;
        const vz = nx * uy - ny * ux;

        coplanar.sort((ia, ib) => {
          const pa = unique[ia];
          const pb = unique[ib];
          const angA = Math.atan2(
            (pa[0] - fcx) * vx + (pa[1] - fcy) * vy + (pa[2] - fcz) * vz,
            (pa[0] - fcx) * ux + (pa[1] - fcy) * uy + (pa[2] - fcz) * uz,
          );
          const angB = Math.atan2(
            (pb[0] - fcx) * vx + (pb[1] - fcy) * vy + (pb[2] - fcz) * vz,
            (pb[0] - fcx) * ux + (pb[1] - fcy) * uy + (pb[2] - fcz) * uz,
          );
          return angA - angB;
        });

        planes.push({ nx, ny, nz, d, indices: coplanar });
      }
    }
  }

  return {
    vertices: unique,
    faces: planes.map((p) => p.indices),
  };
}

interface BodyGeomMeta {
  shape: AdapterBodyConfig["shape"];
  radius?: number;
  halfHeight?: number;
  size?: [number, number, number];
}

class CannonEsAdapterWorld implements AdapterWorld {
  private readonly adapterId = "cannon-es";
  private readonly CANNON: CannonModule;
  private readonly world: CANNON_NS.World;
  private readonly activeWorlds: Set<CannonEsAdapterWorld>;
  private readonly bodiesByStableId = new Map<number, CANNON_NS.Body>();
  private readonly stableIdByCannonId = new Map<number, number>();
  private readonly geomMetaByStableId = new Map<number, BodyGeomMeta>();
  private readonly dynamicBodyIds = new Set<number>();
  private readonly springs: CANNON_NS.Spring[] = [];
  private readonly materialCache = new Map<
    string,
    { mat: CANNON_NS.Material; friction: number; restitution: number }
  >();
  private readonly disclosed: DisclosedEngineSettings;
  private readonly dt: number;
  private readonly outerSubsteps: number;
  private readonly defaultAllowSleeping: boolean;
  private readonly defaultLinearDamping: number;
  private readonly defaultAngularDamping: number;
  private readonly frictionCombineRule: CombineRule;
  private readonly restitutionCombineRule: CombineRule;
  private readonly useEngineDefaults: boolean;
  private nextJointId = 1;
  private destroyed = false;

  constructor(
    CANNON: CannonModule,
    world: CANNON_NS.World,
    activeWorlds: Set<CannonEsAdapterWorld>,
    disclosed: DisclosedEngineSettings,
    opts: {
      dt: number;
      outerSubsteps: number;
      defaultAllowSleeping: boolean;
      defaultLinearDamping: number;
      defaultAngularDamping: number;
      frictionCombineRule: CombineRule;
      restitutionCombineRule: CombineRule;
      useEngineDefaults: boolean;
    },
  ) {
    this.CANNON = CANNON;
    this.world = world;
    this.activeWorlds = activeWorlds;
    this.disclosed = disclosed;
    this.dt = opts.dt;
    this.outerSubsteps = opts.outerSubsteps;
    this.defaultAllowSleeping = opts.defaultAllowSleeping;
    this.defaultLinearDamping = opts.defaultLinearDamping;
    this.defaultAngularDamping = opts.defaultAngularDamping;
    this.frictionCombineRule = opts.frictionCombineRule;
    this.restitutionCombineRule = opts.restitutionCombineRule;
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

  private getOrCreateMaterial(
    friction: number,
    restitution: number,
    fRuleOverride?: CombineRule,
    rRuleOverride?: CombineRule,
  ): CANNON_NS.Material {
    const f = Math.max(0, friction);
    const e = Math.max(0, restitution);
    const key = `${f.toFixed(4)}|${e.toFixed(4)}`;
    const existing = this.materialCache.get(key);
    if (existing) return existing.mat;

    const mat = new this.CANNON.Material({
      friction: f,
      restitution: e,
    });
    const entry = { mat, friction: f, restitution: e };
    const fRule = fRuleOverride ?? this.frictionCombineRule;
    const rRule = rRuleOverride ?? this.restitutionCombineRule;

    // Register self-contact material + pair contact materials with all existing cached materials
    const allEntries = [...this.materialCache.values(), entry];
    for (const other of allEntries) {
      const cm = new this.CANNON.ContactMaterial(mat, other.mat, {
        friction: combineCoefficients(f, other.friction, fRule),
        restitution: combineCoefficients(e, other.restitution, rRule),
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
        frictionEquationStiffness: 1e7,
        frictionEquationRelaxation: 3,
      });
      this.world.addContactMaterial(cm);
    }

    this.materialCache.set(key, entry);
    return mat;
  }

  createBody(config: AdapterBodyConfig): number {
    this.assertAlive();
    if (config.buoyancy) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "buoyancy",
        CANNON_CAPABILITIES.buoyancy.notes,
      );
    }
    if (config.aerodynamics) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "aerodynamics",
        CANNON_CAPABILITIES.aerodynamics.notes,
      );
    }

    const C = this.CANNON;
    const pos = config.position ?? [0, 0, 0];
    const quat = config.quaternion ?? [0, 0, 0, 1];

    if (
      config.sFriction !== undefined &&
      config.kFriction !== undefined &&
      Math.abs(config.sFriction - config.kFriction) > 1e-6
    ) {
      this.addDifferenceOnce(
        `Cannon-es uses a single isotropic friction coefficient; used kFriction (${config.kFriction}) rather than distinct sFriction (${config.sFriction}).`,
      );
    }

    const friction = config.kFriction ?? config.sFriction ?? config.friction ?? 0.3;
    const restitution = config.restitution ?? 0.0;
    const mat = this.useEngineDefaults &&
      config.friction === undefined &&
      config.sFriction === undefined &&
      config.kFriction === undefined &&
      config.restitution === undefined
      ? this.world.defaultMaterial
      : this.getOrCreateMaterial(
          friction,
          restitution,
          config.frictionCombineRule,
          config.restitutionCombineRule,
        );

    const bodyType =
      config.type === "fixed"
        ? C.Body.STATIC
        : config.type === "kinematic"
          ? C.Body.KINEMATIC
          : C.Body.DYNAMIC;

    // Build shape(s) & compute volume for density fallback
    let primaryShape: CANNON_NS.Shape | null = null;
    let primaryOffset: CANNON_NS.Vec3 | undefined;
    let primaryOrientation: CANNON_NS.Quaternion | undefined;
    const extraShapes: Array<{
      shape: CANNON_NS.Shape;
      offset?: CANNON_NS.Vec3;
      orientation?: CANNON_NS.Quaternion;
    }> = [];
    let volume = 1.0;

    switch (config.shape) {
      case "box": {
        const s = config.size ?? [1, 1, 1];
        primaryShape = new C.Box(
          new C.Vec3(s[0] * 0.5, s[1] * 0.5, s[2] * 0.5),
        );
        volume = Math.max(1e-6, s[0] * s[1] * s[2]);
        break;
      }
      case "sphere": {
        const r = config.radius ?? 0.5;
        primaryShape = new C.Sphere(r);
        volume = (4 / 3) * Math.PI * r * r * r;
        break;
      }
      case "plane": {
        primaryShape = new C.Plane();
        const n = config.normal ?? [0, 1, 0];
        const len = Math.hypot(n[0], n[1], n[2]) || 1;
        const targetN = new C.Vec3(n[0] / len, n[1] / len, n[2] / len);
        const qAlign = new C.Quaternion();
        qAlign.setFromVectors(new C.Vec3(0, 0, 1), targetN);
        primaryOrientation = qAlign;
        volume = 1.0;
        break;
      }
      case "cylinder": {
        const r = config.radius ?? 0.5;
        const hh = config.halfHeight ?? 0.5;
        primaryShape = new C.Cylinder(r, r, hh * 2, 16);
        volume = Math.PI * r * r * (hh * 2);
        break;
      }
      case "capsule": {
        const r = config.radius ?? 0.5;
        const hh = config.halfHeight ?? 0.5;
        primaryShape = new C.Cylinder(r, r, hh * 2, 12);
        extraShapes.push({
          shape: new C.Sphere(r),
          offset: new C.Vec3(0, hh, 0),
        });
        extraShapes.push({
          shape: new C.Sphere(r),
          offset: new C.Vec3(0, -hh, 0),
        });
        volume = Math.PI * r * r * (hh * 2) + (4 / 3) * Math.PI * r * r * r;
        this.addDifferenceOnce(
          "Cannon-es has no native Capsule shape; capsule translated to compound Cylinder + 2 end-cap Spheres.",
        );
        break;
      }
      case "convex-hull": {
        const rawVerts = config.vertices ?? [];
        const pts: Array<[number, number, number]> = [];
        for (let i = 0; i + 2 < rawVerts.length; i += 3) {
          pts.push([rawVerts[i], rawVerts[i + 1], rawVerts[i + 2]]);
        }
        let hullVerts: CANNON_NS.Vec3[];
        let faces: number[][];
        if (config.indices && config.indices.length >= 3) {
          hullVerts = pts.map((p) => new C.Vec3(p[0], p[1], p[2]));
          faces = [];
          for (let i = 0; i + 2 < config.indices.length; i += 3) {
            faces.push([
              config.indices[i],
              config.indices[i + 1],
              config.indices[i + 2],
            ]);
          }
        } else {
          const built = buildConvexHullFaces(pts);
          hullVerts = built.vertices.map((p) => new C.Vec3(p[0], p[1], p[2]));
          faces = built.faces;
        }
        const cp = new C.ConvexPolyhedron({
          vertices: hullVerts,
          faces,
        });
        primaryShape = cp;
        volume = Math.max(1e-4, cp.volume() || 0.5);
        break;
      }
      case "triangle-mesh": {
        const rawVerts = Array.from(config.vertices ?? []);
        const rawIdxs = Array.from(config.indices ?? []);
        primaryShape = new C.Trimesh(rawVerts, rawIdxs);
        volume = 1.0;
        break;
      }
      case "heightfield": {
        const rows = Math.max(2, config.rows ?? 2);
        const cols = Math.max(2, config.cols ?? 2);
        const cellX = config.cellSizeX ?? 1;
        const cellZ = config.cellSizeZ ?? cellX;
        const heights = config.heights ?? [];
        if (Math.abs(cellX - cellZ) > 1e-5) {
          this.addDifferenceOnce(
            `Cannon-es Heightfield uses uniform elementSize=${cellX}; cellSizeZ=${cellZ} mapped to ${cellX}.`,
          );
        }
        const matrix: number[][] = [];
        for (let c = 0; c < cols; c++) {
          const colArr: number[] = [];
          for (let yi = 0; yi < rows; yi++) {
            const r = rows - 1 - yi;
            colArr.push(heights[r * cols + c] ?? 0);
          }
          matrix.push(colArr);
        }
        primaryShape = new C.Heightfield(matrix, { elementSize: cellX });
        primaryOffset = new C.Vec3(
          -((cols - 1) * cellX) * 0.5,
          0,
          ((rows - 1) * cellX) * 0.5,
        );
        const qHf = new C.Quaternion();
        qHf.setFromAxisAngle(new C.Vec3(1, 0, 0), -Math.PI / 2);
        primaryOrientation = qHf;
        volume = 1.0;
        break;
      }
    }

    const computedMass =
      config.type === "dynamic"
        ? config.mass !== undefined
          ? config.mass
          : Math.max(1e-4, volume * (config.density ?? 1000))
        : 0;

    const linDamp =
      config.type === "dynamic"
        ? (config.linearDamping ?? this.defaultLinearDamping)
        : 0;
    const angDamp =
      config.type === "dynamic"
        ? (config.angularDamping ?? this.defaultAngularDamping)
        : 0;

    const body = new C.Body({
      mass: computedMass,
      type: bodyType,
      material: mat,
      position: new C.Vec3(pos[0], pos[1], pos[2]),
      quaternion: new C.Quaternion(quat[0], quat[1], quat[2], quat[3]),
      linearDamping: linDamp,
      angularDamping: angDamp,
      allowSleep:
        config.type === "dynamic"
          ? (config.canSleep ?? this.defaultAllowSleeping)
          : false,
      collisionResponse: !config.isSensor,
      isTrigger: Boolean(config.isSensor),
    });

    if (primaryShape) {
      body.addShape(primaryShape, primaryOffset, primaryOrientation);
    }
    for (const extra of extraShapes) {
      body.addShape(extra.shape, extra.offset, extra.orientation);
    }

    if (config.linearVelocity) {
      body.velocity.set(
        config.linearVelocity[0],
        config.linearVelocity[1],
        config.linearVelocity[2],
      );
    }
    if (config.angularVelocity) {
      body.angularVelocity.set(
        config.angularVelocity[0],
        config.angularVelocity[1],
        config.angularVelocity[2],
      );
    }
    if (config.gravityScale !== undefined && config.gravityScale !== 1) {
      this.addDifferenceOnce(
        `Cannon-es Body has no per-body gravityScale; requested gravityScale=${config.gravityScale} uses world gravity.`,
      );
    }

    body.updateMassProperties();
    body.updateBoundingRadius();
    body.updateAABB();

    this.world.addBody(body);
    this.bodiesByStableId.set(config.id, body);
    this.stableIdByCannonId.set(body.id, config.id);
    this.geomMetaByStableId.set(config.id, {
      shape: config.shape,
      radius: config.radius,
      halfHeight: config.halfHeight,
      size: config.size,
    });
    if (config.type === "dynamic") {
      this.dynamicBodyIds.add(config.id);
    }
    return config.id;
  }

  removeBody(id: number): void {
    this.assertAlive();
    const body = this.bodiesByStableId.get(id);
    if (!body) return;
    this.world.removeBody(body);
    this.bodiesByStableId.delete(id);
    this.stableIdByCannonId.delete(body.id);
    this.geomMetaByStableId.delete(id);
    this.dynamicBodyIds.delete(id);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    if (config.type === "slider") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-slider",
        CANNON_CAPABILITIES["joints-slider"].notes,
      );
    }
    if (config.type === "gear") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-gear",
        CANNON_CAPABILITIES["joints-gear"].notes,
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

    const C = this.CANNON;
    const pA = bodyA.position;
    const qA = bodyA.quaternion;
    const pB = bodyB.position;
    const qB = bodyB.quaternion;

    const anchorA = config.worldAnchor
      ? worldToLocalPoint(pA, qA, config.worldAnchor)
      : config.anchorA
        ? { x: config.anchorA[0], y: config.anchorA[1], z: config.anchorA[2] }
        : { x: 0, y: 0, z: 0 };
    const anchorB = config.worldAnchor
      ? worldToLocalPoint(pB, qB, config.worldAnchor)
      : config.anchorB
        ? { x: config.anchorB[0], y: config.anchorB[1], z: config.anchorB[2] }
        : { x: 0, y: 0, z: 0 };

    const vA = new C.Vec3(anchorA.x, anchorA.y, anchorA.z);
    const vB = new C.Vec3(anchorB.x, anchorB.y, anchorB.z);

    switch (config.type) {
      case "hinge": {
        const axA = config.axisA
          ? new C.Vec3(config.axisA[0], config.axisA[1], config.axisA[2])
          : config.worldAxis
            ? (() => {
                const l = worldToLocalDir(qA, config.worldAxis);
                return new C.Vec3(l.x, l.y, l.z);
              })()
            : new C.Vec3(0, 1, 0);
        const axB = config.axisB
          ? new C.Vec3(config.axisB[0], config.axisB[1], config.axisB[2])
          : config.worldAxis
            ? (() => {
                const l = worldToLocalDir(qB, config.worldAxis);
                return new C.Vec3(l.x, l.y, l.z);
              })()
            : axA.clone();
        const hc = new C.HingeConstraint(bodyA, bodyB, {
          pivotA: vA,
          pivotB: vB,
          axisA: axA,
          axisB: axB,
          collideConnected: config.collideConnected ?? false,
        });
        if (config.enableMotor) {
          hc.enableMotor();
          hc.setMotorSpeed(config.motorSpeed ?? 0);
          hc.setMotorMaxForce(config.maxMotorTorque ?? 100);
        }
        if (config.enableLimit) {
          this.addDifferenceOnce(
            "Cannon-es HingeConstraint does not support native angular limits.",
          );
        }
        this.world.addConstraint(hc);
        break;
      }
      case "ball-socket": {
        const p2p = new C.PointToPointConstraint(bodyA, vA, bodyB, vB);
        p2p.collideConnected = config.collideConnected ?? false;
        this.world.addConstraint(p2p);
        break;
      }
      case "distance": {
        let dist = config.length;
        if (dist === undefined) {
          const wa = bodyA.pointToWorldFrame(vA);
          const wb = bodyB.pointToWorldFrame(vB);
          dist = wa.distanceTo(wb);
        }
        const dc = new C.DistanceConstraint(bodyA, bodyB, dist);
        dc.collideConnected = config.collideConnected ?? false;
        this.world.addConstraint(dc);
        break;
      }
      case "spring": {
        const mA = bodyA.type === C.Body.DYNAMIC ? bodyA.mass : 0;
        const mB = bodyB.type === C.Body.DYNAMIC ? bodyB.mass : 0;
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
          const wa = bodyA.pointToWorldFrame(vA);
          const wb = bodyB.pointToWorldFrame(vB);
          restLen = wa.distanceTo(wb);
        }

        const sp = new C.Spring(bodyA, bodyB, {
          restLength: restLen,
          stiffness: k,
          damping: c,
          localAnchorA: vA,
          localAnchorB: vB,
        });
        this.springs.push(sp);
        break;
      }
    }

    return config.id ?? this.nextJointId++;
  }

  setWater(_config: AdapterWaterConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "buoyancy",
      CANNON_CAPABILITIES.buoyancy.notes,
    );
  }

  setAir(_config: AdapterAirConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "aerodynamics",
      CANNON_CAPABILITIES.aerodynamics.notes,
    );
  }

  setGravity(x: number, y: number, z: number): void {
    this.assertAlive();
    this.world.gravity.set(x, y, z);
    this.disclosed.gravity = [x, y, z];
  }

  step(): void {
    this.assertAlive();
    const subDt = this.dt / this.outerSubsteps;
    for (let s = 0; s < this.outerSubsteps; s++) {
      for (let i = 0; i < this.springs.length; i++) {
        this.springs[i].applyForce();
      }
      this.world.step(subDt);
    }
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    return {
      x: b.position.x,
      y: b.position.y,
      z: b.position.z,
      qx: b.quaternion.x,
      qy: b.quaternion.y,
      qz: b.quaternion.z,
      qw: b.quaternion.w,
    };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    return {
      vx: b.velocity.x,
      vy: b.velocity.y,
      vz: b.velocity.z,
      wx: b.angularVelocity.x,
      wy: b.angularVelocity.y,
      wz: b.angularVelocity.z,
    };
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
      if (b && b.sleepState !== this.CANNON.Body.SLEEPING) active++;
    }
    return active;
  }

  getSleepingBodyCount(): number {
    this.assertAlive();
    let sleeping = 0;
    for (const id of this.dynamicBodyIds) {
      const b = this.bodiesByStableId.get(id);
      if (b && b.sleepState === this.CANNON.Body.SLEEPING) sleeping++;
    }
    return sleeping;
  }

  getBodyMassProperties(id: number): AdapterBodyMassProperties | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    if (b.type !== this.CANNON.Body.DYNAMIC) {
      return { mass: 0, inertiaDiag: [0, 0, 0] };
    }
    return {
      mass: b.mass,
      inertiaDiag: [b.inertia.x, b.inertia.y, b.inertia.z],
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

    const from = new this.CANNON.Vec3(x1, y1, z1);
    const to = new this.CANNON.Vec3(x2, y2, z2);
    const result = new this.CANNON.RaycastResult();
    const hit = this.world.raycastClosest(
      from,
      to,
      { skipBackfaces: false, checkCollisionResponse: false },
      result,
    );
    if (!hit || !result.hasHit || !result.body) return null;

    const stableId = this.stableIdByCannonId.get(result.body.id);
    return {
      bodyId: stableId,
      fraction: result.distance / len,
      x: result.hitPointWorld.x,
      y: result.hitPointWorld.y,
      z: result.hitPointWorld.z,
      nx: result.hitNormalWorld.x,
      ny: result.hitNormalWorld.y,
      nz: result.hitNormalWorld.z,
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
    const hits: number[] = [];
    for (const [stableId, body] of this.bodiesByStableId.entries()) {
      if (body.aabbNeedsUpdate) body.updateAABB();
      const lo = body.aabb.lowerBound;
      const hi = body.aabb.upperBound;
      if (
        lo.x <= maxX &&
        hi.x >= minX &&
        lo.y <= maxY &&
        hi.y >= minY &&
        lo.z <= maxZ &&
        hi.z >= minZ
      ) {
        hits.push(stableId);
      }
    }
    return hits;
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    this.assertAlive();
    const r = Math.max(0, radius);
    const minX = x - r;
    const minY = y - r;
    const minZ = z - r;
    const maxX = x + r;
    const maxY = y + r;
    const maxZ = z + r;
    const hits: number[] = [];

    for (const [stableId, body] of this.bodiesByStableId.entries()) {
      if (body.aabbNeedsUpdate) body.updateAABB();
      const lo = body.aabb.lowerBound;
      const hi = body.aabb.upperBound;
      if (
        lo.x > maxX ||
        hi.x < minX ||
        lo.y > maxY ||
        hi.y < minY ||
        lo.z > maxZ ||
        hi.z < minZ
      ) {
        continue;
      }

      const meta = this.geomMetaByStableId.get(stableId);
      if (meta?.shape === "sphere") {
        const sr = meta.radius ?? 0.5;
        const dx = body.position.x - x;
        const dy = body.position.y - y;
        const dz = body.position.z - z;
        const sumR = r + sr;
        if (dx * dx + dy * dy + dz * dz <= sumR * sumR) {
          hits.push(stableId);
        }
        continue;
      }

      if (meta?.shape === "box") {
        const s = meta.size ?? [1, 1, 1];
        const local = worldToLocalPoint(body.position, body.quaternion, [x, y, z]);
        const cx = Math.max(-s[0] * 0.5, Math.min(s[0] * 0.5, local.x));
        const cy = Math.max(-s[1] * 0.5, Math.min(s[1] * 0.5, local.y));
        const cz = Math.max(-s[2] * 0.5, Math.min(s[2] * 0.5, local.z));
        const dx = local.x - cx;
        const dy = local.y - cy;
        const dz = local.z - cz;
        if (dx * dx + dy * dy + dz * dz <= r * r) {
          hits.push(stableId);
        }
        continue;
      }

      if (meta?.shape === "capsule") {
        const cr = meta.radius ?? 0.5;
        const hh = meta.halfHeight ?? 0.5;
        const local = worldToLocalPoint(body.position, body.quaternion, [x, y, z]);
        const cy = Math.max(-hh, Math.min(hh, local.y));
        const dx = local.x;
        const dy = local.y - cy;
        const dz = local.z;
        const sumR = r + cr;
        if (dx * dx + dy * dy + dz * dz <= sumR * sumR) {
          hits.push(stableId);
        }
        continue;
      }

      // General AABB-vs-sphere closest point check
      const cx = Math.max(lo.x, Math.min(hi.x, x));
      const cy = Math.max(lo.y, Math.min(hi.y, y));
      const cz = Math.max(lo.z, Math.min(hi.z, z));
      const dx = x - cx;
      const dy = y - cy;
      const dz = z - cz;
      if (dx * dx + dy * dy + dz * dz <= r * r) {
        hits.push(stableId);
      }
    }
    return hits;
  }

  queryRadiusBatch(
    _queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][] {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "batch-queries",
      CANNON_CAPABILITIES["batch-queries"].notes,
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
    // Deterministic pure-JS object footprint estimate (no WASM linear memory)
    return (
      this.world.bodies.length * 768 +
      this.world.constraints.length * 384 +
      this.springs.length * 192 +
      this.materialCache.size * 128
    );
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const c of [...this.world.constraints]) {
      this.world.removeConstraint(c);
    }
    for (const b of [...this.world.bodies]) {
      this.world.removeBody(b);
    }
    this.springs.length = 0;
    this.bodiesByStableId.clear();
    this.stableIdByCannonId.clear();
    this.geomMetaByStableId.clear();
    this.dynamicBodyIds.clear();
    this.materialCache.clear();
    this.activeWorlds.delete(this);
  }
}

export class CannonEsAdapter implements PhysicsEngineAdapter {
  readonly id = "cannon-es" as const;
  readonly name = "Cannon-es";
  readonly version = BUILD_METADATA.engines["cannon-es"].version;
  readonly license = BUILD_METADATA.engines["cannon-es"].license;
  readonly packageName = BUILD_METADATA.engines["cannon-es"].packageName;
  readonly supportsMultithreading = false;
  readonly capabilities: Record<EngineCapability, CapabilityReport> = {
    ...CANNON_CAPABILITIES,
  };
  readonly translation: EngineTranslationSpec = CANNON_TRANSLATION;

  private cannon: CannonModule | null = null;
  private startupMs = 0;
  private readonly activeWorlds = new Set<CannonEsAdapterWorld>();

  async init(
    opts: { mode?: "auto" | "st" | "mt" } = {},
  ): Promise<AdapterInitResult> {
    const iso = detectRuntimeIsolation();
    const workerAvailable = typeof Worker !== "undefined";
    if (!this.cannon) {
      const loaded = await loadCannonSingleton();
      this.cannon = loaded.mod;
      this.startupMs = loaded.startupMs;
    }
    const fallbackReason =
      opts.mode === "mt"
        ? "Cannon-es is a pure-JavaScript single-threaded engine (ST only)."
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
    if (!this.cannon) {
      throw new Error(
        "CannonEsAdapter is not initialized. Call await adapter.init() first.",
      );
    }
    if (config.hasKrb === true) {
      throw new UnsupportedCapabilityError(
        this.id,
        "krb",
        this.capabilities.krb.notes,
      );
    }

    const C = this.cannon;
    const g: [number, number, number] = config.gravity ?? [0, -9.81, 0];
    const dt = config.dt ?? 1 / 60;
    const useDefaults = Boolean(config.useEngineDefaults);
    const solver = new C.GSSolver();
    const world = new C.World({
      gravity: new C.Vec3(g[0], g[1], g[2]),
      solver,
      allowSleep: false,
    });
    world.broadphase = new C.SAPBroadphase(world);
    world.defaultContactMaterial.contactEquationStiffness = 1e7;
    world.defaultContactMaterial.contactEquationRelaxation = 3;

    let velocityIterations = 10;
    let outerSubsteps = 1;
    let allowSleeping = false;
    let linearDamping = useDefaults ? 0.01 : 0;
    let angularDamping = useDefaults ? 0.01 : 0;
    const frictionCombineRule: CombineRule =
      config.frictionCombineRule ?? (useDefaults ? "multiply" : "multiply");
    const restitutionCombineRule: CombineRule =
      config.restitutionCombineRule ?? (useDefaults ? "average" : "max");
    const differences: string[] = [];

    if (useDefaults) {
      solver.iterations = 10;
      world.allowSleep = false;
    } else {
      if (config.velocityIterations !== undefined) {
        velocityIterations = Math.max(1, Math.trunc(config.velocityIterations));
      }
      solver.iterations = velocityIterations;
      if (config.positionIterations !== undefined) {
        differences.push(
          `Cannon-es GSSolver uses Baumgarte SPOOK stabilization inside ${velocityIterations} velocity iterations rather than separate positionIterations (${config.positionIterations}).`,
        );
      }
      const reqSubsteps = config.substeps ?? config.velocitySubSteps;
      if (reqSubsteps !== undefined) {
        outerSubsteps = Math.max(1, Math.trunc(reqSubsteps));
      }
      if (config.allowSleeping !== undefined) {
        allowSleeping = config.allowSleeping;
      }
      world.allowSleep = allowSleeping;
      if (config.linearDamping !== undefined) {
        linearDamping = config.linearDamping;
      }
      if (config.angularDamping !== undefined) {
        angularDamping = config.angularDamping;
      }
      if (config.restitutionVelocityThreshold !== undefined) {
        differences.push(
          "Cannon-es does not expose a configurable restitutionVelocityThreshold parameter.",
        );
      }
    }

    const disclosed: DisclosedEngineSettings = {
      engineId: "cannon-es",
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
      frictionCombineRule: useDefaults
        ? "ContactMaterial (multiply default)"
        : `${frictionCombineRule} (ContactMaterial)`,
      restitutionCombineRule: useDefaults
        ? "ContactMaterial (average default)"
        : `${restitutionCombineRule} (ContactMaterial)`,
      hasKrb: false,
      collisionMarginOrSlop:
        "GSSolver SPOOK contactEquationStiffness=1e7, relaxation=3, SAPBroadphase",
      timingBoundary:
        outerSubsteps > 1
          ? `AdapterWorld.step() -> ${outerSubsteps}x Cannon-es World.step(dt/${outerSubsteps}) + Spring.applyForce() (zero render)`
          : "AdapterWorld.step() -> Cannon-es World.step(dt) + Spring.applyForce() (single fixed dt step, zero render)",
      differencesFromRequested: differences,
    };

    const wrapped = new CannonEsAdapterWorld(
      C,
      world,
      this.activeWorlds,
      disclosed,
      {
        dt,
        outerSubsteps,
        defaultAllowSleeping: allowSleeping,
        defaultLinearDamping: linearDamping,
        defaultAngularDamping: angularDamping,
        frictionCombineRule,
        restitutionCombineRule,
        useEngineDefaults: useDefaults,
      },
    );
    this.activeWorlds.add(wrapped);
    return wrapped;
  }

  getMemoryBytes(): number {
    let total = 0;
    for (const world of this.activeWorlds) {
      total += world.getMemoryUsage();
    }
    return total;
  }

  dispose(): void {
    for (const world of Array.from(this.activeWorlds)) {
      world.destroy();
    }
    this.activeWorlds.clear();
  }
}
