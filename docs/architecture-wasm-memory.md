---
id: architecture-wasm-memory
title: WASM Memory, SoA Slots & ShapePool
section: Architecture & Integration
order: 18
summary: Dense Structure-of-Arrays (SoA) WASM buffers, zero-copy BufferView/RowView accessors, heap growth refresh, swap-and-pop slots, and ShapePool handle lifecycle.
tags: [wasm, memory, soa, shapepool, bufferview, swap-and-pop]
examples:
  - id: swap-and-pop-identity
    label: Swap-and-Pop Identity
  - id: terrain-and-shapes
    label: Terrain & Pooled Shapes
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall (1,000 Bodies)
api:
  - BufferView
  - RowView
  - World.getMemoryUsage
  - World.defragmentInternalIds
  - MAX_BODIES
  - MAX_FIXTURES
---

# WASM Memory, SoA Slots & ShapePool

Gearbox3D carries forward Gearbox2D's zero-copy WASM/TypeScript memory architecture so that reading thousands of transforms for WebGL/WebGPU instanced rendering costs zero serialization or copying.

## Fixed-Capacity Dense SoA Buffers

Upon `new World()`, C++ pre-allocates contiguous Structure-of-Arrays (SoA) vectors:

| Buffer | Stride | Fields / Object | Approx Size |
| --- | --- | --- | --- |
| `liveBodyFloatData` | `MAX_BODIES` (10,000) | 64 floats | 2.56 MB |
| `liveBodyIntData` | `MAX_BODIES` (10,000) | 4 ints | 160 KB |
| `liveFixtureFloatData` | `MAX_FIXTURES` (10,000) | 24 floats | 960 KB |
| `liveFixtureIntData` | `MAX_FIXTURES` (10,000) | 8 ints | 320 KB |

Every column `offset` is contiguous in memory: `index = offset * STRIDE + slotIndex`.
This enables:
1. **4-wide WASM SIMD128** loads/stores across 4 bodies at once (`world-simd.cpp`).
2. **Zero-copy TypeScript access** via `BufferView` and `RowView` (`BufferAccessor.ts`).
3. **Direct GPU uploads** (positions `X/Y/Z` and quaternions `QX/QY/QZ/QW` sit in contiguous `Float32Array` slices).

## Swap-and-Pop Slot Management

Deleting a body or fixture (`world.removeBody()`) swaps the last active slot into the vacated slot in both the pointer list (`bodiesList` / `fixturesList`) and every SoA column, then pops the tail. Active slots are always dense in `[0, count)` with zero holes, keeping SIMD loops tight.

TypeScript tracks internal IDs separately from dense slot indices:
- `world.syncIndices()` updates every live wrapper's `index` after removal.
- `world.defragmentInternalIds()` compacts monotonic internal IDs when approaching `maxInternalIdThreshold` (salvaged directly from Gearbox2D).
- `world.ensureViews()` detects WASM heap growth (`HEAP8.buffer.byteLength` changes or detached TypedArrays) and refreshes all `BufferView`s transparently.

## Why 3D Splits Out `ShapePool`

In Gearbox2D, polygons have at most 8 vertices and fit inline in `FIXTURE_FDATA`. In 3D, convex hulls can have dozens of vertices/faces, and triangle meshes or heightfields can have thousands of triangles.

Gearbox3D keeps `liveFixtureFloatData` lean (24 floats: local transform, primitive extents, material, world AABB) and stores variable-size 3D geometry in `World::shapePool` (`cpp/include/shape-pool.h`). Fixtures reference pooled shapes via `FIXTURE_IDATA_SHAPE_HANDLE` (`-1` for analytical primitives) and release their handle automatically on destruction.

## Defaults & Units

- `MAX_BODIES = 10000`, `MAX_FIXTURES = 10000`
- `BODY_SIZE_F = 64` (`Float32`), `BODY_SIZE_I = 4` (`Int32`)
- `FIXTURE_SIZE_F = 24` (`Float32`), `FIXTURE_SIZE_I = 8` (`Int32`)
- `world.getMemoryUsage()` reports total estimated world + JS wrapper memory usage in bytes (pair with `gearbox.getWasmMemory()` for linear WASM heap size).

## View Lifetimes & Lifecycle

`BufferView` wraps a `Float32Array` or `Int32Array` backed directly by the WASM `ArrayBuffer`. Whenever `WebAssembly.Memory.grow()` runs, previous TypedArray views detach. Calling `world.bodyFloats`, `body.x`, or `world.ensureViews()` refreshes the backing slices automatically. Never store raw `world.bodyFloats.data` references across `createBody()`, `createConvexHullShape()`, or `step()` calls.

## Common Mistakes

- **Indexing SoA columns by `body.id` instead of `body.index`:** `body.id` is your user external ID; SoA columns are indexed by dense slot `body.index`, which changes when another body is removed via swap-and-pop.
- **Holding detached `Float32Array` references:** Always re-read `.data` or use `world.bodyFloats.get(body.index, BODY_X_OFFSET)` per frame.

## Performance Implications

Direct SoA reads avoid Embind object marshaling per body per frame. For high body counts, reading `world.bodyFloats` in a tight loop over `0 .. world.getBodyCount() - 1` keeps JS GC allocations at zero.

## Verified Zero-Copy SoA Inspection Snippet

```ts exec
import gearbox, { BODY_TYPES, BODY_Y_OFFSET, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
const b1 = world.createBody({
  id: 10,
  y: 2.5,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  shape: SHAPES.SPHERE,
  radius: 0.5,
});
const b2 = world.createBody({
  id: 20,
  y: 5.0,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  shape: SHAPES.SPHERE,
  radius: 0.5,
});

// Remove b1 -> b2 swaps into slot 0 while keeping external id 20
world.removeBody(b1);
const yFromSoa = world.bodyFloats.get(b2.index, BODY_Y_OFFSET);
const memBytes = world.getMemoryUsage();
const wasmBytes = gearbox.getWasmMemory();
if (b2.index !== 0 || Math.abs(yFromSoa - 5.0) > 1e-4 || memBytes <= 0 || wasmBytes <= 0) {
  throw new Error("SoA swap-and-pop verification failed");
}
world.destroy();
```
