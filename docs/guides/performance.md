---
id: performance
title: Performance & Highway SIMD
section: Architecture & Integration
order: 21
summary: 4-wide Highway WASM SIMD128 architecture, island sleeping, solver iteration tuning, batched queries, and opt-in diagnostics overhead control.
tags: [performance, simd, highway, sleeping, profiling, diagnostics, tuning]
examples:
  - id: multi-island-sleep-stress
    label: Multi-Island Sleep Stress
  - id: batch-spatial-queries
    label: Batch Spatial Queries
benchmarks:
  - id: box-pyramid
    label: Box Pyramid (55 Boxes)
  - id: dense-sphere-pile
    label: Dense Sphere Pile
  - id: spring-lattice
    label: Spring Lattice (210 Springs)
  - id: batched-spatial-queries
    label: Batched Spatial Queries
api:
  - World.setVelocityIterations
  - World.setPositionIterations
  - World.setVelocitySubSteps
  - World.setDiagnosticsEnabled
  - World.queryRadiusBatch
  - World.getMemoryUsage
---

# Performance & Highway SIMD

Gearbox3D is designed for predictable real-time frame budgets in WebAssembly: single-pass PGS solving, dense SoA memory, Google Highway 4-wide SIMD128, DFS island sleeping, and zero-copy typed views.

## Tuning Levers & Profiling Checklist

1. **Keep sleeping enabled (`canSleep: true`):** Settled bodies form sleeping islands that skip integration and contact solving until disturbed.
2. **Use `queryRadiusBatch` for multi-probe perception:** Avoid `for (let i = 0; i < 100; i++) world.queryRadius(...)` loops across the JS/WASM boundary.
3. **Choose the right iteration/substep budget:** Default `velocityIterations = 8`, `positionIterations = 3`, `velocitySubSteps = 1` handles most scenes cleanly. Raise `velocityIterations` to `10–12` for tall stacks or high mass ratios; raise `velocitySubSteps` to `2` only when fast projectiles or very stiff springs demand smaller substeps.
4. **Keep opt-in diagnostics disabled in production:** `world.setDiagnosticsEnabled(false)` (the default) compiles down to a single boolean branch with zero contact/island snapshot overhead.

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setVelocityIterations(8);
world.setPositionIterations(3);
world.setDiagnosticsEnabled(false);

world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE });
for (let i = 0; i < 16; i++) {
  world.createBody({
    id: 10 + i,
    type: BODY_TYPES.DYNAMIC_OBJECT,
    x: (i % 4) * 1.5,
    y: 1.0 + Math.floor(i / 4) * 1.2,
    z: 0,
    shape: SHAPES.BOX,
    width: 0.9,
    height: 0.9,
    depth: 0.9,
    canSleep: true,
  });
}

for (let s = 0; s < 120; s++) world.step();
const memBytes = world.getMemoryUsage();
if (memBytes <= 0) throw new Error("Expected positive memory estimate");
world.destroy();
```

## Defaults & Units

- `velocityIterations = 8`, `positionIterations = 3`, `velocitySubSteps = 1`.
- `diagnosticsEnabled = false` (`world.setDiagnosticsEnabled(bool)`).
- SIMD lane width: 4 `float32` lanes (`128`-bit WASM SIMD128 via Google Highway).

## View Lifetimes & Lifecycle

`world.getMemoryUsage()` returns total estimated memory usage in bytes without mutating simulation state. Toggling `setDiagnosticsEnabled(true/false)` is safe at any step without invalidating `BufferView`s.

## Common Mistakes

- **Setting `canSleep: false` globally:** Forces every resting floor crate to run full narrowphase and PGS every frame. Reserve `canSleep: false` for active motors, player characters, and floating hulls.
- **Leaving `setDiagnosticsEnabled(true)` enabled during benchmarks:** Diagnostic snapshots serialize contact/island arrays per step for inspection tools and should stay off in production loops.

## Performance Implications

Graph-colored 4-wide SIMD contact and spring batches deliver consistent throughput without solver divergence, verified against the scalar WASM diagnostic build (`npm run build:cpp:scalar`) in the Compare route.
