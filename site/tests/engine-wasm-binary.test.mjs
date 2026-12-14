/**
 * gearbox.init({ wasmBinary }) must work in Node even though Emscripten
 * ENVIRONMENT=web,worker builds ignore Module.wasmBinary and only honor
 * instantiateWasm / HTTP fetch.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const distJsPath = path.join(repoRoot, "dist/js/gearbox.js");
const distWasmPath = path.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm");

assert.ok(fs.existsSync(distJsPath), `missing ${distJsPath}`);
assert.ok(fs.existsSync(distWasmPath), `missing ${distWasmPath}`);

const wasmBinary = new Uint8Array(fs.readFileSync(distWasmPath));
const gearbox = (await import(pathToFileURL(distJsPath).href)).default;

await gearbox.init({ mode: "st", wasmBinary });
assert.equal(gearbox.isInitialized, true);
assert.equal(gearbox.mode, "st");

const world = gearbox.createWorld();
world.setTimeStep(1 / 60);
world.step();
world.destroy();

console.log("  [OK] gearbox.init({ wasmBinary }) works via engine instantiateWasm bridge");
console.log("Engine wasmBinary bridge tests PASSED!");
