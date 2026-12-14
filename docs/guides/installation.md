---
id: installation
title: Installation & Bundlers
section: Getting Started
order: 2
summary: Install Gearbox3D via npm or standalone bundle, configure WASM asset serving in Vite/esbuild/Webpack, and choose ST vs MT initialization modes.
tags: [install, npm, standalone, wasm, vite, bundler, init]
examples:
  - id: interactive-sandbox
    label: Interactive Sandbox
  - id: zero-gravity
    label: Zero Gravity Cluster
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
api:
  - Gearbox3D.init
  - Gearbox3D.createWorld
  - GearboxMode
---

# Installation & Bundlers

Gearbox3D ships both as an ESM npm package (`gearbox3d`) with full TypeScript declarations and as a self-contained browser script (`gearbox3d.js`) with inlined single-threaded WebAssembly for zero-config HTML demos.

## Install via npm

```bash
npm install gearbox3d
```

Import the default singleton and constants in TypeScript or ESM JavaScript:

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
const body = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 2,
  shape: SHAPES.SPHERE,
  radius: 0.5,
});
world.step();
if (!Number.isFinite(body.y)) throw new Error("Expected finite body Y");
world.destroy();
```

## Standalone Browser Bundle (`gearbox3d.js`)

For static pages, CodePen, or offline playgrounds without a bundler, load `gearbox3d.js` directly and read `window.gearbox3d`:

```html
<script src="gearbox3d.js"></script>
<script type="module">
  const engine = window.gearbox3d;
  await engine.init({ mode: "st" });
  const world = engine.createWorld();
  world.step();
  world.destroy();
</script>
```

## Bundler WASM Configuration

- **Vite:** Add `optimizeDeps: { exclude: ["gearbox3d"] }` so Vite preserves relative `.wasm` asset resolution instead of pre-bundling the Emscripten loader into `.vite/deps`.
- **esbuild / Rollup / Webpack 5:** Ensure `.wasm` files from `dist/wasm/` are copied alongside the emitted chunk or pass `{ wasmBinary: new Uint8Array(await res.arrayBuffer()) }` to `gearbox.init()`.
- **Node.js (20/22+):** Use `mode: "st"` or provide `wasmBinary` read via `fs.readFileSync()` when running in headless CI scripts.

## Defaults & Units

- `gearbox.init({ mode = "auto" })`: selects `"mt"` when `self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined"`, otherwise falls back to `"st"`.
- `mode: "st"`: always loads single-threaded SIMD128 WASM with zero COOP/COEP header requirements.
- `mode: "mt"`: requires COOP/COEP headers and throws immediately if unavailable rather than silently degrading.

## View Lifetimes & Lifecycle

`gearbox.init()` is idempotent—subsequent calls return the cached initialization promise. Once initialized, create and destroy any number of independent `World` instances via `gearbox.createWorld()` and `world.destroy()`.

## Common Mistakes

- **Serving `.wasm` with the wrong MIME type:** Browsers require `application/wasm` for streaming instantiation (`WebAssembly.instantiateStreaming`).
- **Passing `mode: "mt"` on GitHub Pages without COOP/COEP headers:** Use `mode: "auto"` or `mode: "st"` on static hosts that do not send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. See [Threading (ST vs MT)](threading.md).

## Performance Implications

Loading the WASM binary once at application boot (`await gearbox.init()`) amortizes compilation time across level reloads. Reusing one initialized module with `world.clear()` or fresh `createWorld()` instances avoids repeated WASM instantiation overhead.
