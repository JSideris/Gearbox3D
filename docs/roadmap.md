---
id: roadmap
title: Implementation Roadmap & Status
section: Status
order: 25
summary: Verified engine implementation status across Phases 0–4, mapped to native C++, TypeScript, WASM, and website test suites alongside explicit current limitations.
tags: [roadmap, status, testing, limitations, phases]
examples:
  - id: marble-machine
    label: Recirculating Marble Machine (Flagship)
  - id: cargo-harbour
    label: Movable-Cargo Harbour (Flagship)
  - id: seven-box-stack
    label: Seven-Box Stack
benchmarks:
  - id: elastic-sphere-bounce
    label: Elastic Sphere Bounce
  - id: spring-lattice
    label: Spring Lattice (210 Springs)
api:
  - Gearbox3D
  - World
  - Body
---

# Gearbox3D Implementation Roadmap & Status

Engine Phases 0 through 4 are **Implemented & Verified** across native C++ GTest (both multithreaded and single-threaded builds), Jest TypeScript unit suites, real-WASM smoke verification, and the interactive website test harness.

## Phase 0 — Foundation & Memory Architecture (Implemented & Verified)

- Build toolchain (Emscripten ST/MT WASM + diagnostic scalar WASM, native C++17 GTest, TypeScript ESM + standalone CDN bundle).
- 3D math primitives, Highway 4-wide SIMD integration, dense fixed-capacity SoA buffers (`MAX_BODIES = 10,000`, `MAX_FIXTURES = 10,000`), swap-and-pop slot management, monotonic internal ID defragmentation, `ShapePool`, 3D dynamic BVH broadphase, and Gearbox2D-compatible TypeScript wrappers (`BufferView`, `RowView`, `World`, `Body`, `Fixture`).
- **Verified by:** `cpp/tests/phase0_tests.cpp`, `typescript/tests/world.test.ts`, `scripts/wasm-smoke-test.mjs`.

## Phase 1 — Analytical Narrowphase & 3D PGS Contact Solver (Implemented & Verified)

- Analytical narrowphase for `Sphere-Sphere`, `Sphere-Plane`, `Sphere-Box`, `Box-Plane`, and `Box-Box` (SAT + Sutherland-Hodgman face clipping -> up to 4-point persistent manifold reduction).
- 3D Sequential Impulse / PGS contact solver with normal impulse, 2-axis coupled Coulomb friction cone, warm starting via `ContactID` feature matching, and non-linear position correction.
- **Verified by:** `cpp/tests/phase_a_foundation_narrowphase_tests.cpp`, `cpp/tests/phase_b_solver_krb_inertia_tests.cpp`, `typescript/tests/world.test.ts`.

## Phase 2 — 3D KRB, Islands, Sleeping & SIMD Optimization (Implemented & Verified)

- **3D Kinematic Restitution Balancing (KRB):** Analytic energy tax on position-correction displacement using the 3D normal effective mass and world inverse inertia tensor `R I⁻¹ Rᵀ`, with `GEARBOX_DISABLE_KRB=1` and `world.setHasKrb(bool)` ablation support.
- DFS island splitting, per-island sleep evaluation, wake-on-support-loss (`removeBody` / impulse / joint wake propagation), and contiguous SAH-biased 3D BVH with tree rotations.
- Graph-colored 4-wide Highway SIMD contact and integration paths with scalar parity checks and optional multithreaded dispatch via Emscripten pthreads (`GEARBOX_MT`).
- **Verified by:** `cpp/tests/phase_b_solver_krb_inertia_tests.cpp`, `cpp/tests/phase_c_joints_and_simd_perf_tests.cpp`, `site/tests/phase5-headless.test.mjs`.

## Phase 3 — General 3D Shapes, Joints & Spatial Queries (Implemented & Verified)

- GJK + EPA + face clipping for `Capsule`, `Cylinder`, and `ConvexHull` (`ShapePool`), plus static midphase BVH for `TriangleMesh` and `Heightfield` terrain.
- Complete 3D joint solvers: `FixedJoint`, `BallSocketJoint`, `HingeJoint` (with unwrapped multi-turn angles, limits, and motors), `DistanceJoint`, `SpringJoint` (CFM + interleaved PGS order), `SliderJoint` (with limits and motors), and `GearJoint`.
- Zero-copy 3D BVH queries (`queryAABB`, `queryRadius`, `queryRadiusBatch`, `raycast`) with mask filtering and body exclusion.
- **Verified by:** `cpp/tests/phase_c_joints_and_simd_perf_tests.cpp`, `cpp/tests/phase_d_shapes_queries_fluids_tests.cpp`, `scripts/wasm-smoke-test.mjs`.

## Phase 4 — 3D Fluid Dynamics, Diagnostics & Ecosystem (Implemented & Verified)

- **3D Buoyancy:** Plane-clipped submerged volume, center of buoyancy, metacentric righting torque, and hydrodynamic drag for spheres, boxes, capsules, cylinders, and convex hulls.
- **3D Aerodynamics:** Uniform atmosphere and `AirGrid3D` trilinear flow fields, automatic oriented drag, explicit `DragSurface3D` panels, and `LiftingSurface3D` angle-of-attack polars.
- **Ecosystem & Diagnostics:** `ForceField` box/sphere regions, opt-in zero-overhead read-only diagnostics (`setDiagnosticsEnabled`), `Gearbox3DDebugRenderer` for Three.js/WebGPU, and the interactive website with Examples Workbench, 3-Engine Benchmarks, Compare/Sweep Lab, and Searchable Docs.
- **Verified by:** `cpp/tests/phase_d_shapes_queries_fluids_tests.cpp`, `typescript/tests/debug-renderer.test.ts`, `site/tests/phase1-headless.test.mjs` through `site/tests/phase6-headless.test.mjs`.

## Flight integration

The [body guide](guides/bodies.md) covers changing mass properties and suspending simulation.
For load paths, combine [fixed joints](guides/joints.md), [attributed forces](guides/forces.md)
and [moving aerodynamic surfaces](guides/fluids.md). The browser example in
`examples/breakable-aircraft.html` and the regression suite in
`scripts/flight-integration-test.mjs` share the same aircraft model.

## Explicit Current Limitations

See [Current Limitations](guides/limitations.md) for full details and workarounds:

1. **Bounded CCD** is opt-in per body. Discrete contacts can miss thin obstacles, and swept sensor overlaps are outside the CCD pass.
2. **Fixed SoA capacity (`MAX_BODIES = 10,000`, `MAX_FIXTURES = 10,000`):** Dense pre-allocated buffers avoid runtime reallocation inside hot loops but cap active counts per world.
3. **Flat-plane water surface:** `world.setWater()` models a single arbitrary 3D plane (`surfacePoint`, `normal`, `density`, `velocity`) rather than dynamic heightfield waves.
4. **COOP/COEP requirement for MT pthreads:** `mode: "mt"` requires `crossOriginIsolated` + `SharedArrayBuffer`; static hosts without those headers automatically use ST mode under `mode: "auto"`.
5. **Static concave meshes:** `TRIANGLE_MESH` and `HEIGHTFIELD` are designed for `FIXED_OBJECT` terrain/scenery; dynamic bodies should use primitives, compounds, or `CONVEX_HULL`.
