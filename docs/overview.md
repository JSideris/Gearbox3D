# Gearbox3D Overview & Gearbox2D Parity

Gearbox3D is a clean-slate 3D rigid-body physics engine built to feel immediately familiar to anyone who uses **Gearbox2D**. Rather than bolting a 3D mode onto a 2D narrowphase/inertia core, Gearbox3D salvages Gearbox2D's proven web-first architecture—zero-copy WASM/TS shared memory, dense swap-and-pop slots, Emscripten ST/MT dual builds, Highway SIMD, mask-biased BVH pruning, and ergonomic API—while building the 3D mathematics, manifolds, inertia tensors, and geometry storage cleanly for 3D from day one.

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
