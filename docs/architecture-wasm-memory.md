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

Deleting a body or fixture (`world.removeObject()`) swaps the last active slot into the vacated slot in both the pointer list (`bodiesList` / `fixturesList`) and every SoA column, then pops the tail. Active slots are always dense in `[0, count)` with zero holes, keeping SIMD loops tight.

TypeScript tracks internal IDs separately from dense slot indices:
- `world.syncIndices()` updates every live wrapper's `index` after removal.
- `world.defragmentInternalIds()` compacts monotonic internal IDs when approaching `maxInternalIdThreshold` (salvaged directly from Gearbox2D).
- `world.ensureViews()` detects WASM heap growth (`HEAP8.buffer.byteLength` changes or detached TypedArrays) and refreshes all `BufferView`s transparently.

## Why 3D Splits Out `ShapePool`

In Gearbox2D, polygons have at most 8 vertices and fit inline in `FIXTURE_FDATA`. In 3D, convex hulls can have dozens of vertices/faces, and triangle meshes or heightfields can have thousands of triangles.

Gearbox3D keeps `liveFixtureFloatData` lean (24 floats: local transform, primitive extents, material, world AABB) and stores variable-size 3D geometry in `World::shapePool` (`cpp/include/shape-pool.h`). Fixtures reference pooled shapes via `FIXTURE_IDATA_SHAPE_HANDLE` (`-1` for analytical primitives) and release their handle automatically on destruction.
