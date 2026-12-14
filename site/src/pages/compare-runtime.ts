import { BUILD_METADATA } from "virtual:build-metadata";
import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { Gearbox3D, GearboxMode } from "../../../typescript/src/engine.js";
import type { World } from "../../../typescript/src/world.js";
import type {
  RuntimeInfoSummary,
  RuntimeSideConfig,
  RuntimeStepSideData,
  SceneRenderDescriptor,
  SerializedBodyVisual,
  SerializedFixtureShape,
} from "../compare/types.js";
import { buildConvexHullIndices } from "../renderer/scene-visuals/fixture-geometry.js";
import { detectRuntimeIsolation } from "../runner/engine-loader.js";
import { createReproReport } from "../runner/repro-report.js";
import { ScenarioRunner } from "../runner/scenario-runner.js";
import { getScenario } from "../scenarios/registry.js";
import type { StepInputAction, VisualHint } from "../scenarios/types.js";

interface RpcRequestMessage {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

let activePort: MessagePort | null = null;
let loadedBundleUrl: string | null = null;
let loadedBuildHash = "unknown";
let activeEngine: Gearbox3D | null = null;
let activeRunner: ScenarioRunner | null = null;
let activeRuntimeInfo: RuntimeInfoSummary | null = null;

function serializeSceneDescriptor(
  world: World,
  runner: ScenarioRunner,
): SceneRenderDescriptor {
  const scenario = runner.getScenario();
  const hints: ReadonlyMap<number, VisualHint> = runner.getVisualHints();
  const bodies: SerializedBodyVisual[] = [];

  world.iterateBodies((body) => {
    const id = body.id ?? body.internalId;
    const hint = hints.get(id);
    const fixtures: SerializedFixtureShape[] = [];

    for (const f of body.fixtures) {
      const localPos: [number, number, number] = [f.localX, f.localY, f.localZ];
      const localQuat: [number, number, number, number] = [
        f.localQx,
        f.localQy,
        f.localQz,
        f.localQw,
      ];
      const base = {
        localPos,
        localQuat,
        isSensor: f.isSensor,
      };

      switch (f.shape) {
        case SHAPES.BOX:
          fixtures.push({
            ...base,
            shape: "box",
            size: [f.hx * 2, f.hy * 2, f.hz * 2],
          });
          break;
        case SHAPES.SPHERE:
          fixtures.push({
            ...base,
            shape: "sphere",
            radius: Math.max(0.04, f.radius),
          });
          break;
        case SHAPES.CAPSULE:
          fixtures.push({
            ...base,
            shape: "capsule",
            radius: Math.max(0.04, f.radius),
            halfHeight: Math.max(0.04, f.halfHeight),
          });
          break;
        case SHAPES.CYLINDER:
          fixtures.push({
            ...base,
            shape: "cylinder",
            radius: Math.max(0.04, f.radius),
            halfHeight: Math.max(0.04, f.halfHeight),
          });
          break;
        case SHAPES.PLANE:
          fixtures.push({
            ...base,
            shape: "plane",
            normal: [f.nx, f.ny, f.nz],
          });
          break;
        case SHAPES.CONVEX_HULL: {
          const desc = world.getShapeDescriptor(f.shapeHandle);
          if (desc && desc.kind === "convexHull" && desc.vertices.length >= 9) {
            const indices =
              desc.indices && desc.indices.length >= 3
                ? Array.from(desc.indices)
                : buildConvexHullIndices(desc.vertices);
            fixtures.push({
              ...base,
              shape: "hull",
              vertices: Array.from(desc.vertices),
              indices,
            });
          } else {
            fixtures.push({ ...base, shape: "box", size: [0.8, 0.8, 0.8] });
          }
          break;
        }
        case SHAPES.TRIANGLE_MESH: {
          const desc = world.getShapeDescriptor(f.shapeHandle);
          if (
            desc &&
            desc.kind === "triangleMesh" &&
            desc.vertices.length >= 9 &&
            desc.indices.length >= 3
          ) {
            fixtures.push({
              ...base,
              shape: "mesh",
              vertices: Array.from(desc.vertices),
              indices: Array.from(desc.indices),
            });
          } else {
            fixtures.push({ ...base, shape: "box", size: [1, 1, 1] });
          }
          break;
        }
        case SHAPES.HEIGHTFIELD: {
          const desc = world.getShapeDescriptor(f.shapeHandle);
          if (
            desc &&
            desc.kind === "heightfield" &&
            desc.rows >= 2 &&
            desc.cols >= 2 &&
            desc.heights.length >= desc.rows * desc.cols
          ) {
            const { rows, cols, cellSizeX, cellSizeZ, heights } = desc;
            const halfX = 0.5 * (cols - 1) * cellSizeX;
            const halfZ = 0.5 * (rows - 1) * cellSizeZ;
            const vertices: number[] = new Array(rows * cols * 3);
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                vertices[idx * 3 + 0] = c * cellSizeX - halfX;
                vertices[idx * 3 + 1] = heights[idx];
                vertices[idx * 3 + 2] = r * cellSizeZ - halfZ;
              }
            }
            const indices: number[] = [];
            for (let r = 0; r < rows - 1; r++) {
              for (let c = 0; c < cols - 1; c++) {
                const i00 = r * cols + c;
                const i10 = r * cols + (c + 1);
                const i01 = (r + 1) * cols + c;
                const i11 = (r + 1) * cols + (c + 1);
                indices.push(i00, i01, i10, i10, i01, i11);
              }
            }
            fixtures.push({
              ...base,
              shape: "heightfield",
              vertices,
              indices,
            });
          } else {
            fixtures.push({ ...base, shape: "box", size: [1, 1, 1] });
          }
          break;
        }
        default:
          fixtures.push({ ...base, shape: "box", size: [0.5, 0.5, 0.5] });
          break;
      }
    }

    bodies.push({
      id,
      internalId: body.internalId,
      isDynamic: body.type === BODY_TYPES.DYNAMIC_OBJECT,
      colorIndex: hint?.colorIndex ?? Math.abs(id) % 3,
      ...(hint?.colorHex !== undefined ? { colorHex: hint.colorHex } : {}),
      ...(hint?.hiddenInShowcase ? { hiddenInShowcase: true } : {}),
      fixtures,
    });
  });

  const water = world.waterPlane
    ? {
        surfaceY: world.waterPlane.surfacePoint.y,
        density: world.waterPlane.density ?? 1000,
      }
    : null;

  return {
    scenarioId: scenario.id,
    camera: scenario.camera,
    cameraPresets:
      scenario.cameraPresets && scenario.cameraPresets.length > 0
        ? scenario.cameraPresets
        : [scenario.camera],
    bodies,
    water,
  };
}

function snapshotRunner(
  runner: ScenarioRunner,
  physicsStepMs: number,
): RuntimeStepSideData {
  const summary = runner.getSummary();
  const step = runner.getStep();
  const cfg = runner.getConfig();
  return {
    step,
    simTimeSec: step * cfg.dt,
    physicsStepMs,
    measurements: summary.finalMeasurements,
    invariants: summary.invariants,
    failedInvariants: summary.failedInvariants,
    firstFailure: summary.firstFailure ?? null,
    bodies: runner.getBodyStates(),
    allInvariantsPassed: summary.allInvariantsPassed,
  };
}

async function computeSha256Url(url: string): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error(`Failed to load Gearbox3D bundle script "${src}".`));
    document.head.appendChild(script);
  });
}

async function handleInit(config: RuntimeSideConfig): Promise<{
  runtime: RuntimeInfoSummary;
  initialStep: RuntimeStepSideData | null;
  sceneDescriptor: SceneRenderDescriptor | null;
}> {
  if (activeRunner) {
    activeRunner.dispose();
    activeRunner = null;
  }

  const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
  const hasWorker = typeof Worker !== "undefined";
  const requestedMode: GearboxMode = config.build.requestedMode ?? "st";
  const dt = config.dt ?? 1 / 60;

  // Strict MT check: never silently substitute ST when MT was requested
  if (
    requestedMode === "mt" &&
    (!crossOriginIsolated || !sharedArrayBuffer || !hasWorker)
  ) {
    const missing: string[] = [];
    if (!crossOriginIsolated) missing.push("crossOriginIsolated");
    if (!sharedArrayBuffer) missing.push("SharedArrayBuffer");
    if (!hasWorker) missing.push("Worker");
    activeRuntimeInfo = {
      side: config.side,
      buildId: config.build.id,
      buildLabel: config.build.label,
      buildHash: config.build.expectedSha256 ?? "unavailable",
      environment: "browser",
      requestedMode: "mt",
      actualMode: "st",
      threads: 1,
      crossOriginIsolated,
      sharedArrayBuffer,
      available: false,
      unavailableReason: `Multithreaded WASM (4 threads) requires ${missing.join(", ")} (COOP/COEP headers).`,
      worldOverrides: config.worldOverrides,
      dt,
    };
    return {
      runtime: activeRuntimeInfo,
      initialStep: null,
      sceneDescriptor: null,
    };
  }

  const bundleUrl = config.build.bundleUrl;
  if (!bundleUrl || (config.build.unavailableReason && !bundleUrl.startsWith("blob:"))) {
    activeRuntimeInfo = {
      side: config.side,
      buildId: config.build.id,
      buildLabel: config.build.label,
      buildHash: "missing",
      environment: "browser",
      requestedMode,
      actualMode: "st",
      threads: 1,
      crossOriginIsolated,
      sharedArrayBuffer,
      available: false,
      unavailableReason:
        config.build.unavailableReason ??
        `No bundle URL configured for "${config.build.label}".`,
      worldOverrides: config.worldOverrides,
      dt,
    };
    return {
      runtime: activeRuntimeInfo,
      initialStep: null,
      sceneDescriptor: null,
    };
  }

  // Load isolated Gearbox3D standalone bundle into this iframe's window
  try {
    if (loadedBundleUrl !== bundleUrl || !activeEngine) {
      await loadScript(bundleUrl);
      loadedBundleUrl = bundleUrl;
      const eng = window.gearbox3d;
      if (!eng) {
        throw new Error(
          `Bundle "${bundleUrl}" loaded but did not attach window.gearbox3d.`,
        );
      }
      activeEngine = eng;
    }

    if (
      config.build.expectedSha256 &&
      config.build.expectedSha256 !== "missing" &&
      config.build.expectedSha256 !== "unknown"
    ) {
      loadedBuildHash = config.build.expectedSha256;
    } else if (config.build.id === "current-simd") {
      loadedBuildHash = BUILD_METADATA.wasmStSha256;
    } else if (config.build.id === "current-scalar") {
      loadedBuildHash = BUILD_METADATA.wasmScalarSha256;
    } else {
      loadedBuildHash = (await computeSha256Url(bundleUrl)) ?? "custom-local";
    }

    if (!activeEngine.isInitialized) {
      await activeEngine.init({ mode: requestedMode });
    }

    // Verify requested MT mode actually initialized in MT
    if (requestedMode === "mt" && activeEngine.mode !== "mt") {
      activeRuntimeInfo = {
        side: config.side,
        buildId: config.build.id,
        buildLabel: config.build.label,
        buildHash: loadedBuildHash,
        environment: "browser",
        requestedMode: "mt",
        actualMode: activeEngine.mode,
        threads: 1,
        crossOriginIsolated,
        sharedArrayBuffer,
        available: false,
        unavailableReason: `Requested MT mode, but bundle initialized in ${activeEngine.mode.toUpperCase()} mode.`,
        worldOverrides: config.worldOverrides,
        dt,
      };
      return {
        runtime: activeRuntimeInfo,
        initialStep: null,
        sceneDescriptor: null,
      };
    }
  } catch (err) {
    activeRuntimeInfo = {
      side: config.side,
      buildId: config.build.id,
      buildLabel: config.build.label,
      buildHash: "missing",
      environment: "browser",
      requestedMode,
      actualMode: "st",
      threads: 1,
      crossOriginIsolated,
      sharedArrayBuffer,
      available: false,
      unavailableReason: (err as Error).message,
      worldOverrides: config.worldOverrides,
      dt,
    };
    return {
      runtime: activeRuntimeInfo,
      initialStep: null,
      sceneDescriptor: null,
    };
  }

  const scenario = getScenario(config.scenarioId);
  if (!scenario) {
    throw new Error(`Unknown scenario "${config.scenarioId}"`);
  }

  activeRunner = new ScenarioRunner(activeEngine, scenario, {
    presetId: config.presetId,
    seed: config.seed,
    dt: config.dt,
    targetSteps: config.targetSteps,
    params: config.params,
    worldOverrides: config.worldOverrides,
    actions: config.actions,
    enableDiagnostics: config.enableDiagnostics,
    pauseOnFirstFailure: config.pauseOnFirstFailure,
    telemetryConfig: { maxSamples: Infinity },
  });

  const initialSnap = activeRunner.init();
  const world = activeRunner.getWorld();
  const sceneDescriptor = world
    ? serializeSceneDescriptor(world, activeRunner)
    : null;

  activeRuntimeInfo = {
    side: config.side,
    buildId: config.build.id,
    buildLabel: config.build.label,
    buildHash: loadedBuildHash,
    environment: "browser",
    requestedMode,
    actualMode: activeEngine.mode,
    threads: activeEngine.mode === "mt" ? 4 : 1,
    crossOriginIsolated,
    sharedArrayBuffer,
    available: true,
    worldOverrides: config.worldOverrides,
    dt: activeRunner.getConfig().dt,
  };

  return {
    runtime: activeRuntimeInfo,
    initialStep: snapshotRunner(activeRunner, initialSnap.physicsStepMs),
    sceneDescriptor,
  };
}

async function handleRpc(req: RpcRequestMessage): Promise<unknown> {
  switch (req.method) {
    case "init":
      return handleInit(req.params as unknown as RuntimeSideConfig);
    case "step": {
      if (!activeRunner) {
        throw new Error("Isolated runtime ScenarioRunner is not initialized.");
      }
      const count = Math.max(0, Math.trunc(Number(req.params?.count ?? 1)));
      const stopOnFailure = Boolean(req.params?.stopOnFailure);
      let lastMs = 0;
      for (let i = 0; i < count; i++) {
        const snap = activeRunner.stepOnce();
        lastMs = snap.physicsStepMs;
        if (
          (stopOnFailure || activeRunner.getPauseOnFirstFailure()) &&
          snap.invariants.some((inv) => !inv.passed)
        ) {
          break;
        }
      }
      return snapshotRunner(activeRunner, lastMs);
    }
    case "enqueueAction": {
      if (!activeRunner) {
        throw new Error("Isolated runtime ScenarioRunner is not initialized.");
      }
      const action = req.params?.action as Omit<StepInputAction, "step"> & {
        step?: number;
      };
      return activeRunner.enqueueAction(action);
    }
    case "replayToStep": {
      if (!activeRunner) {
        throw new Error("Isolated runtime ScenarioRunner is not initialized.");
      }
      const targetStep = Math.max(0, Math.trunc(Number(req.params?.targetStep ?? 0)));
      const actions = req.params?.actions as StepInputAction[] | undefined;
      activeRunner.replayToStep(targetStep, actions);
      return snapshotRunner(activeRunner, 0);
    }
    case "exportReproReport": {
      if (!activeRunner || !activeRuntimeInfo) {
        throw new Error("Isolated runtime ScenarioRunner is not initialized.");
      }
      const report = createReproReport(activeRunner, {
        runtime: {
          environment: "browser",
          requestedMode: activeRuntimeInfo.requestedMode,
          actualMode: activeRuntimeInfo.actualMode,
          crossOriginIsolated: activeRuntimeInfo.crossOriginIsolated,
          sharedArrayBuffer: activeRuntimeInfo.sharedArrayBuffer,
        },
        selectedBodyId:
          (req.params?.selectedBodyId as number | null | undefined) ?? null,
        cameraPresetId: req.params?.cameraPresetId as string | undefined,
      });
      report.build.wasmStSha256 = activeRuntimeInfo.buildHash;
      return report;
    }
    case "dispose": {
      if (activeRunner) {
        activeRunner.dispose();
        activeRunner = null;
      }
      activeRuntimeInfo = null;
      return { disposed: true };
    }
    default:
      throw new Error(`Unknown isolated runtime RPC method "${req.method}".`);
  }
}

function attachPort(port: MessagePort): void {
  if (activePort) {
    activePort.close();
  }
  activePort = port;
  port.onmessage = async (ev: MessageEvent) => {
    const req = ev.data as RpcRequestMessage;
    if (!req || typeof req.id !== "number" || typeof req.method !== "string") {
      return;
    }
    try {
      const result = await handleRpc(req);
      port.postMessage({ id: req.id, ok: true, result });
    } catch (err) {
      port.postMessage({
        id: req.id,
        ok: false,
        error: (err as Error).message || String(err),
      });
    }
  };
  port.start();
}

window.addEventListener("message", (ev: MessageEvent) => {
  const data = ev.data as { kind?: string } | null;
  if (data?.kind === "gearbox-compare-attach-port" && ev.ports[0]) {
    attachPort(ev.ports[0]);
    ev.ports[0].postMessage({ kind: "gearbox-compare-port-attached" });
  }
});

if (window.parent && window.parent !== window) {
  const targetOrigin =
    window.location.origin && window.location.origin !== "null"
      ? window.location.origin
      : "*";
  window.parent.postMessage({ kind: "gearbox-compare-host-ready" }, targetOrigin);
}
