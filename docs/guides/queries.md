---
id: queries
title: Spatial Queries & Raycasts
section: Contacts, Constraints & Forces
order: 16
summary: Zero-copy 3D BVH spatial queries (queryAABB, queryRadius, queryRadiusBatch, raycast), QUERY_FLAGS, body exclusion, and result buffer lifetimes.
tags: [queries, bvh, raycast, queryAABB, queryRadius, queryRadiusBatch, spatial]
examples:
  - id: batch-spatial-queries
    label: Batch Spatial Queries
  - id: interactive-sandbox
    label: Interactive Sandbox
benchmarks:
  - id: batched-spatial-queries
    label: Batched Spatial Queries (128×200)
api:
  - World.queryAABB
  - World.queryRadius
  - World.queryRadiusBatch
  - World.shapeCast
  - World.shapeCastBatch
  - World.shapeCastBatchRaw
  - World.raycast
  - QUERY_FLAGS
---

# Spatial Queries & Raycasts

Gearbox3D queries the same 3D dynamic BVH used by broadphase, backed by **zero-copy reusable typed views** (`world.queryHits`, `world.rayHits`, `world.batchOffsets`) so AI perception, explosions, and mouse picking run without C++ -> JS array marshaling overhead.

## Shape casts

Sweep a point, sphere, capsule, cylinder, box or convex hull through stationary geometry. Supply the hull's `shapeHandle` for a pooled hull. The query leaves the simulation untouched and returns the first hit or `null`.

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.createBody({
  type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX,
  width: 0.1, height: 4, depth: 4,
});
const hit = world.shapeCast({
  shape: SHAPES.SPHERE, radius: 0.2,
  position: { x: -2.5, y: 0, z: 0 },
  translation: { x: 5, y: 0, z: 0 },
  skipSensors: true,
});
if (!hit || Math.abs(hit.fraction - 0.45) > 0.0001) throw new Error("Unexpected hit");
world.destroy();
```

Use `rotation` for the starting quaternion and `angularDelta` for world angular velocity multiplied by duration. Set `maxFraction` between 0 and 1 to shorten the path. Supply `exclude: body` to skip the source body. The result includes body and fixture wrappers and IDs, a point and a normal facing from the target toward the cast shape. Initial overlaps return fraction zero with a fallback normal. A stalled or iteration-limited sweep can report a conservative early hit.

`world.shapeCastBatch(queries, { mask, skipSensors })` returns one result per query. For reusable output, `world.shapeCastBatchRaw(queries, options)` returns the number of hits. Read rows in `[batchOffsets[i], batchOffsets[i + 1])`. Each hit uses two `queryHits` entries (internal fixture and body IDs) and seven `rayHits` floats (fraction, point XYZ, normal XYZ). Consume these views before another query or WASM heap growth.

## AABB, Radius, Batched Radius & Raycast Queries

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();

const target = world.createBody({
  id: 42,
  type: BODY_TYPES.FIXED_OBJECT,
  x: 0,
  y: 1,
  z: 0,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
});
world.step(); // Syncs BVH leaves

// 1. Exact 3D segment raycast from (-5, 1, 0) to (+5, 1, 0)
const hit = world.raycast(-5, 1, 0, 5, 1, 0);
if (!hit || hit.body.id !== target.id) {
  throw new Error(`Expected raycast hit on body 42, got ${hit?.body.id}`);
}

// 2. Sphere overlap query
const radHits = world.queryRadius(0, 1, 0, 1.2);
if (radHits.length < 1 || radHits[0].id !== target.id) {
  throw new Error("Expected queryRadius hit on body 42");
}

// 3. Single-crossing batched radius query
const batchHits = world.queryRadiusBatch([
  { x: 0, y: 1, z: 0, radius: 1.2 },
  { x: 20, y: 1, z: 0, radius: 1.0 },
]);
if (batchHits[0].length < 1 || batchHits[1].length !== 0) {
  throw new Error("Expected queryRadiusBatch hit on probe 0 only");
}

world.destroy();
```

## Defaults & Units

- Coordinates and radii are in **meters**.
- `raycast(x1, y1, z1, x2, y2, z2, opts?)` casts a finite segment from `(x1, y1, z1)` to `(x2, y2, z2)` and returns `{ body, fixture, fraction, x, y, z, nx, ny, nz } | null`, where `fraction` is in `[0, 1]`.
- `QueryOptions`: `mask = 0xFFFFFFFF`, `includeSensors`, `includeSleeping`, `uniqueBodies` (default `true` for overlap queries); `RaycastOptions` adds `exclude?: Body | null`.
- `QUERY_FLAGS`: bitmask flags controlling low-level BVH traversal filtering (`INCLUDE_SENSORS`, `INCLUDE_SLEEPING`, `UNIQUE_BODIES`, etc.).

## View Lifetimes & Lifecycle

The underlying zero-copy buffers (`world.queryHits`, `world.rayHits`, `world.batchOffsets`) are **reused across calls**. High-level helpers (`queryAABB`, `queryRadius`, `queryRadiusBatch`, `raycast`) materialize `Body` references before returning; if you read raw `world.queryHits` or `world.rayHits` directly, consume them before issuing the next query.

## Common Mistakes

- **Passing a unit direction + distance to `raycast` instead of segment endpoints `(x1, y1, z1, x2, y2, z2)`:** Compute `x2 = x1 + dx * maxDist` before calling `world.raycast()`.
- **Holding raw `world.queryHits` across multiple queries:** Subsequent queries overwrite the shared WASM query scratch buffer in-place.

## Performance Implications

For AI vision cones, projectile sweeps, or neighbor searches with dozens of probes per frame, **`world.queryRadiusBatch(queries)`** packs all probes into a contiguous WASM input buffer and executes all BVH traversals in **one** JS/WASM boundary crossing.
