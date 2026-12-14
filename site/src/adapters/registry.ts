import { BUILD_METADATA } from "virtual:build-metadata";
import type { EngineCapability } from "../scenarios/types.js";
import type {
  CapabilityReport,
  EngineId,
  EngineTranslationSpec,
  PhysicsEngineAdapter,
} from "./types.js";

export interface AdapterDescriptor {
  readonly id: EngineId;
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly licenseHref: string | null;
  readonly packageName: string;
  readonly entrypoint: string;
  readonly bundleSha256: string;
  readonly supportsMultithreading: boolean;
  readonly capabilities: Record<EngineCapability, CapabilityReport>;
  readonly translation: EngineTranslationSpec;
}

export const ALL_ENGINE_CAPABILITIES: readonly EngineCapability[] = [
  "rigid-body-3d",
  "krb",
  "joints-hinge",
  "joints-ball-socket",
  "joints-distance",
  "joints-spring",
  "joints-slider",
  "joints-gear",
  "shape-convex-hull",
  "shape-triangle-mesh",
  "shape-heightfield",
  "buoyancy",
  "aerodynamics",
  "spatial-queries",
  "batch-queries",
] as const;

export const ENGINE_IDS: readonly EngineId[] = [
  "gearbox3d",
  "rapier3d",
  "jolt",
  "cannon-es",
] as const;

/**
 * Synchronous lightweight metadata for all 4 engines so the Benchmarks page
 * renders the 4-engine capability matrix and translation specs immediately
 * without eagerly downloading Rapier 3D, Jolt WASM, or Cannon-es chunks.
 */
export const ADAPTER_DESCRIPTORS: Record<EngineId, AdapterDescriptor> = {
  gearbox3d: {
    id: "gearbox3d",
    name: "Gearbox3D",
    version: BUILD_METADATA.packageVersion || "0.1.1",
    license: "ISC",
    licenseHref: null,
    packageName: "gearbox3d",
    entrypoint: "dist/standalone/gearbox3d.js",
    bundleSha256: BUILD_METADATA.wasmStSha256,
    supportsMultithreading: true,
    capabilities: {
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
    },
    translation: {
      materialMixing:
        "Static/kinetic Coulomb friction (sFriction, kFriction) combined via geometric mean sqrt(f1 * f2) across 2 orthogonal tangent axes; restitution combined via max(e1, e2).",
      massAndInertia:
        "SI units (kg, m, s), Y-up right-handed coordinates. Explicit mass overrides density; analytic inertia tensor for primitives and convex hulls transformed via R I⁻¹ Rᵀ.",
      sleeping:
        "Per-body canSleep flag (default enabled) with motion threshold and sleepTimeRequired timer; contact/impulse/joint events wake sleeping islands.",
      joints:
        "Single-pass sequential-impulse PGS solver in interleaved order (joints → contacts → soft springs) with configurable velocityIterations, positionIterations, and velocitySubSteps.",
      queries:
        "Shared WASM typed-array query buffers returning stable user body IDs, hit point, outward surface normal, and ray fraction in [0, 1].",
      determinism:
        "Bit-deterministic across browser and Node in single-threaded (ST) mode on the same WASM binary; MT mode requires COOP/COEP SharedArrayBuffer isolation.",
    },
  },
  rapier3d: {
    id: "rapier3d",
    name: "Rapier 3D",
    version: BUILD_METADATA.engines.rapier3d.version,
    license: BUILD_METADATA.engines.rapier3d.license,
    licenseHref: "../rapier-LICENSE.txt",
    packageName: BUILD_METADATA.engines.rapier3d.packageName,
    entrypoint: BUILD_METADATA.engines.rapier3d.entrypoint,
    bundleSha256: BUILD_METADATA.engines.rapier3d.bundleSha256,
    supportsMultithreading: false,
    capabilities: {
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
    },
    translation: {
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
    },
  },
  jolt: {
    id: "jolt",
    name: "Jolt WASM",
    version: BUILD_METADATA.engines.jolt.version,
    license: BUILD_METADATA.engines.jolt.license,
    licenseHref: "../jolt-LICENSE.txt",
    packageName: BUILD_METADATA.engines.jolt.packageName,
    entrypoint: BUILD_METADATA.engines.jolt.entrypoint,
    bundleSha256: BUILD_METADATA.engines.jolt.bundleSha256,
    supportsMultithreading: false,
    capabilities: {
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
    },
    translation: {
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
    },
  },
  "cannon-es": {
    id: "cannon-es",
    name: "Cannon-es",
    version: BUILD_METADATA.engines["cannon-es"].version,
    license: BUILD_METADATA.engines["cannon-es"].license,
    licenseHref: "../cannon-es-LICENSE.txt",
    packageName: BUILD_METADATA.engines["cannon-es"].packageName,
    entrypoint: BUILD_METADATA.engines["cannon-es"].entrypoint,
    bundleSha256: BUILD_METADATA.engines["cannon-es"].bundleSha256,
    supportsMultithreading: false,
    capabilities: {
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
    },
    translation: {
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
    },
  },
};

export function isEngineId(value: string): value is EngineId {
  return (
    value === "gearbox3d" ||
    value === "rapier3d" ||
    value === "jolt" ||
    value === "cannon-es"
  );
}

const adapterCache = new Map<EngineId, Promise<PhysicsEngineAdapter>>();
const adapterInstances = new Map<EngineId, PhysicsEngineAdapter>();
const adapterLoadTimes = new Map<EngineId, number>();

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function isAdapterLoaded(id: EngineId): boolean {
  return adapterInstances.has(id);
}

export function getAdapterStartupMs(id: EngineId): number {
  return adapterLoadTimes.get(id) ?? 0;
}

/**
 * Lazily loads and instantiates the requested engine adapter using dynamic ESM import().
 * In browser builds this splits Rapier 3D and Jolt WASM into separate on-demand chunks.
 */
export async function loadAdapter(id: EngineId): Promise<PhysicsEngineAdapter> {
  const existing = adapterCache.get(id);
  if (existing) return existing;

  const promise = (async () => {
    const t0 = nowMs();
    let instance: PhysicsEngineAdapter;
    if (id === "gearbox3d") {
      const mod = await import("./gearbox3d-adapter.js");
      instance = new mod.Gearbox3DAdapter();
    } else if (id === "rapier3d") {
      const mod = await import("./rapier-adapter.js");
      instance = new mod.Rapier3DAdapter();
    } else if (id === "jolt") {
      const mod = await import("./jolt-adapter.js");
      instance = new mod.JoltWasmAdapter();
    } else if (id === "cannon-es") {
      const mod = await import("./cannon-adapter.js");
      instance = new mod.CannonEsAdapter();
    } else {
      throw new Error(`Unknown engine adapter id: ${String(id)}`);
    }
    adapterInstances.set(id, instance);
    adapterLoadTimes.set(id, Math.max(0, nowMs() - t0));
    return instance;
  })();

  adapterCache.set(id, promise);
  return promise;
}

export function disposeAllAdapters(): void {
  for (const adapter of adapterInstances.values()) {
    adapter.dispose();
  }
  adapterInstances.clear();
  adapterCache.clear();
  adapterLoadTimes.clear();
}
