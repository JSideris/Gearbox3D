---
id: lifecycle
title: Lifecycle & Slot Management
section: Conventions & Core
order: 7
summary: World creation, clear vs destroy, swap-and-pop body removal, internal ID defragmentation, and ShapePool handle release.
tags: [lifecycle, destroy, clear, removeBody, swap-and-pop, defragment, shapepool]
examples:
  - id: swap-and-pop-identity
    label: Swap-and-Pop Identity
  - id: disappearing-floor
    label: Disappearing Floor
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
api:
  - World.removeBody
  - World.removeJoint
  - World.takeSnapshot
  - World.restoreSnapshot
  - World.createSnapshotBuffer
  - World.writeSnapshot
  - World.clear
  - World.destroy
  - World.defragmentInternalIds
  - World.releaseShape
---

# Lifecycle & Slot Management

Gearbox3D stores active bodies and fixtures in dense, contiguous Structure-of-Arrays (SoA) buffers backed by WebAssembly memory. Understanding creation, removal, swap-and-pop slot moves, and explicit destruction prevents memory leaks and stale-index bugs.

## Swap-and-Pop Body Removal & Cleanup

When you call `world.removeBody(body)`:
1. C++ detaches connected joints, wakes contacting neighbors so resting stacks don't float in mid-air, frees any pooled shape handles referenced only by that body's fixtures, and removes its leaves from the 3D BVH.
2. The last active body in the dense SoA array swaps into the vacated slot, and the count decrements by 1.
3. TypeScript updates `body.index` on the moved wrapper automatically so `world.getBodyById(externalId)` and live wrapper references remain accurate.

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();

const a = world.createBody({ id: 101, y: 1, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, radius: 0.4 });
const b = world.createBody({ id: 102, y: 2, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, radius: 0.4 });
const c = world.createBody({ id: 103, y: 3, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, radius: 0.4 });

// Remove first body -> c swaps into slot 0 while keeping external id 103
world.removeBody(a);
if (world.getBodyCount() !== 2 || c.index !== 0 || world.getBodyById(103) !== c) {
  throw new Error("Swap-and-pop identity mismatch");
}

// Clear resets the world in-place; destroy frees the C++ World entirely
world.clear();
if (world.getBodyCount() !== 0) {
  throw new Error("Expected 0 bodies after clear()");
}
world.destroy();
```

## World snapshots

Save between steps, after callbacks finish. Physics snapshots include solver history needed for contact continuation. Keep gameplay data such as damage counters and player inputs separately. Restore **trusted snapshots from the same build**. Cross-version, cross-runtime and cross-threading-mode bitwise replay is unsupported.

```ts exec
import gearbox, { SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.createBody({ id: 42, shape: SHAPES.SPHERE, radius: 1, y: 5, density: 1 });
const saved = world.takeSnapshot();
const prediction = gearbox.createWorldFromSnapshot(saved);
world.step();
prediction.step();
if (prediction.getBodyById(42)?.y !== world.getBodyById(42)?.y) {
  throw new Error("Prediction diverged");
}
world.restoreSnapshot(saved);
if (world.getBodyById(42)?.y !== 5) throw new Error("Restore failed");
prediction.destroy();
world.destroy();
```

`takeSnapshot()` returns an independent `Uint8Array`. For a rolling checkpoint, allocate `const buffer = world.createSnapshotBuffer()` once, call `world.writeSnapshot(buffer)` at each checkpoint, and pass the buffer to `world.restoreSnapshot(buffer)`. The next write can overwrite the bytes. Use separate buffers for distinct history entries. Metadata and native scratch storage can still allocate.

Restoring replaces the body, fixture and joint wrappers. Reacquire them by ID and refresh all typed views. The destination keeps its own callbacks and reporting settings. Set these explicitly on a new prediction world. Copy transient impact data before restoring if the game needs it.

## Defaults & Units

- `MAX_BODIES = 10,000`, `MAX_FIXTURES = 10,000` active slots per `World`.
- `maxInternalIdThreshold`: internal monotonic IDs can be compacted explicitly with `world.defragmentInternalIds()` in long-running sessions that spawn and remove millions of transient objects.
- `world.releaseShape(handle)`: decrements the `ShapePool` reference count for shapes created with `createConvexHullShape()`, `createTriangleMeshShape()`, or `createHeightfieldShape()`.

## View Lifetimes & Lifecycle

- **`world.clear()`:** Empties all bodies, fixtures, joints, force fields, and fluid settings while keeping the underlying C++ `World` and SoA allocations ready for reuse (ideal for scene resets).
- **`world.destroy()`:** Calls C++ Embind `.delete()` on the `World`, freeing all native heap buffers. Never use a `World` or its `Body`/`Fixture`/`Joint` wrappers after `destroy()`.
- **`world.ensureViews()`:** Called automatically before steps and mutations; refreshes `BufferView`s if WASM heap growth detached previous `ArrayBuffer`s.

## Common Mistakes

- **Forgetting `world.destroy()` when unmounting SPAs or tests:** JavaScript garbage collection does not automatically free Embind C++ objects; omitting `destroy()` leaks ~4+ MB per world in WASM linear memory.
- **Caching `body.index` across `removeBody()`:** Always read `body.index` fresh or look up by external `body.id`.
- **Releasing a `ShapePool` handle prematurely:** Only call `world.releaseShape(handle)` after removing all bodies/fixtures that reference that handle (or rely on `world.clear()` / `world.destroy()` to release all shapes together).

## Performance Implications

Swap-and-pop removal is **O(1)** in memory and keeps active bodies densely packed in `[0, count)` with zero fragmentation holes, preserving 4-wide SIMD efficiency. Prefer `world.clear()` over `destroy()` + `createWorld()` when resetting the same simulation repeatedly.
