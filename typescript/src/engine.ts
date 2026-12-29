import { SHAPES, BODY_TYPES, QUERY_FLAGS, JOINT_TYPES } from "./constants.js";
import { World, type WorldSnapshot } from "./world.js";
import type { WasmModule, CppWorld } from "./wasm-types.js";

export type GearboxMode = "auto" | "mt" | "st";

export class Gearbox3D {
  isInitialized = false;
  mode: "mt" | "st" = "st";

  shapes = SHAPES;
  bodyTypes = BODY_TYPES;
  queryFlags = QUERY_FLAGS;
  jointTypes = JOINT_TYPES;

  private _module: WasmModule | null = null;
  private _worldC: { new (): CppWorld } | null = null;
  private _initPromise: Promise<void> | null = null;

  _initCheck() {
    if (!this.isInitialized)
      throw new Error(
        "Gearbox3D is not initialized. Call and await init() first.",
      );
  }

  async init(
    options: {
      wasmBinary?: Uint8Array;
      mode?: GearboxMode;
      instantiateWasm?: any;
    } = {},
  ) {
    if (this.isInitialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      const requestedMode = options.mode || "auto";
      const isIsolated =
        typeof self !== "undefined" && (self as any).crossOriginIsolated;
      const supportsThreads =
        isIsolated && typeof SharedArrayBuffer !== "undefined";

      let useMT = false;
      if (requestedMode === "mt") {
        if (!supportsThreads) {
          throw new Error(
            "Gearbox3D: Multithreading requested but cross-origin isolation is not enabled or SharedArrayBuffer is not supported.",
          );
        }
        useMT = true;
      } else if (requestedMode === "st") {
        useMT = false;
      } else {
        if (supportsThreads) {
          useMT = true;
        } else {
          if (typeof window !== "undefined") {
            console.warn(
              "Gearbox3D: Cross-origin isolation is not enabled. Falling back to single-threaded mode. " +
                "To enable multithreading, send COOP/COEP headers or explicitly pass mode: 'st' to init().",
            );
          }
          useMT = false;
        }
      }

      this.mode = useMT ? "mt" : "st";

      let gearboxModule: any;
      if (useMT) {
        // @ts-ignore
        gearboxModule = (await import("../../dist/wasm/gearbox3d-module-mt.js"))
          .default;
      } else {
        // @ts-ignore
        gearboxModule = (await import("../../dist/wasm/gearbox3d-module-st.js"))
          .default;
      }

      // Emscripten ENVIRONMENT=web,worker builds ignore Module.wasmBinary and
      // only honor instantiateWasm (or HTTP fetch). Bridge wasmBinary here so
      // Node docs checks and the standalone CDN inlined-bytes path both work.
      const moduleOptions: {
        wasmBinary?: Uint8Array;
        instantiateWasm?: any;
        [key: string]: unknown;
      } = { ...options };
      if (moduleOptions.wasmBinary && !moduleOptions.instantiateWasm) {
        const binary = moduleOptions.wasmBinary;
        delete moduleOptions.wasmBinary;
        moduleOptions.instantiateWasm = (
          imports: WebAssembly.Imports,
          done: (instance: WebAssembly.Instance) => void,
        ) => {
          WebAssembly.instantiate(binary, imports).then((result) => {
            const instantiated = result as
              | WebAssembly.Instance
              | WebAssembly.WebAssemblyInstantiatedSource;
            done(
              "instance" in instantiated
                ? instantiated.instance
                : instantiated,
            );
          });
          return {};
        };
      }

      const Module = (await gearboxModule(moduleOptions)) as WasmModule;
      this._module = Module;
      this._worldC = Module.World;
      this.isInitialized = true;
    })();

    return this._initPromise;
  }

  getWasmMemory(): number {
    this._initCheck();
    if (!this._module) return 0;
    const buffer =
      this._module.HEAP8?.buffer ||
      this._module.HEAPU8?.buffer ||
      this._module.wasmMemory?.buffer ||
      this._module.buffer;
    return buffer ? buffer.byteLength : 0;
  }

  createWorldFromSnapshot(snapshot: WorldSnapshot): World {
    const world = this.createWorld();
    try {
      world.restoreSnapshot(snapshot);
      return world;
    } catch (error) {
      world.destroy();
      throw error;
    }
  }

  createWorld(): World {
    this._initCheck();
    if (!this._worldC) throw new Error("WASM World constructor not found.");
    const world = new World(new this._worldC());
    world._wasmMemoryGetter = () => this.getWasmMemory();
    return world;
  }
}

const gearbox = new Gearbox3D();
export default gearbox;
