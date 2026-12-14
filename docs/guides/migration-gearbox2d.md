---
id: migration-gearbox2d
title: Migrating from Gearbox2D
section: Diagnostics, Limits & Migration
order: 24
summary: Complete migration reference from Gearbox2D to Gearbox3D—scalar angle to unit quaternion, scalar inertia to 3x3 world tensor, ShapePool polygons, and 3D joints/fluids/queries.
tags: [migration, gearbox2d, parity, quaternion, inertia, shapepool]
examples:
  - id: interactive-sandbox
    label: Interactive Sandbox
  - id: loaded-spring
    label: Loaded Spring
  - id: floating-hull
    label: Floating Hull
benchmarks:
  - id: elastic-sphere-bounce
    label: Elastic Sphere Bounce
api:
  - Gearbox3D
  - World
  - Body
  - SHAPES
  - Body.setOrientation
---

# Migrating from Gearbox2D

Gearbox3D deliberately preserves Gearbox2D's naming, lifecycle, and zero-copy SoA ergonomics so existing projects migrate cleanly. Almost every difference flows directly from moving from 2D `(x, y, r)` to 3D `(x, y, z, qx, qy, qz, qw)`.

## Parity & Delta Matrix

| Area | Gearbox2D | Gearbox3D |
| --- | --- | --- |
| Init & World | `await gearbox.init()`, `gearbox.createWorld()` | Identical (`mode: "auto" \| "mt" \| "st"`) |
| Gravity | `world.setGravity(gx, gy)` | `world.setGravity(gx, gy, gz)` (default `0, -9.81, 0`) |
| Position & Velocity | `x, y`, `vx, vy` | `x, y, z`, `vx, vy, vz` |
| Orientation & Spin | Scalar `r` (rad), `rs` (rad/s) | Unit quaternion `qx, qy, qz, qw` (identity `0,0,0,1`) + vector `wx, wy, wz` |
| Inertia | Scalar `invInertia` | Local diagonal `invIx, invIy, invIz` + symmetric 3×3 world `wInvIxx..wInvIyz` |
| Shapes | `CIRCLE`, `BOX`, `CAPSULE`, inline `POLYGON` | `SPHERE`, `BOX`, `CAPSULE`, `CYLINDER`, `PLANE`, plus `ShapePool` `CONVEX_HULL`, `TRIANGLE_MESH`, `HEIGHTFIELD` |
| Joints | `Hinge`, `Distance`, `Spring`, `Gear` | Adds `BallSocketJoint`, `SliderJoint`, and explicit 3D `axisA`/`axisB` on `HingeJoint` |
| Buoyancy | `setWater({ y, ... })` | `setWater({ surfacePoint, normal, density, drag, velocity })` |
| Queries | `queryAABB(minX, minY, maxX, maxY)` | `queryAABB(minX, minY, minZ, maxX, maxY, maxZ)` + 3D `queryRadius`, `queryRadiusBatch`, `raycast` |

## Translating a 2D Body & Hinge into 3D

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

// 2D planar motion lives in the XY plane with a hinge rotating around +Z
const anchor = world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  x: 0,
  y: 4,
  z: 0,
  shape: SHAPES.SPHERE,
  radius: 0.2,
  isSensor: true,
});

const pendulum = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 1.5,
  y: 4,
  z: 0,
  shape: SHAPES.BOX,
  width: 0.8,
  height: 0.8,
  depth: 0.8,
  density: 1.0,
  canSleep: false,
});

const hinge = world.createHingeJoint(anchor, pendulum, {
  id: 10,
  anchorA: { x: 0, y: 0, z: 0 },
  anchorB: { x: -1.5, y: 0, z: 0 },
  axisA: { x: 0, y: 0, z: 1 },
  axisB: { x: 0, y: 0, z: 1 },
});

for (let i = 0; i < 45; i++) world.step();
if (!(pendulum.y < 3.5 && Math.abs(pendulum.z) < 0.05 && Math.abs(hinge.getJointAngle()) > 0.2)) {
  throw new Error("Expected 3D Z-axis hinge pendulum to swing cleanly in XY plane");
}
world.destroy();
```

## Defaults & Units

- Both engines use SI units (`m`, `kg`, `s`, `rad`) and default `dt = 1 / 60` s, `gravity = (0, -9.81, 0)` m/s² (note: Y-up in Gearbox3D!).
- `BODY_TYPES` (`FIXED_OBJECT = 0`, `DYNAMIC_OBJECT = 1`, `KINEMATIC_OBJECT = 2`) keep identical semantics.

## View Lifetimes & Lifecycle

`BufferView`, `RowView`, `world.ensureViews()`, `world.removeBody()` swap-and-pop, `world.defragmentInternalIds()`, `world.clear()`, and `world.destroy()` follow the exact same lifecycle rules as Gearbox2D. Only `ShapePool` (`createConvexHullShape` / `releaseShape`) is new for variable-size 3D geometry.

## Common Mistakes

- **Forgetting Y-up sign convention:** If your 2D canvas used Y-down (`gravity = +9.81`), flip to right-handed Y-up (`gravity = (0, -9.81, 0)`) to match Three.js and WebGPU.
- **Using 2D `angle` instead of quaternion `(0, 0, sin(a/2), cos(a/2))`:** For a 2D Z-rotation by `a` radians, set `qz = Math.sin(a / 2)`, `qw = Math.cos(a / 2)` via `body.setOrientation(0, 0, qz, qw)`.

## Performance Implications

Even with 6-DOF inertia tensors, 4-point manifolds, and 2-axis friction cones, Gearbox3D retains Gearbox2D's dense SoA layout and 4-wide Highway SIMD execution so thousands of 3D bodies run smoothly in realtime WASM.
