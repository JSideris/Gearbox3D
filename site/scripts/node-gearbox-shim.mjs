/**
 * Node bootstrap for dist/js/gearbox.js against a real ST WASM binary.
 *
 * Emscripten builds with ENVIRONMENT='web,worker' do not honor Module.wasmBinary
 * in createWasm — they only accept instantiateWasm or HTTP fetch. Node's fetch
 * cannot load file:// WASM URLs, so docs/snippet runners must use instantiateWasm
 * (same contract as scripts/wasm-smoke-test.mjs).
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * @param {string} shimPath Absolute path for the generated ESM shim.
 * @param {{ gearboxJsPath: string, wasmPath: string }} paths
 */
export function writeNodeGearboxShim(shimPath, { gearboxJsPath, wasmPath }) {
	const gearboxUrl = pathToFileURL(gearboxJsPath).href;
	const wasmPathJson = JSON.stringify(wasmPath);
	const gearboxUrlJson = JSON.stringify(gearboxUrl);
	fs.writeFileSync(
		shimPath,
		[
			`import fs from "node:fs";`,
			`import gearbox from ${gearboxUrlJson};`,
			`const wasmBytes = fs.readFileSync(${wasmPathJson});`,
			`const origInit = gearbox.init.bind(gearbox);`,
			`gearbox.init = (opts = {}) =>`,
			`  opts.instantiateWasm`,
			`    ? origInit({ ...opts, mode: opts.mode ?? "st" })`,
			`    : origInit({`,
			`        ...opts,`,
			`        mode: "st",`,
			`        instantiateWasm(imports, done) {`,
			`          WebAssembly.instantiate(wasmBytes, imports).then(({ instance }) => done(instance));`,
			`          return {};`,
			`        },`,
			`      });`,
			`export * from ${gearboxUrlJson};`,
			`export default gearbox;`,
		].join("\n") + "\n",
		"utf8",
	);
}
