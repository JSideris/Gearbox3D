---
id: 3d-buoyancy-and-aerodynamics
title: "3D Buoyancy, Hydrodynamic Drag & Lifting Aerodynamics"
topic: "Fluid Dynamics"
order: 5
summary: "Exact submerged-volume center-of-buoyancy torque, inertia-aware hydrodynamic drag, DragSurface3D panels, LiftingSurface3D airfoils, and AirGrid3D flow fields."
tags: [buoyancy, aerodynamics, fluids, airgrid, drag, lift]
methodologyAnchor: "methodology"
claims:
  - id: fluids-freefall-headroom
    label: "Rigid-Body Baseline Throughput @ 2 ms"
    metricPath: scalingById.scaling-free-fall.budgetsByEngine.gearbox3d.budget2ms.sustainableBodies
    decimals: 0
    suffix: " bodies"
    context: "Fast SoA rigid-body integration leaves wide frame headroom for per-fixture buoyancy and aero evaluations."
    dataHref: "benchmarks/?view=studies&study=scaling-free-fall"
    methodologyHref: "research/?article=3d-buoyancy-and-aerodynamics#methodology"
    runnableHref: "examples/?scene=cargo-harbour&preset=reference&seed=1"
  - id: fluids-memory-footprint
    label: "5,000-Body SoA Heap Footprint"
    metricPath: scalingById.scaling-memory-footprint.budgetsByEngine.gearbox3d.maxTestedMemoryBytes
    decimals: 0
    suffix: " bytes"
    context: "Compact 18.8 MB fixed-stride WASM heap at 5,000 bodies keeps memory predictable alongside AirGrid3D volumes."
    dataHref: "benchmarks/?view=studies&study=scaling-memory-footprint"
    methodologyHref: "research/?article=3d-buoyancy-and-aerodynamics#methodology"
    runnableHref: "examples/?scene=wind-tunnel&preset=reference&seed=1"
  - id: fluids-simd-determinism
    label: "SIMD vs Scalar Max Position Drift (Dense Pile)"
    metricPath: simdStudy.casesById.dense-sphere-pile.maxPositionDiffM
    decimals: 4
    suffix: " m"
    context: "Bit-exact determinism across SIMD and scalar builds ensures reproducible fluid-coupled scenarios."
    dataHref: "benchmarks/?view=studies&study=simd-parity"
    methodologyHref: "research/?article=3d-buoyancy-and-aerodynamics#methodology"
    runnableHref: "examples/?scene=glider&preset=reference&seed=1"
experiments:
  - label: "Movable-Cargo Harbour Flagship"
    href: "examples/?scene=cargo-harbour&preset=reference&seed=1"
  - label: "Laminar Wind Tunnel Flagship"
    href: "examples/?scene=wind-tunnel&preset=reference&seed=1"
  - label: "Archimedes Density Ladder"
    href: "examples/?scene=archimedes-density-ladder&preset=reference&seed=1"
  - label: "Glider Lifting Surfaces"
    href: "examples/?scene=glider&preset=reference&seed=1"
benchmarks:
  - label: "Free-Fall Scaling Budget Study"
    href: "benchmarks/?view=studies&study=scaling-free-fall"
  - label: "Memory Footprint Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-memory-footprint"
guides:
  - label: "Water & Air Fluids Guide"
    href: "docs/?doc=fluids"
  - label: "Bodies & Forces Guide"
    href: "docs/?doc=forces"
---

## Replacing Global Damping with Physical Fluid Forces

Ad-hoc linear and angular damping slow objects uniformly regardless of shape, orientation, or medium. Gearbox3D provides first-class 3D **hydrostatics** and **aerodynamics** directly inside the C++ WASM step loop so boats heel and right realistically, tilted cylinders experience accurate submerged centroids, and wings generate lift and stall naturally.

### 1. Archimedes Buoyancy & Center-of-Buoyancy Torque
For each buoyant fixture crossing a water plane (`world.setWater(...)`), Gearbox3D computes the submerged volume `V_sub` and the **submerged centroid** `c_b`, applying the upward buoyant force at `c_b`:

$$
F_b = \rho_{\text{water}} V_{\text{sub}} (-g), \qquad \tau_b = (c_b - c_{\text{com}}) \times F_b
$$

When a barge heels or deck cargo shifts laterally (`cargo-harbour`), `c_b` shifts toward the deeper side, generating a physical metacentric righting torque—or capsizing honestly if the center of gravity rises above the metacenter.

### 2. Surface Panels, Lifting Surfaces & 3D Air Grids
For aerodynamics (`world.setAir(...)` or volumetric `AirGrid3D` velocity/density grids), bodies attach oriented `DragSurface3D` panels and `LiftingSurface3D` airfoils. Each step samples the local fluid velocity `v_air(x)` at the panel center, computes relative airflow `v_rel = v_point - v_air`, angle of attack `α`, and applies dynamic-pressure drag and lift forces plus aerodynamic pitching/weathervane torques.

## Methodology

- **Cross-engine capability honesty:** Because Rapier 3D, Jolt WASM, and Cannon-es do not ship native built-in Archimedes buoyancy or lifting-surface aerodynamics modules, Gearbox-only benchmark workloads (`floating-equilibrium-buoyancy`, `aero-drag-terminal-velocity`) declare `requiredCapabilities: ["buoyancy"]` / `["aerodynamics"]` and report third-party engines cleanly as `unsupported` with `rank: null` rather than faking custom wrappers.
- **Deterministic scenario suite:** 14 fluid scenarios across `buoyancy` (7) and `aerodynamics` (7) plus the `cargo-harbour` and `wind-tunnel` flagships verify hydrostatic draft, righting torque, terminal velocity, weathervane alignment, and airfoil heave lift in CI.

## Findings & Discussion

- Native C++ fluid integration avoids per-body JS-to-WASM round-trips while reusing the same compact SoA memory footprint and deterministic integration pipeline measured in the scaling studies.
- Every fluid behavior—from density ladders and twin-hull catamarans to thermal updrafts and stall regimes—emerges from physical surface geometry and mass distribution.

Launch [Movable-Cargo Harbour](../examples/?scene=cargo-harbour&preset=reference&seed=1) or [Laminar Wind Tunnel Rig](../examples/?scene=wind-tunnel&preset=reference&seed=1) to inspect live forces and telemetry.
