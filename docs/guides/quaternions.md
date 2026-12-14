---
id: quaternions
title: Quaternions & Coordinate Transforms
section: Conventions & Core
order: 6
summary: Unit quaternion convention (qx, qy, qz, qw), Body.setOrientation, localToWorld/worldToLocal helpers, and axis-angle/Euler conversions.
tags: [quaternions, orientation, transforms, localToWorld, worldToLocal, euler]
examples:
  - id: spinning-oblique-bounce
    label: Spinning Oblique Bounce
  - id: rotated-fixture-inertia
    label: Rotated Fixture Inertia
benchmarks:
  - id: spinning-box-impact
    label: Spinning Box Impact
api:
  - Body.setOrientation
  - Body.localToWorld
  - Body.worldToLocal
  - Body.worldDirectionToLocal
---

# Quaternions & Coordinate Transforms

Gearbox3D represents every 3D orientation as a right-handed **unit quaternion** `(qx, qy, qz, qw)` where `(qx, qy, qz)` is the vector part and `qw` is the scalar part. Identity rotation is `(0, 0, 0, 1)`.

## Converting Axis-Angle to a Unit Quaternion

For a unit rotation axis `(ax, ay, az)` and angle `rad` (in radians, counter-clockwise when looking down the axis toward the origin):

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

function quatFromAxisAngle(ax: number, ay: number, az: number, rad: number) {
  const len = Math.hypot(ax, ay, az) || 1;
  const half = rad * 0.5;
  const s = Math.sin(half) / len;
  return { x: (ax * s), y: (ay * s), z: (az * s), w: Math.cos(half) };
}

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();

const q90Y = quatFromAxisAngle(0, 1, 0, Math.PI / 2);
const body = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 2,
  y: 1,
  z: 0,
  shape: SHAPES.BOX,
  width: 2,
  height: 1,
  depth: 1,
  density: 1,
});

body.setOrientation(q90Y.x, q90Y.y, q90Y.z, q90Y.w);

// Rotating local (+1, 0, 0) by +90° around +Y yields world (0, 0, -1)
const worldPt = body.localToWorld({ x: 1, y: 0, z: 0 });
if (Math.abs(worldPt.x - 2) > 1e-4 || Math.abs(worldPt.z - (-1)) > 1e-4) {
  throw new Error(`Unexpected localToWorld result: ${JSON.stringify(worldPt)}`);
}

const backLocal = body.worldToLocal(worldPt);
if (Math.abs(backLocal.x - 1) > 1e-4 || Math.abs(backLocal.z) > 1e-4) {
  throw new Error(`worldToLocal roundtrip failed: ${JSON.stringify(backLocal)}`);
}
world.destroy();
```

## Defaults & Units

- Default orientation: `(qx = 0, qy = 0, qz = 0, qw = 1)` (identity).
- All angles are in **radians**; angular velocities `(wx, wy, wz)` are world-space vectors in **rad/s**.
- `body.setOrientation(qx, qy, qz, qw)` normalizes the quaternion and updates the world inverse inertia tensor `R I_local⁻¹ Rᵀ`.

## View Lifetimes & Lifecycle

`body.localToWorld()`, `body.worldToLocal()`, and `body.worldDirectionToLocal()` return plain `{ x, y, z }` JS objects computed from the current SoA pose. Updating orientation with `body.setOrientation()` immediately updates both the SoA quaternion columns and the C++ world inertia tensor.

## Common Mistakes

- **Passing `(0, 0, 0, 0)` as a quaternion:** Zero-length quaternions represent an invalid rotation. Always use `(0, 0, 0, 1)` for identity.
- **Writing `body.qx` directly without refreshing world inertia:** Use `body.setOrientation(qx, qy, qz, qw)` whenever teleporting an asymmetric body's rotation so its 3×3 world inverse inertia tensor stays synchronized.
- **Confusing `worldToLocal` with `worldDirectionToLocal`:** `worldToLocal` subtracts body translation `(x, y, z)` before inverse-rotating, whereas `worldDirectionToLocal` rotates a pure direction/normal vector without translation.

## Performance Implications

Quaternion integration and normalization run in 4-wide Highway SIMD inside WASM. Three.js `Object3D.quaternion.set(body.qx, body.qy, body.qz, body.qw)` matches Gearbox3D's `(x, y, z, w)` order directly with zero axis swizzling.
