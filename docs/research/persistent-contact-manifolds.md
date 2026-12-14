---
id: persistent-contact-manifolds
title: "Persistent 4-Point Contact Manifolds & 2-Axis Coulomb Friction"
topic: "Contacts & Friction"
order: 3
summary: "How 4-point manifold caching, warm-starting, and 2-axis tangent friction stabilize high mass-ratio stacks, inclined friction ramps, and dense piles."
tags: [manifolds, friction, stacking, contacts, pgs]
methodologyAnchor: "methodology"
claims:
  - id: manifold-heavy-stack-pen
    label: "10:1 Heavy-on-Light Penetration Proxy"
    metricPath: accuracyById.accuracy-heavy-stack.bestPassingByEngine.gearbox3d.primaryError
    decimals: 3
    suffix: " m"
    context: "Best passing Gearbox3D rung (8v/3p/1s) stays well under the 0.12 m tolerance on 10:1 mass ratio."
    dataHref: "benchmarks/?view=studies&study=accuracy-heavy-stack"
    methodologyHref: "research/?article=persistent-contact-manifolds#methodology"
    runnableHref: "examples/?scene=heavy-on-light-stack&preset=reference&seed=1"
  - id: manifold-heavy-stack-ms
    label: "10:1 Heavy Stack Step Time"
    metricPath: accuracyById.accuracy-heavy-stack.bestPassingByEngine.gearbox3d.medianMs
    decimals: 4
    suffix: " ms/step"
    context: "Median per-step latency at the 8v/3p/1s passing rung (3 trials, seed 1)."
    dataHref: "benchmarks/?view=studies&study=accuracy-heavy-stack"
    methodologyHref: "research/?article=persistent-contact-manifolds#methodology"
    runnableHref: "examples/?scene=seven-box-stack&preset=reference&seed=1"
  - id: manifold-friction-ramp-err
    label: "Coulomb Ramp Critical-Angle Error"
    metricPath: accuracyById.accuracy-friction-ramp.bestPassingByEngine.gearbox3d.primaryError
    decimals: 2
    suffix: "°"
    context: "Measured across an 11-angle ramp sweep against analytical θ_c = arctan(μ) (tolerance ≤ 4.0°)."
    dataHref: "benchmarks/?view=studies&study=accuracy-friction-ramp"
    methodologyHref: "research/?article=persistent-contact-manifolds#methodology"
    runnableHref: "examples/?scene=inclined-friction-ramp&preset=reference&seed=1"
  - id: manifold-dense-pile-2ms
    label: "Active Dense Pile @ 2 ms Budget"
    metricPath: scalingById.scaling-dense-pile.budgetsByEngine.gearbox3d.budget2ms.sustainableBodies
    decimals: 0
    prefix: "≥ "
    suffix: " bodies"
    context: "Gearbox3D sustains all 750 tested active pile spheres at 1.15 ms/step with zero invariant failures."
    dataHref: "benchmarks/?view=studies&study=scaling-dense-pile"
    methodologyHref: "research/?article=persistent-contact-manifolds#methodology"
    runnableHref: "examples/?scene=dense-sphere-hopper&preset=reference&seed=1"
experiments:
  - label: "Heavy-on-Light 10:1 Stack"
    href: "examples/?scene=heavy-on-light-stack&preset=reference&seed=1"
  - label: "Inclined Coulomb Friction Ramp"
    href: "examples/?scene=inclined-friction-ramp&preset=reference&seed=1"
  - label: "Masonry Arch Bridge"
    href: "examples/?scene=masonry-arch-bridge&preset=reference&seed=1"
  - label: "Dense Sphere Hopper"
    href: "examples/?scene=dense-sphere-hopper&preset=reference&seed=1"
benchmarks:
  - label: "Heavy Stack Accuracy vs Cost Sweep"
    href: "benchmarks/?view=studies&study=accuracy-heavy-stack"
  - label: "Friction Ramp Accuracy Sweep"
    href: "benchmarks/?view=studies&study=accuracy-friction-ramp"
  - label: "Dense Pile Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-dense-pile"
guides:
  - label: "Collisions & Contact Manifolds Guide"
    href: "docs/?doc=collisions"
  - label: "Shapes & Convex Hulls Guide"
    href: "docs/?doc=shapes"
---

## Four-Point Contact Manifolds & Warm-Starting

Stable 3D stacking requires supporting a face-on-face contact with a broad polygon of contact points rather than a single oscillating witness point. Gearbox3D maintains persistent manifolds of up to **4 contact points** per fixture pair, matching incoming narrowphase contacts to cached feature IDs and warm-starting each point's accumulated normal impulse `λ_n` and 2-axis orthonormal tangent friction impulses `(λ_t1, λ_t2)`.

During each PGS velocity iteration, each contact solves:
1. Unilateral normal impulse clamped to `λ_n ≥ 0`.
2. Two-axis Coulomb friction impulses clamped to the friction cone `|λ_t| ≤ μ λ_n` using the updated normal impulse from the same iteration.

Because warm-started impulses carry the static support weight across frames, stacks converge in far fewer iterations than cold-started solvers.

## Methodology

We evaluate contact accuracy and cost using three real WASM study sweeps in `reference-dataset.json`:
1. **`accuracy-heavy-stack`:** A 10:1 mass-ratio block resting atop a light base block, swept across 6–7 solver rungs per engine (from under-iterated `(2v, 1p, 1s)` up to `(16v, 6p, 2s)`). Every rung that exceeds the `0.12 m` penetration-proxy bound is retained in the published chart and marked `FAIL`.
2. **`accuracy-friction-ramp`:** Eleven identical boxes resting on slopes spanning below and above `θ_c = arctan(μ)` to measure static-to-kinetic Coulomb slip threshold accuracy (`≤ 4.0°` error tolerance).
3. **`scaling-dense-pile`:** Active sphere piles scaled from `50` to `750` bodies inside a static containment bin across Gearbox3D, Rapier 3D, Jolt WASM, and Cannon-es, computing sustainable counts at 2 ms, 4 ms, and 8 ms budgets.

## Findings & Discussion

- **Honest failure visibility:** Under-iterated rungs (`2v/1p/1s`) visibly sag past the penetration threshold and are displayed with error markers on the cost-vs-error frontier rather than hidden.
- **Strong convergence knee:** At `8v/3p/1s`, Gearbox3D drops penetration error well below 2 cm while staying near `0.014 ms/step`.
- **High contact throughput:** Persistent warm-started manifolds sustain all `750` tested spheres in an active dense pile well under the `2 ms` budget.

Inspect the cost-vs-error frontiers in [Heavy Stack Study](../benchmarks/?view=studies&study=accuracy-heavy-stack) and [Friction Ramp Study](../benchmarks/?view=studies&study=accuracy-friction-ramp).
