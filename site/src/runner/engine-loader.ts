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
