---
id: limitations
title: Current Limitations
section: Diagnostics, Limits & Migration
order: 23
summary: Explicit scope boundaries of Gearbox3D today—speculative contacts vs swept CCD/TOI, fixed 10,000-slot SoA capacities, flat-plane water, MT browser headers, and static concave meshes.
tags: [limitations, ccd, capacity, water, mt, triangle-mesh, scope]
examples:
  - id: speculative-box-contacts
    label: Speculative Box Contacts
  - id: terrain-and-shapes
    label: Terrain & Pooled Shapes
benchmarks:
  - id: coplanar-seam-traversal
    label: Coplanar Seam Traversal
api:
  - MAX_BODIES
  - MAX_FIXTURES
  - World.setSpeculativeMargin
  - World.setVelocitySubSteps
  - World.setWater
---

# Current Limitations

Gearbox3D prioritizes predictable real-time WebAssembly performance and physical transparency. Knowing its explicit design boundaries up front avoids surprises in production:

1. **Speculative contact margin instead of swept CCD/TOI:**
   - Gearbox3D generates speculative contact constraints within `speculativeMargin` (default `0.02` m) rather than computing continuous swept time-of-impact (TOI) sub-stepping.
   - **Workaround:** For very fast or thin projectiles, combine `world.setVelocitySubSteps(2..4)` with `world.raycast()` along the displacement vector `v * dt`.
2. **Fixed SoA buffer capacity (`MAX_BODIES = 10,000`, `MAX_FIXTURES = 10,000`):**
   - Each `World` pre-allocates contiguous SoA buffers sized for up to `10,000` live bodies and `10,000` live fixtures so hot SIMD loops never reallocate mid-step.
   - **Workaround:** Pool or despawn off-screen debris via `world.removeBody()`, or partition independent zones into separate worlds.
3. **Flat-plane water surface (`world.setWater()`):**
   - 3D buoyancy models a single arbitrary 3D plane (`surfacePoint`, `normal`, `density`, `velocity`), not dynamic ocean heightfield waves.
   - **Workaround:** Modulate `surfacePoint` / `normal` subtly per step for gentle global swell, or layer custom wave forces via `applyForce()`.
4. **Cross-origin isolation required for multithreaded pthreads (`mode: "mt"`):**
   - Browsers require `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers for `SharedArrayBuffer`.
   - **Workaround:** Use `gearbox.init({ mode: "auto" })` so static hosts without COOP/COEP headers seamlessly run single-threaded SIMD128 WASM.
5. **Static-only concave meshes (`TRIANGLE_MESH` & `HEIGHTFIELD`):**
   - `SHAPES.TRIANGLE_MESH` and `SHAPES.HEIGHTFIELD` are designed for `BODY_TYPES.FIXED_OBJECT` environments.
   - **Workaround:** Represent concave dynamic objects as multi-fixture compounds of boxes/capsules/spheres or convex decompositions using `SHAPES.CONVEX_HULL`.

## Defaults & Units

- `MAX_BODIES = 10000`, `MAX_FIXTURES = 10000`.
- `speculativeMargin = 0.02` m, `velocitySubSteps = 1`.
- Water plane normal defaults to `(0, 1, 0)` with density `1000` kg/m³.

## View Lifetimes & Lifecycle

`MAX_BODIES` and `MAX_FIXTURES` are compile-time constants mirrored between `cpp/include/constants.h` and `typescript/src/constants.ts`. Removing unused bodies with `world.removeBody()` immediately frees their SoA slots via swap-and-pop.

## Common Mistakes

- **Spawning > 10,000 fixtures without checking `world.getFixtureCount()`:** Always enforce an application-level cap on transient particles/debris below `MAX_BODIES`/`MAX_FIXTURES`.
- **Expecting a dynamic `TRIANGLE_MESH` rigid body to tumble:** Convert dynamic art meshes into convex hulls (`createConvexHullShape`) or compound box/capsule approximations.

## Performance Implications

Every one of these boundaries is an intentional trade-off that keeps `world.step()` inside a single-pass, fixed-iteration, SIMD-aligned WebAssembly pipeline with zero runtime heap churn.

## Checking World Capacity Limits in Code

```ts exec
import gearbox, { BODY_TYPES, MAX_BODIES, MAX_FIXTURES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.createBody({ id: 1, type: BODY_TYPES.DYNAMIC_OBJECT, y: 2, shape: SHAPES.SPHERE, radius: 0.5 });

const remainingBodies = MAX_BODIES - world.getBodyCount();
const remainingFixtures = MAX_FIXTURES - world.getFixtureCount();
if (remainingBodies !== MAX_BODIES - 1 || remainingFixtures !== MAX_FIXTURES - 1) {
  throw new Error("Unexpected capacity headroom calculation");
}
world.destroy();
```
