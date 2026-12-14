---
id: simd-soa-scaling
title: "4-Wide Highway SIMD128, SoA Layout & Frame-Budget Scaling"
topic: "SIMD & Performance"
order: 6
summary: "How Structure-of-Arrays memory layout, ShapePool separation, and 4-wide WASM SIMD128 determine sustainable body counts at 2 ms, 4 ms, and 8 ms budgets."
tags: [simd, soa, wasm, scaling, performance, memory]
methodologyAnchor: "methodology"
claims:
  - id: simd-freefall-speedup
    label: "SIMD128 vs Scalar Speedup (2,000 Spheres)"
    metricPath: simdStudy.casesById.separated-free-fall.speedupRatio
    decimals: 2
    suffix: "×"
    context: "Measured on 2,000 separated free-fall spheres (0.735 ms SIMD vs 0.837 ms scalar, 3 trials)."
    dataHref: "benchmarks/?view=studies&study=simd-parity"
    methodologyHref: "research/?article=simd-soa-scaling#methodology"
    runnableHref: "benchmarks/?view=studies&study=simd-parity"
  - id: simd-freefall-diff
    label: "SIMD vs Scalar Max Position Divergence"
    metricPath: simdStudy.casesById.separated-free-fall.maxPositionDiffM
    decimals: 4
    suffix: " m"
    context: "Zero observable divergence between compiled SIMD128 and scalar ST WASM binaries across all 3 parity cases."
    dataHref: "benchmarks/?view=studies&study=simd-parity"
    methodologyHref: "research/?article=simd-soa-scaling#methodology"
    runnableHref: "compare/?baseline=current-simd&candidate=current-scalar&scene=seven-box-stack&preset=reference&seed=1"
  - id: simd-budget-2ms
    label: "Free-Fall Sustainable Count @ 2 ms"
    metricPath: scalingById.scaling-free-fall.budgetsByEngine.gearbox3d.budget2ms.sustainableBodies
    decimals: 0
    suffix: " bodies"
    context: "Linearly interpolated between passing 4,000-body (1.55 ms) and 8,000-body (3.47 ms) measurements."
    dataHref: "benchmarks/?view=studies&study=scaling-free-fall"
    methodologyHref: "research/?article=simd-soa-scaling#methodology"
    runnableHref: "benchmarks/?view=studies&study=scaling-free-fall"
  - id: simd-budget-4ms
    label: "Free-Fall Sustainable Count @ 4 ms"
    metricPath: scalingById.scaling-free-fall.budgetsByEngine.gearbox3d.budget4ms.sustainableBodies
    decimals: 0
    prefix: "≥ "
    suffix: " bodies"
    context: "Highest tested 8,000-body sweep runs in 3.47 ms/step (reported as at-or-above-max-tested, never extrapolated)."
    dataHref: "data/studies/reference-dataset.csv"
    methodologyHref: "research/?article=simd-soa-scaling#methodology"
    runnableHref: "benchmarks/?view=studies&study=scaling-free-fall"
  - id: simd-mem-budget-2ms
    label: "Memory Sweep Sustainable Count @ 2 ms"
    metricPath: scalingById.scaling-memory-footprint.budgetsByEngine.gearbox3d.budget2ms.sustainableBodies
    decimals: 0
    prefix: "≥ "
    suffix: " bodies"
    context: "5,000 bodies step in 1.93 ms/step inside an 18.8 MB WASM heap."
    dataHref: "benchmarks/?view=studies&study=scaling-memory-footprint"
    methodologyHref: "research/?article=simd-soa-scaling#methodology"
    runnableHref: "benchmarks/?view=studies&study=scaling-memory-footprint"
experiments:
  - label: "Swap-and-Pop Slot Identity"
    href: "examples/?scene=swap-and-pop-identity&preset=reference&seed=1"
  - label: "Body Churn Pool Recycler"
    href: "examples/?scene=body-churn-pool-recycler&preset=reference&seed=1"
  - label: "Sleeping City 200"
    href: "examples/?scene=sleeping-city-200&preset=reference&seed=1"
benchmarks:
  - label: "SIMD128 vs Scalar Parity Study"
    href: "benchmarks/?view=studies&study=simd-parity"
  - label: "Free-Fall Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-free-fall"
  - label: "Memory Footprint Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-memory-footprint"
guides:
  - label: "WASM Memory Layout Architecture"
    href: "docs/?doc=architecture-wasm-memory"
  - label: "Performance Tuning Guide"
    href: "docs/?doc=performance"
---

## SoA + ShapePool Architecture

Hot rigid-body state in Gearbox3D—positions, quaternions, linear/angular velocities, inverse mass, world inverse inertia, and AABB bounds—lives in contiguous, fixed-capacity **Structure-of-Arrays (SoA)** buffers inside linear WebAssembly memory (`cpp/include/constants.h` ↔ `typescript/src/constants.ts`). Variable-size 3D geometry (convex hulls, triangle meshes, heightfields) is stored separately in `ShapePool` referenced by compact handles so the fixed fixture stride stays tight in L1/L2 cache.

TypeScript `Body` and `Fixture` wrappers read directly from `Float32Array` / `Int32Array` views backed by the WASM heap—eliminating per-frame serialization overhead when syncing transforms to Three.js or WebGPU renderers.

## 4-Wide Highway SIMD128 & Parity Discipline

Vectorized integration and broadphase/solver loops use Google Highway's portable 4-wide SIMD128 intrinsics (`-msimd128`), compiled alongside a separate diagnostic scalar build (`dist/wasm/gearbox3d-module-scalar.wasm`) from the exact same C++ sources.

Every SIMD path is held to strict parity:
- Native C++ unit tests verify SIMD vs scalar outputs directly.
- The website's `simd-parity` study executes both real compiled WASM binaries on `separated-free-fall` (2,000 spheres), `seven-box-stack`, and `dense-sphere-pile` and records exact speedup ratios and maximum position divergence.

## Methodology

1. **Frame-budget interpolation (`2 ms`, `4 ms`, `8 ms`):** For each scaling sweep (`scaling-free-fall`, `scaling-dense-pile`, `scaling-independent-islands`, `scaling-memory-footprint`), only points passing all physical invariants qualify. Between the highest passing count `P_lo` (`medianMs ≤ B`) and the next count `P_hi` (`medianMs > B`), sustainable body count is linearly interpolated. If the highest tested count still runs under budget `B`, Gearbox3D reports `≥ P_max` (`at-or-above-max-tested`) and **never fabricates unmeasured extrapolation**.
2. **4-Engine coverage:** Every scaling sweep runs Gearbox3D (ST SIMD WASM), Rapier 3D (`0.19.3` WASM), Jolt Physics (`1.1.2` WASM), and Cannon-es (`0.20.0` pure-JS ESM) under matched simulation parameters with zero rendering overhead.

## Findings & Discussion

- **SIMD vs Scalar:** On integration-heavy workloads (`separated-free-fall`), WASM SIMD128 delivers a measurable speedup with `0.0000 m` maximum position difference; on small 7-body stacks where solver control flow dominates, SIMD and scalar timings are essentially equal—reported honestly rather than inflated.
- **Memory discipline:** Fixed-capacity SoA buffers keep Gearbox3D's 5,000-body heap under 19 MB, avoiding the large static heap reservations typical of heavier C++ WASM ports.

Rerun these sweeps locally in your browser on the [Accuracy & Scaling Studies tab](../benchmarks/?view=studies&study=scaling-free-fall), or launch a live dual-iframe [SIMD vs Scalar Compare session](../compare/?baseline=current-simd&candidate=current-scalar&scene=seven-box-stack&preset=reference&seed=1).
