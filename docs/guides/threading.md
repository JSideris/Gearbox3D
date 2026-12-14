---
id: threading
title: Threading (ST vs MT Pthreads)
section: Architecture & Integration
order: 20
summary: Emscripten single-threaded vs multithreaded pthreads WASM builds, COOP/COEP cross-origin isolation headers, mode selection, and static host fallbacks.
tags: [threading, mt, st, pthreads, sharedarraybuffer, coop, coep, wasm]
examples:
  - id: multi-island-sleep-stress
    label: Multi-Island Sleep Stress
benchmarks:
  - id: independent-collision-pairs
    label: Independent Collision Pairs
  - id: dense-sphere-pile
    label: Dense Sphere Pile
api:
  - Gearbox3D.init
  - Gearbox3D.mode
  - GearboxMode
---

# Threading (ST vs MT Pthreads)

Gearbox3D builds two Emscripten WebAssembly flavors from the same C++17 core:
- **Single-Threaded (`st`):** Runs everywhere (including static hosts like GitHub Pages) with full 4-wide Highway SIMD128 and bit-exact determinism.
- **Multithreaded (`mt`):** Adds Emscripten pthreads (`ThreadPool`) to parallelize independent islands and broadphase work across Web Workers when `SharedArrayBuffer` is enabled.

## Selecting Threading Mode at Initialization

```ts exec
import gearbox from "gearbox3d";

// Explicitly select ST for guaranteed compatibility without COOP/COEP headers
await gearbox.init({ mode: "st" });
if (gearbox.mode !== "st") {
  throw new Error(`Expected st mode, got ${gearbox.mode}`);
}
const world = gearbox.createWorld();
world.step();
world.destroy();
```

## Required HTTP Headers for MT Mode

Browsers gate `SharedArrayBuffer` behind **cross-origin isolation**. Serve your HTML entry document with both response headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Verify in DevTools that `window.crossOriginIsolated === true`. When those headers are absent:
- `gearbox.init({ mode: "auto" })` logs a warning and falls back to `"st"`.
- `gearbox.init({ mode: "mt" })` throws an explicit error (zero silent fallback).

## Defaults & Units

- Default `mode`: `"auto"` (selects `"mt"` iff `self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined"`, else `"st"`).
- `gearbox.mode`: read-only `"mt" | "st"` reflecting the active loaded WASM runtime.

## View Lifetimes & Lifecycle

Threading mode is locked once `gearbox.init()` resolves for the lifetime of the JS realm. To run ST and MT side-by-side in the same page (as on the Compare route), host each build in its own isolated `<iframe>` or Web Worker.

## Common Mistakes

- **Expecting MT to activate on plain GitHub Pages without a COOP/COEP service worker:** GitHub Pages does not send COOP/COEP headers by default, so `mode: "auto"` cleanly runs ST SIMD128.
- **Expecting MT to be faster on tiny 10-body scenes:** Worker wakeup synchronization costs tens of microseconds; MT shines on large multi-island worlds (hundreds to thousands of active bodies).

## Performance Implications

Both ST and MT builds execute identical 4-wide Highway SIMD128 instructions inside C++. ST mode avoids thread-pool synchronization overhead and delivers bit-exact cross-browser determinism, while MT mode scales multi-island throughput across CPU cores.
