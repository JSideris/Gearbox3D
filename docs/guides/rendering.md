---
id: rendering
title: Rendering & Debug Renderer
section: Architecture & Integration
order: 17
summary: Integrating Gearbox3DDebugRenderer with Three.js or WebGPU, zero-copy transform sync, instancing from bodyFloats, render interpolation, and GPU resource disposal.
tags: [rendering, threejs, webgpu, debug-renderer, instancing, interpolation, dispose]
examples:
  - id: interactive-sandbox
    label: Interactive Sandbox
  - id: terrain-and-shapes
    label: Terrain & Pooled Shapes
  - id: cargo-harbour
    label: Movable-Cargo Harbour (Flagship)
benchmarks:
  - id: box-pyramid
    label: Box Pyramid
api:
  - Gearbox3DDebugRenderer
  - DebugRendererOptions
  - ThreeLike
  - World.bodyFloats
---

# Rendering & Debug Renderer

Gearbox3D is renderer-agnostic and keeps zero runtime dependency on Three.js. For rapid prototyping and debugging, it exports `Gearbox3DDebugRenderer`, which accepts any `ThreeLike` namespace (compatible with both Three.js WebGL and WebGPU renderers).

## Using `Gearbox3DDebugRenderer` with Three.js

```ts compile
import gearbox, { Gearbox3DDebugRenderer, BODY_TYPES, SHAPES } from "gearbox3d";
import type { ThreeLike } from "gearbox3d";

export async function mountDebugScene(THREE: ThreeLike, scene: any) {
  await gearbox.init({ mode: "st" });
  const world = gearbox.createWorld();
  world.setGravity(0, -9.81, 0);

  world.createBody({
    id: 1,
    type: BODY_TYPES.FIXED_OBJECT,
    shape: SHAPES.PLANE,
  });
  world.createBody({
    id: 2,
    type: BODY_TYPES.DYNAMIC_OBJECT,
    y: 4,
    shape: SHAPES.BOX,
    width: 1,
    height: 1,
    depth: 1,
  });

  const debugRenderer = new Gearbox3DDebugRenderer(THREE, scene, world, {
    wireframe: false,
    showWater: true,
    showJoints: true,
  });

  // In your animation loop, pass interpolation alpha in [0, 1]
  world.step();
  debugRenderer.sync(1.0);

  // Clean up both GPU geometries/materials and WASM world memory
  debugRenderer.dispose();
  world.destroy();
}
```

## Zero-Copy SoA Transform Sync (Production Rendering)

For production scenes with `InstancedMesh` or custom WebGPU vertex buffers, read directly from `world.bodyFloats` using the SoA column offsets (`BODY_X_OFFSET..BODY_QW_OFFSET`):

```ts exec
import gearbox, {
  BODY_TYPES,
  BODY_X_OFFSET,
  BODY_Y_OFFSET,
  BODY_Z_OFFSET,
  SHAPES,
} from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
for (let i = 0; i < 4; i++) {
  world.createBody({
    id: i + 1,
    type: BODY_TYPES.DYNAMIC_OBJECT,
    x: i * 1.5,
    y: 2,
    z: 0,
    shape: SHAPES.SPHERE,
    radius: 0.4,
  });
}
world.step();

const floats = world.bodyFloats;
const count = world.getBodyCount();
const positions = new Float32Array(count * 3);
for (let slot = 0; slot < count; slot++) {
  positions[slot * 3 + 0] = floats.get(slot, BODY_X_OFFSET);
  positions[slot * 3 + 1] = floats.get(slot, BODY_Y_OFFSET);
  positions[slot * 3 + 2] = floats.get(slot, BODY_Z_OFFSET);
}
if (positions.length !== 12 || !Number.isFinite(positions[1])) {
  throw new Error("Expected 4 synced body positions");
}
world.destroy();
```

## Defaults & Units

- `DebugRendererOptions`: `wireframe = false`, `showWater = true`, `showJoints = true`.
- `debugRenderer.sync(alpha = 1.0)`: `alpha = 1.0` snaps to current step poses; `0 <= alpha < 1` interpolates linearly in position and shortest-path slerp in quaternion from `prevX..prevQw`.
- Right-handed Y-up coordinates match Three.js directly with zero axis flipping.

## View Lifetimes & Lifecycle

`Gearbox3DDebugRenderer.sync()` automatically creates meshes for newly spawned bodies/fixtures and disposes geometries and materials for removed bodies/fixtures. Call `debugRenderer.dispose()` before calling `world.destroy()` when tearing down a viewport so zero GPU geometries or materials leak.

## Common Mistakes

- **Forgetting `debugRenderer.dispose()` on route/scene changes:** Leaves orphaned `BufferGeometry` and `MeshStandardMaterial` objects on the WebGL context.
- **Mapping `InstancedMesh` slots by `body.index` without refreshing on `removeBody()`:** Remember swap-and-pop moves the last body into the deleted slot; re-index instanced buffers from live `Body` slots each frame.

## Performance Implications

Batch identical dynamic primitives (such as 100+ marbles or crates) into a single Three.js `InstancedMesh` updated directly from `world.bodyFloats`—reducing hundreds of draw calls down to 1 draw call per shape/material group.
