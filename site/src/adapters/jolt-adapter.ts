import { BUILD_METADATA } from "virtual:build-metadata";
import { detectRuntimeIsolation } from "../runner/engine-loader.js";
import type { EngineCapability } from "../scenarios/types.js";
import {
  createJoltWorld,
  type JoltModule,
  type JoltWasmAdapterWorld,
} from "./jolt/world.js";
import {
  UnsupportedCapabilityError,
  type AdapterInitResult,
  type AdapterWorld,
  type AdapterWorldConfig,
  type CapabilityCheckResult,
  type CapabilityReport,
  type EngineTranslationSpec,
  type PhysicsEngineAdapter,
} from "./types.js";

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

    const wrapped = createJoltWorld({
      Jolt: this.jolt,
      engineVersion: this.version,
      capabilities: this.capabilities,
      activeWorlds: this.activeWorlds,
      config,
    });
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
