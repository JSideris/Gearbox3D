# Gearbox3D Implementation Roadmap

This repository currently provides **Phase 0 (Foundation)**: build toolchain, 3D math, Highway SIMD integration, dense SoA slots, ID defragmentation, `ShapePool`, 3D BVH broadphase, full game loop wiring, and the Gearbox2D-compatible TypeScript wrapper.

## Phase 1 — Minimal Playable 3D Vertical Slice
- Analytical narrowphase for `Sphere-Sphere`, `Sphere-Plane`, `Sphere-Box`, `Box-Plane`, and `Box-Box` (SAT + Sutherland-Hodgman face clipping -> 4-point manifold reduction).
- Scalar 3D PGS contact solver (normal impulse + 2-axis coupled friction cone + warm starting via `ContactID` feature matching + position correction).
- Energy & stacking native GTest suite (resting stack, bouncing sphere, inclined plane friction).

## Phase 2 — 3D KRB, Islands & SIMD Optimization
- Derive and validate **3D Kinematic Restitution Balancing (KRB)** with `GEARBOX_DISABLE_KRB=1` ablation tests (`e = 1` bounce energy conservation, loaded stack stability).
- Full DFS island splitting with per-island sleeping and wake-on-support-loss.
- Graph coloring for 4-wide Highway SIMD contact preSolve/solve (`contact-constraint.cpp`) + SIMD/scalar parity tests.
- Flatten `Bvh` into a contiguous node pool with tree rotations and mask/velocity SAH biasing (matching Gearbox2D's `bvh.h`).
- Multithreaded island/broadphase dispatch via `ThreadPool` (`GEARBOX_MT`).

## Phase 3 — General 3D Shapes & Constraints
- GJK + EPA + face clipping for `Capsule`, `Cylinder`, and `ConvexHull` (`ShapePool`).
- Static midphase BVH for `TriangleMesh` and `Heightfield` terrain.
- Complete 3D joint solvers: `BallSocketJoint`, `HingeJoint` (with limits & motor), `DistanceJoint`, `SpringJoint` (CFM + interleave), `SliderJoint`, `GearJoint`.
- Exact 3D raycast and sphere/AABB overlap narrowphase tests for spatial queries.

## Phase 4 — 3D Fluid Dynamics & Ecosystem
- 3D Buoyancy: exact plane-clipped submerged volume, center of buoyancy, righting torque, and hydrodynamic drag for spheres, boxes, capsules, and convex hulls.
- 3D Aerodynamics: automatic oriented drag, explicit `DragSurface3D` panels, `LiftingSurface3D` wing polars, and `AirGrid3D` trilinear flow fields.
- Three.js / WebGPU debug renderer helper and interactive browser showcase.
