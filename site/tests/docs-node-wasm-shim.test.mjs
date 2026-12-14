/**
 * Docs check executes guide snippets against real ST WASM in Node.
 * Emscripten builds with ENVIRONMENT=web,worker ignore Module.wasmBinary and
 * only honor instantiateWasm (or HTTP fetch). This test locks that contract.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeNodeGearboxShim } from "../scripts/node-gearbox-shim.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const distJsPath = path.join(repoRoot, "dist/js/gearbox.js");
const distWasmPath = path.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm");

assert.ok(fs.existsSync(distJsPath), `missing ${distJsPath}`);
assert.ok(fs.existsSync(distWasmPath), `missing ${distWasmPath}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gearbox3d-docs-shim-"));
const shimPath = path.join(tmpDir, "gearbox3d-shim.mjs");

try {
	writeNodeGearboxShim(shimPath, {
		gearboxJsPath: distJsPath,
		wasmPath: distWasmPath,
	});
	assert.ok(fs.existsSync(shimPath), "shim file must be written");

	const shimSrc = fs.readFileSync(shimPath, "utf8");
	assert.match(
		shimSrc,
		/instantiateWasm/,
		"docs Node shim must use instantiateWasm (wasmBinary is ignored by ENVIRONMENT=web,worker builds)",
	);
	assert.doesNotMatch(
		shimSrc,
		/wasmBinary:/,
		"docs Node shim must not rely on wasmBinary",
	);

	const gearbox = (await import(pathToFileURL(shimPath).href)).default;
	await gearbox.init({ mode: "st" });
	assert.equal(gearbox.isInitialized, true);
	assert.equal(gearbox.mode, "st");

	const world = gearbox.createWorld();
	world.setGravity(0, -9.81, 0);
	world.setTimeStep(1 / 60);
	const body = world.createBody({
		id: 1,
		y: 2,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1,
	});
	world.step();
	assert.ok(Number.isFinite(body.y), "snippet-style step must yield finite Y");
	world.destroy();
	console.log("  [OK] docs Node WASM shim initializes and steps via instantiateWasm");
} finally {
	fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log("Docs Node WASM shim tests PASSED!");
