---
id: fixtures
title: Fixtures & Compound Bodies
section: Conventions & Core
order: 9
summary: Multi-fixture compound rigid bodies, local pose offsets and rotations, material properties, sensors, and exact parallel-axis mass/inertia recomputation.
tags: [fixtures, compound, localPose, sensor, inertia, friction, restitution]
examples:
  - id: rotated-fixture-inertia
    label: Rotated Fixture Inertia
  - id: floating-hull
    label: Floating Hull (Compound Ballast)
  - id: cargo-harbour
    label: Movable-Cargo Harbour (Flagship)
benchmarks:
  - id: friction-ramp
    label: Friction Ramp
api:
  - Fixture
  - World.createFixture
  - Body.recomputeMassProperties
  - FixtureOptions
  - FIXTURE_FLAGS
---

# Fixtures & Compound Bodies

A `Fixture` attaches a collision shape, material properties, collision filter bits, and a local 3D pose `(localX, localY, localZ, localQx, localQy, localQz, localQw)` to a parent `Body`. Attaching multiple fixtures to one body creates a **compound rigid body**—ideal for concave tools, ships with deep ballast keels, or articulated scoop wheels—without sacrificing dynamic stability.

## Building a Compound Rigid Body

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

// Compound T-bar: two boxes attached at local offsets + a non-colliding sensor zone
const compound = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 0,
  y: 4,
  z: 0,
  fixtures: [
    {
      shape: SHAPES.BOX,
      localX: 0,
      localY: 0,
      localZ: 0,
      width: 2.0,
      height: 0.3,
      depth: 0.4,
      density: 2.0,
      sFriction: 0.6,
      kFriction: 0.5,
      restitution: 0.2,
    },
    {
      shape: SHAPES.BOX,
      localX: 0,
      localY: -0.65,
      localZ: 0,
      width: 0.3,
      height: 1.0,
      depth: 0.4,
      density: 5.0,
    },
    {
      shape: SHAPES.SPHERE,
      localX: 0,
      localY: 0.5,
      localZ: 0,
      radius: 0.4,
      isSensor: true,
    },
  ],
});

if (compound.fixtures.length !== 3 || compound.mass <= 0) {
  throw new Error("Expected 3 fixtures and positive computed mass");
}
world.step();
world.destroy();
```

## Defaults & Units

- `localX, localY, localZ`: `0, 0, 0` m; `localQx, localQy, localQz, localQw`: `0, 0, 0, 1`.
- `density`: `1.0` kg/m³ (`isSensor: true` fixtures contribute `0` mass).
- `restitution`: `0.0` (range `[0, 1]`).
- `sFriction`: `0.5` (static Coulomb coefficient), `kFriction`: `0.4` (kinetic Coulomb coefficient).
- `categoryBits`: `0x0001`, `maskBits`: `0xFFFF` (16-bit bitmasks).

## View Lifetimes & Lifecycle

Fixtures are stored in `liveFixtureFloatData` and `liveFixtureIntData`. Creating a body with `fixtures: [...]` calls `recomputeMassProperties()` once automatically. If you attach additional fixtures later via `world.createFixture(body, opts)`, call `body.recomputeMassProperties()` to update mass and principal inertia axes via the parallel-axis theorem.

## Common Mistakes

- **Offsetting heavy fixtures far from `(0, 0, 0)` without centering around the composite COM:** Gearbox3D pivots rotation around the body origin `(x, y, z)`. For asymmetric compound vessels (such as ballasted hulls), analytically shift fixture `localX/Y/Z` by `(-comX, -comY, -comZ)` so the body origin coincides with the true composite center of mass.
- **Setting `isSensor: true` expecting physical collisions:** Sensors generate overlap events (`COLLISION_START`/`COLLISION_END`) and contribute zero contact impulse and zero mass.

## Performance Implications

Each fixture adds one leaf to the 3D BVH. Compound bodies with 2–12 primitives are fast and avoid the cost of concave mesh collision, while `ShapePool` convex hulls keep fixture SoA stride fixed at 24 floats.
