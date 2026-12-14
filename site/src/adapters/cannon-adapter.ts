import { BUILD_METADATA } from "virtual:build-metadata";
import { detectRuntimeIsolation } from "../runner/engine-loader.js";
import type { EngineCapability } from "../scenarios/types.js";
import {
  createCannonWorld,
  type CannonEsAdapterWorld,
  type CannonModule,
} from "./cannon/world.js";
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

    const wrapped = createCannonWorld({
      CANNON: this.cannon,
      engineVersion: this.version,
      capabilities: this.capabilities,
      activeWorlds: this.activeWorlds,
      config,
    });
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
