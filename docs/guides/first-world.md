---
id: first-world
title: Your First World
section: Getting Started
order: 3
summary: Initialize Gearbox3D, configure gravity and timestep, create fixed and dynamic rigid bodies, step the simulation, and read zero-copy transforms.
tags: [quickstart, world, createBody, step, gravity, tutorial]
examples:
  - id: interactive-sandbox
    label: Interactive Sandbox
  - id: sphere-drop
    label: Sphere Drop Cascade
  - id: box-tower
    label: Box Tower
benchmarks:
  - id: elastic-sphere-bounce
    label: Elastic Sphere Bounce
api:
  - Gearbox3D.createWorld
  - World.setGravity
  - World.setTimeStep
  - World.createBody
  - World.step
  - World.destroy
---

# Your First World

Building a 3D physics world in Gearbox3D takes five steps: initialize the WASM runtime, create a `World`, add static and dynamic bodies, step the world at a fixed timestep, and read live transforms straight from the SoA heap.

## Complete Walkthrough

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });

const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setTimeStep(1 / 60);

// Static ground plane at y = 0 facing +Y
world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  x: 0,
  y: 0,
  z: 0,
  shape: SHAPES.PLANE,
  nx: 0,
  ny: 1,
  nz: 0,
  restitution: 0.4,
  sFriction: 0.6,
  kFriction: 0.5,
});

// Dynamic 1 m cube dropped from y = 5 m
const crate = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 0,
  y: 5,
  z: 0,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 1.0,
  restitution: 0.1,
});

for (let step = 0; step < 180; step++) {
  world.step();
}

// Crate settles on top of the plane near y = 0.5 m
if (Math.abs(crate.y - 0.5) > 0.08) {
  throw new Error(`Expected crate near y = 0.5 m, got ${crate.y}`);
}

world.destroy();
```

## Defaults & Units

- `world.setGravity(0, -9.81, 0)`: standard Earth gravity in m/s² along `-Y`.
- `world.setTimeStep(1 / 60)`: fixed `60 Hz` step (`dt = 0.016667` s).
- `width`, `height`, `depth` on `SHAPES.BOX` specify **full** extents in meters (`hx = width / 2`, `hy = height / 2`, `hz = depth / 2`).
- `density` defaults to `1.0` kg/m³ when omitted; `mass` is computed automatically from shape volume × density unless overridden.

## View Lifetimes & Lifecycle

`crate.x`, `crate.y`, `crate.z`, and `crate.qx..qw` read live `Float32Array` memory through `RowView`. The `crate` wrapper remains valid until you call `world.removeBody(crate)`, `world.clear()`, or `world.destroy()`. Always call `world.destroy()` when disposing a scene so WASM memory is released.

## Common Mistakes

- **Using half-extents for `width`/`height`/`depth`:** Use `width`/`height`/`depth` for full box dimensions, or `hx`/`hy`/`hz` if you prefer half-extents.
- **Forgetting `type: BODY_TYPES.FIXED_OBJECT` for floors:** Default body type is `DYNAMIC_OBJECT`; a ground plane without `FIXED_OBJECT` will not behave as a static boundary.
- **Stepping with raw `requestAnimationFrame` delta time:** Always feed a fixed `dt` via an accumulator loop; see [Fixed-Step Loops](fixed-step-loops.md).

## Performance Implications

Every `world.step()` runs entirely inside compiled C++17 WebAssembly with 4-wide SIMD. Avoid allocating temporary objects per body per frame when copying `body.x/y/z` and `body.qx/qy/qz/qw` into your renderer.
