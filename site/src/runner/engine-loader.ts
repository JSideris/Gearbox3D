import type { Gearbox3D, GearboxMode } from "../../../typescript/src/engine.js";

export interface RuntimeCapabilities {
  environment: "browser" | "node";
  requestedMode: GearboxMode;
  actualMode: "st" | "mt";
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
}

export interface LoadedEngineResult {
  engine: Gearbox3D;
  runtime: RuntimeCapabilities;
}

export type NodeEngineVariant = "simd-st" | "scalar-st" | "custom";

export interface IsolatedNodeEngineOptions {
  variant?: NodeEngineVariant;
  jsGluePath?: string;
  wasmPath?: string;
  gearboxModulePath?: string;
}

export interface IsolatedNodeEngineResult extends LoadedEngineResult {
  buildHash: string;
  variantLabel: string;
  jsGluePath: string;
  wasmPath: string;
}

export class MissingWasmArtifactError extends Error {
  readonly code: "MISSING_SCALAR_ARTIFACT" | "MISSING_WASM_ARTIFACT";
  readonly missingPath: string;

  constructor(
    code: "MISSING_SCALAR_ARTIFACT" | "MISSING_WASM_ARTIFACT",
    missingPath: string,
    message: string,
  ) {
    super(message);
    this.name = "MissingWasmArtifactError";
    this.code = code;
    this.missingPath = missingPath;
  }
}

function runtimeDynamicImport<T = Record<string, unknown>>(
  specifier: string,
): Promise<T> {
  return import(/* @vite-ignore */ specifier) as Promise<T>;
}

export function detectRuntimeIsolation(): {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
} {
  const crossOriginIsolated = Boolean(
    (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated,
  );
  const sharedArrayBuffer = typeof SharedArrayBuffer !== "undefined";
  return { crossOriginIsolated, sharedArrayBuffer };
}

async function waitForWindowGearbox(timeoutMs: number): Promise<Gearbox3D> {
  if (typeof window === "undefined") {
    throw new Error("loadBrowserEngine() can only be called in a browser.");
  }
  if (window.gearbox3d) return window.gearbox3d;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (window.gearbox3d) return window.gearbox3d;
  }
  throw new Error(
    "window.gearbox3d did not become available. Ensure gearbox3d.js is loaded.",
  );
}

/**
 * Initializes Gearbox3D in the browser from the standalone gearbox3d.js global.
 * Defaults safely to ST when cross-origin isolation is absent (e.g. GitHub Pages).
 */
export async function loadBrowserEngine(
  options: { mode?: GearboxMode; timeoutMs?: number } = {},
): Promise<LoadedEngineResult> {
  const requestedMode: GearboxMode = options.mode ?? "auto";
  const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
  const supportsThreads = crossOriginIsolated && sharedArrayBuffer;

  const engine = await waitForWindowGearbox(options.timeoutMs ?? 10000);
  const effectiveMode: GearboxMode =
    requestedMode === "st"
      ? "st"
      : supportsThreads
        ? requestedMode === "mt"
          ? "mt"
          : "auto"
        : "st";

  if (!engine.isInitialized) {
    await engine.init({ mode: effectiveMode });
  }

  return {
    engine,
    runtime: {
      environment: "browser",
      requestedMode,
      actualMode: engine.mode,
      crossOriginIsolated,
      sharedArrayBuffer,
    },
  };
}

/**
 * Initializes Gearbox3D headlessly in Node.js by loading dist/js/gearbox.js and
 * instantiating dist/wasm/gearbox3d-module-st.wasm via instantiateWasm.
 */
export async function loadNodeEngine(
  options: {
    wasmPath?: string;
    gearboxModulePath?: string;
    mode?: "st";
  } = {},
): Promise<LoadedEngineResult> {
  const fsMod = await runtimeDynamicImport<typeof import("node:fs")>(
    "node:" + "fs",
  );
  const pathMod = await runtimeDynamicImport<typeof import("node:path")>(
    "node:" + "path",
  );
  const urlMod = await runtimeDynamicImport<typeof import("node:url")>(
    "node:" + "url",
  );

  // Resolve relative to repo root regardless of whether invoked from dist/site-node or site/src
  const hereDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
  const candidates = [
    pathMod.resolve(hereDir, "../.."),
    pathMod.resolve(hereDir, "../../.."),
    process.cwd(),
  ];
  const repoRoot =
    candidates.find((dir) =>
      fsMod.existsSync(pathMod.join(dir, "dist/wasm/gearbox3d-module-st.wasm")),
    ) ?? process.cwd();

  const gearboxPath =
    options.gearboxModulePath ??
    pathMod.join(repoRoot, "dist/js/gearbox.js");
  const wasmPath =
    options.wasmPath ??
    pathMod.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm");

  const gearboxMod = await runtimeDynamicImport<{ default: Gearbox3D }>(
    urlMod.pathToFileURL(gearboxPath).href,
  );
  const engine = gearboxMod.default;

  if (!engine.isInitialized) {
    const binary = fsMod.readFileSync(wasmPath);
    await engine.init({
      mode: "st",
      instantiateWasm(
        imports: WebAssembly.Imports,
        done: (instance: WebAssembly.Instance) => void,
      ) {
        WebAssembly.instantiate(binary, imports).then(({ instance }) =>
          done(instance),
        );
        return {};
      },
    });
  }

  const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
  return {
    engine,
    runtime: {
      environment: "node",
      requestedMode: options.mode ?? "st",
      actualMode: engine.mode,
      crossOriginIsolated,
      sharedArrayBuffer,
    },
  };
}

/**
 * Instantiates a brand-new, completely isolated Emscripten Module + Gearbox3D
 * engine instance in Node.js (never sharing or mutating `gearboxMod.default`).
 * Supports SIMD ST, Scalar Diagnostic (HWY_EMU128) ST, or custom local binaries.
 */
export async function loadIsolatedNodeEngine(
  options: IsolatedNodeEngineOptions = {},
): Promise<IsolatedNodeEngineResult> {
  const fsMod = await runtimeDynamicImport<typeof import("node:fs")>(
    "node:" + "fs",
  );
  const pathMod = await runtimeDynamicImport<typeof import("node:path")>(
    "node:" + "path",
  );
  const urlMod = await runtimeDynamicImport<typeof import("node:url")>(
    "node:" + "url",
  );
  const cryptoMod = await runtimeDynamicImport<typeof import("node:crypto")>(
    "node:" + "crypto",
  );

  const hereDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
  const candidates = [
    pathMod.resolve(hereDir, "../.."),
    pathMod.resolve(hereDir, "../../.."),
    process.cwd(),
  ];
  const repoRoot =
    candidates.find((dir) =>
      fsMod.existsSync(pathMod.join(dir, "dist/wasm/gearbox3d-module-st.wasm")),
    ) ?? process.cwd();

  const variant: NodeEngineVariant = options.variant ?? "simd-st";
  let jsGluePath: string;
  let wasmPath: string;
  let variantLabel: string;

  if (variant === "simd-st") {
    jsGluePath =
      options.jsGluePath ??
      pathMod.join(repoRoot, "dist/wasm/gearbox3d-module-st.js");
    wasmPath =
      options.wasmPath ??
      pathMod.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm");
    variantLabel = "simd-st";
  } else if (variant === "scalar-st") {
    jsGluePath =
      options.jsGluePath ??
      pathMod.join(repoRoot, "dist/wasm/gearbox3d-module-scalar.js");
    wasmPath =
      options.wasmPath ??
      pathMod.join(repoRoot, "dist/wasm/gearbox3d-module-scalar.wasm");
    variantLabel = "scalar-st";
  } else {
    if (!options.jsGluePath || !options.wasmPath) {
      throw new MissingWasmArtifactError(
        "MISSING_WASM_ARTIFACT",
        options.wasmPath ?? options.jsGluePath ?? "",
        'Custom isolated Node engine requires both "jsGluePath" and "wasmPath".',
      );
    }
    jsGluePath = pathMod.resolve(options.jsGluePath);
    wasmPath = pathMod.resolve(options.wasmPath);
    variantLabel = `custom:${pathMod.basename(wasmPath)}`;
  }

  const missingCode =
    variant === "scalar-st"
      ? "MISSING_SCALAR_ARTIFACT"
      : "MISSING_WASM_ARTIFACT";
  if (!fsMod.existsSync(jsGluePath)) {
    throw new MissingWasmArtifactError(
      missingCode,
      jsGluePath,
      variant === "scalar-st"
        ? `Scalar WASM JS glue not found at ${jsGluePath}. Run "npm run build:cpp:scalar" first.`
        : `WASM JS glue not found at ${jsGluePath}.`,
    );
  }
  if (!fsMod.existsSync(wasmPath)) {
    throw new MissingWasmArtifactError(
      missingCode,
      wasmPath,
      variant === "scalar-st"
        ? `Scalar WASM binary not found at ${wasmPath}. Run "npm run build:cpp:scalar" first.`
        : `WASM binary not found at ${wasmPath}.`,
    );
  }

  const gearboxPath = pathMod.resolve(
    options.gearboxModulePath ?? pathMod.join(repoRoot, "dist/js/gearbox.js"),
  );
  if (!fsMod.existsSync(gearboxPath)) {
    throw new MissingWasmArtifactError(
      "MISSING_WASM_ARTIFACT",
      gearboxPath,
      `Gearbox3D wrapper module not found at ${gearboxPath}. Run "npm run build:ts" first.`,
    );
  }

  const gearboxMod = await runtimeDynamicImport<{
    World: new (cppWorld: any) => any;
    SHAPES: Gearbox3D["shapes"];
    BODY_TYPES: Gearbox3D["bodyTypes"];
    QUERY_FLAGS: Gearbox3D["queryFlags"];
    JOINT_TYPES: Gearbox3D["jointTypes"];
  }>(urlMod.pathToFileURL(gearboxPath).href);

  const glueMod = await runtimeDynamicImport<{
    default: (opts: Record<string, unknown>) => Promise<any>;
  }>(urlMod.pathToFileURL(jsGluePath).href);

  const binary = fsMod.readFileSync(wasmPath);
  const buildHash = cryptoMod
    .createHash("sha256")
    .update(binary)
    .digest("hex");

  const wasmModule = await glueMod.default({
    instantiateWasm(
      imports: WebAssembly.Imports,
      done: (instance: WebAssembly.Instance) => void,
    ) {
      WebAssembly.instantiate(binary, imports).then(({ instance }) =>
        done(instance),
      );
      return {};
    },
  });

  const WorldCtor = gearboxMod.World;
  const CppWorldCtor = wasmModule.World;
  if (!CppWorldCtor) {
    throw new Error(`WASM World constructor not found in ${jsGluePath}.`);
  }

  const getWasmMemory = (): number => {
    const buffer =
      wasmModule.HEAP8?.buffer ||
      wasmModule.HEAPU8?.buffer ||
      wasmModule.wasmMemory?.buffer ||
      wasmModule.buffer;
    return buffer ? buffer.byteLength : 0;
  };

  const isolatedEngine: Gearbox3D = {
    isInitialized: true,
    mode: "st",
    shapes: gearboxMod.SHAPES,
    bodyTypes: gearboxMod.BODY_TYPES,
    queryFlags: gearboxMod.QUERY_FLAGS,
    jointTypes: gearboxMod.JOINT_TYPES,
    _initCheck() {
      // Already initialized
    },
    async init() {
      // Already initialized in isolation
    },
    getWasmMemory,
    createWorld() {
      const world = new WorldCtor(new CppWorldCtor());
      world._wasmMemoryGetter = getWasmMemory;
      return world;
    },
  } as unknown as Gearbox3D;

  const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
  return {
    engine: isolatedEngine,
    runtime: {
      environment: "node",
      requestedMode: "st",
      actualMode: "st",
      crossOriginIsolated,
      sharedArrayBuffer,
    },
    buildHash,
    variantLabel,
    jsGluePath,
    wasmPath,
  };
}
