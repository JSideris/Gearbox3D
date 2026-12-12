import gearbox, { type GearboxMode } from "./engine.js";
export * from "./gearbox.js";

/**
 * Standalone CDN entry point (salvaged from Gearbox2D).
 * Bundled by esbuild with the ST WASM + ST->MT binary delta patch inlined as Base64.
 */

declare const __WASM_MT_PATCH_BASE64__: string | undefined;
declare const __WASM_ST_BASE64__: string | undefined;

const inlinedWasmMTPatchBase64 =
  typeof __WASM_MT_PATCH_BASE64__ !== "undefined"
    ? __WASM_MT_PATCH_BASE64__
    : null;
const inlinedWasmSTBase64 =
  typeof __WASM_ST_BASE64__ !== "undefined" ? __WASM_ST_BASE64__ : null;

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

function decodePatch(stData: Uint8Array, patchData: Uint8Array): Uint8Array {
  const view = new DataView(
    patchData.buffer,
    patchData.byteOffset,
    patchData.byteLength,
  );
  const targetSize = view.getUint32(0, false);
  const outData = new Uint8Array(targetSize);

  let pIdx = 4;
  let oIdx = 0;
  while (pIdx < patchData.length) {
    const opcode = patchData[pIdx++];
    if (opcode === 1) {
      const offset =
        (patchData[pIdx] << 16) |
        (patchData[pIdx + 1] << 8) |
        patchData[pIdx + 2];
      pIdx += 3;
      const length = view.getUint16(pIdx, false);
      pIdx += 2;
      outData.set(stData.subarray(offset, offset + length), oIdx);
      oIdx += length;
    } else if (opcode === 2) {
      const length = view.getUint16(pIdx, false);
      pIdx += 2;
      outData.set(patchData.subarray(pIdx, pIdx + length), oIdx);
      pIdx += length;
      oIdx += length;
    } else {
      throw new Error(`Unknown patch opcode: ${opcode}`);
    }
  }
  return outData;
}

const originalInit = gearbox.init.bind(gearbox);
gearbox.init = async (
  options: {
    wasmBinary?: Uint8Array;
    mode?: GearboxMode;
    instantiateWasm?: any;
  } = {},
) => {
  if (options.wasmBinary || options.instantiateWasm) {
    return originalInit(options);
  }

  const requestedMode = options.mode || "auto";
  const isIsolated =
    typeof self !== "undefined" && (self as any).crossOriginIsolated;
  const supportsThreads =
    isIsolated && typeof SharedArrayBuffer !== "undefined";
  const useMT =
    requestedMode === "mt" || (requestedMode === "auto" && supportsThreads);

  if (inlinedWasmSTBase64) {
    const stBinary = base64ToUint8Array(inlinedWasmSTBase64);
    if (useMT && inlinedWasmMTPatchBase64) {
      const patchBinary = base64ToUint8Array(inlinedWasmMTPatchBase64);
      const mtBinary = decodePatch(stBinary, patchBinary);
      return originalInit({ wasmBinary: mtBinary, ...options });
    }
    return originalInit({ wasmBinary: stBinary, ...options });
  }
  return originalInit(options);
};

if (typeof window !== "undefined") {
  (window as any).gearbox3d = gearbox;
}

export default gearbox;
