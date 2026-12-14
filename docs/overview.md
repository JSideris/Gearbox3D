---
id: overview
title: Overview & Gearbox2D Parity
section: Getting Started
order: 1
summary: Core design philosophy, right-handed Y-up SI conventions, and side-by-side API parity with Gearbox2D.
tags: [overview, gearbox2d, conventions, quickstart, architecture]
examples:
  - id: interactive-sandbox
    label: Interactive Sandbox
  - id: seven-box-stack
    label: Seven-Box Stack
  - id: marble-machine
    label: Recirculating Marble Machine (Flagship)
benchmarks:
  - id: elastic-sphere-bounce
    label: Elastic Sphere Bounce
  - id: box-pyramid
    label: Box Pyramid (55 Boxes)
api:
  - Gearbox3D
  - World
  - Body
  - SHAPES
  - BODY_TYPES
---

# Gearbox3D Overview & Gearbox2D Parity

Gearbox3D is a clean-slate 3D rigid-body physics engine built to feel immediately familiar to anyone who uses **Gearbox2D**. Rather than bolting a 3D mode onto a 2D narrowphase/inertia core, Gearbox3D carries forward Gearbox2D's proven web-first architecture—zero-copy WASM/TS shared memory, dense swap-and-pop slots, Emscripten ST/MT dual builds, Highway SIMD, mask-biased BVH pruning, and ergonomic API—while building 3D mathematics, 4-point persistent manifolds, 3×3 world inverse inertia tensors, and `ShapePool` geometry storage cleanly for 3D from day one.

## Coordinate System & Conventions

- **Right-handed, Y-up** by default (`gravity = (0, -9.81, 0)`), matching Three.js, Babylon.js, glTF, and WebGPU conventions.
- **Units:** SI (meters, kilograms, seconds, radians).
- **Orientation:** Unit quaternions `(qx, qy, qz, qw)` with identity `(0, 0, 0, 1)`.
- **Angular velocity:** World-space vector `(wx, wy, wz)` in rad/s.

## Side-by-Side Comparison with Gearbox2D

| Concept | Gearbox2D | Gearbox3D |
| --- | --- | --- |
| Init & World | `await gearbox.init()`, `gearbox.createWorld()` | Identical (`mode: "auto" \| "mt" \| "st"`) |
| Memory model | Dense SoA (`MAX_BODIES`, `MAX_FIXTURES`), `BufferView`/`RowView` | Identical + `ShapePool` for variable-size 3D hulls/meshes |
| Body state | `x, y, r`, `vx, vy, rs`, scalar `invInertia` | `x, y, z`, `qx, qy, qz, qw`, `vx, vy, vz`, `wx, wy, wz`, 3×3 symmetric world `invInertia` |
| Shapes | `POINT`, `CIRCLE`, `AABB`, `BOX`, `ELLIPSE`, `CAPSULE`, `POLYGON` | `POINT`, `SPHERE`, `BOX`, `CAPSULE`, `CYLINDER`, `PLANE`, `CONVEX_HULL`, `TRIANGLE_MESH`, `HEIGHTFIELD` |
| Joints | `Hinge`, `Distance`, `Spring`, `Gear` | `Hinge`, `BallSocket`, `Distance`, `Spring`, `Slider`, `Gear` |
| Contact manifold | 1–2 points, 1 tangent friction axis | Up to 4 persistent points, 2 orthonormal tangent friction axes |
| Fidelity | KRB, Buoyancy, Aerodynamics, ForceFields | 3D KRB, 3D Buoyancy, 3D Aerodynamics, 3D ForceFields |
| Queries | Zero-copy BVH `queryAABB`, `queryRadius`, `raycast`, batch | Identical API extended to 3D (`x, y, z`) |
| Slot management | Swap-and-pop dense arrays + internal ID defragmentation | Salvaged directly |

## Defaults & Units

- `gravity`: `(0, -9.81, 0)` m/s²
- `timeStep` (`dt`): `1 / 60` s (`0.016667` s)
- `velocityIterations`: `8`, `positionIterations`: `3`, `velocitySubSteps`: `1`
- `hasKrb`: `true` (3D Kinematic Restitution Balancing enabled by default)
- Default body type: `BODY_TYPES.DYNAMIC_OBJECT` (`1`); default shape: `SHAPES.SPHERE` (`1`) with `density = 1.0` kg/m³

## View Lifetimes & Lifecycle

1. Initialize the WASM runtime once per page/worker with `await gearbox.init({ mode: "auto" })` (or `"st"` when COOP/COEP headers are unavailable).
2. Create a `World` with `gearbox.createWorld()`. All `Body` and `Fixture` property getters read live WASM SoA memory through `BufferView`/`RowView` without copying.
3. Always call `world.destroy()` when tearing down a level or component to free C++ heap allocations cleanly. See [Lifecycle & Slot Management](guides/lifecycle.md).

## Common Mistakes

- **Skipping `await gearbox.init()`:** Calling `gearbox.createWorld()` before `init()` resolves throws an initialization error.
- **Using degrees instead of radians:** All joint angles, limits, and angular velocities use radians and rad/s.
- **Caching raw TypedArray views across mutations:** WASM heap growth can detach old `Float32Array` buffers; always read through `world.bodyFloats` or `Body`/`Fixture` getters.

## Performance Implications

Because body poses sit in contiguous SoA columns (`X`, `Y`, `Z`, `QX`, `QY`, `QZ`, `QW`), reading transforms for hundreds of bodies adds negligible JS overhead and feeds 4-wide Highway SIMD directly inside WASM. Use sleeping (`canSleep: true`, default) and fixed-step loops to keep frame budgets predictable.

## Minimal Verified Example

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setTimeStep(1 / 60);

world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  shape: SHAPES.PLANE,
  nx: 0,
  ny: 1,
  nz: 0,
});

const box = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 0,
  y: 4,
  z: 0,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 1,
});

for (let i = 0; i < 60; i++) world.step();
if (!(box.y < 3.5 && box.y > 0.3)) {
  throw new Error(`Unexpected box height: ${box.y}`);
}
world.destroy();
```

Next steps: read [Installation & Bundlers](guides/installation.md), [Your First World](guides/first-world.md), [Simulation Pipeline](architecture-pipeline.md), or [WASM Memory Layout](architecture-wasm-memory.md).
