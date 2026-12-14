---
id: krb-energy-conservation
title: "3D Kinematic Restitution Balancing (KRB)"
topic: "Solver & Energy"
order: 1
summary: "Analytic rotational-plus-linear energy accounting that removes phantom kinetic energy injected by nonlinear position correction without velocity bias hacks."
tags: [krb, energy, contacts, solver, restitution]
methodologyAnchor: "methodology"
claims:
  - id: krb-oblique-on-gain
    label: "Oblique Bounce Peak Energy Gain (KRB ON)"
    metricPath: krbStudy.casesById.spinning-oblique-bounce.krbOnPeakGainPct
    decimals: 2
    suffix: "%"
    context: "Identical ST WASM binary, 450 steps at 60 Hz, e = 0.85; passes 3% mechanical energy bound."
    dataHref: "benchmarks/?view=studies&study=krb-ablation"
    methodologyHref: "research/?article=krb-energy-conservation#methodology"
    runnableHref: "examples/?scene=spinning-oblique-bounce&preset=reference&seed=1"
  - id: krb-oblique-off-gain
    label: "Oblique Bounce Peak Energy Gain (KRB OFF)"
    metricPath: krbStudy.casesById.spinning-oblique-bounce.krbOffPeakGainPct
    decimals: 2
    suffix: "%"
    context: "Same binary with hasKrb=false fails conservation at step 53 as position correction injects work."
    dataHref: "benchmarks/?view=studies&study=krb-ablation"
    methodologyHref: "research/?article=krb-energy-conservation#methodology"
    runnableHref: "examples/?scene=spinning-oblique-bounce&preset=krb-off&seed=1"
  - id: krb-oblique-overhead
    label: "Same-Binary KRB Step Cost Overhead"
    metricPath: krbStudy.casesById.spinning-oblique-bounce.krbOverheadPct
    decimals: 2
    prefix: "+"
    suffix: "%"
    context: "Measured across 3 trials on identical ST SIMD binary (KRB ON vs KRB OFF)."
    dataHref: "data/studies/reference-dataset.json"
    methodologyHref: "research/?article=krb-energy-conservation#methodology"
    runnableHref: "benchmarks/?view=studies&study=accuracy-spinning-impact"
  - id: krb-headon-on-ratio
    label: "Head-On Elastic Peak Energy Ratio (KRB ON)"
    metricPath: krbStudy.casesById.elastic-head-on-spheres.krbOnPeakEnergyRatio
    decimals: 4
    suffix: "× E₀"
    context: "Two elastic spheres colliding head-on over 240 steps stay bounded near 1.00× initial energy."
    dataHref: "benchmarks/?view=studies&study=krb-ablation"
    methodologyHref: "research/?article=krb-energy-conservation#methodology"
    runnableHref: "examples/?scene=elastic-head-on-spheres&preset=reference&seed=1"
experiments:
  - label: "Spinning Oblique Bounce (KRB ON)"
    href: "examples/?scene=spinning-oblique-bounce&preset=reference&seed=1"
  - label: "Elastic Head-On Spheres"
    href: "examples/?scene=elastic-head-on-spheres&preset=reference&seed=1"
  - label: "Newton's Cradle Five-Ball"
    href: "examples/?scene=newtons-cradle-five-ball&preset=reference&seed=1"
benchmarks:
  - label: "Same-Binary KRB Ablation Study"
    href: "benchmarks/?view=studies&study=krb-ablation"
  - label: "Spinning Impact Accuracy vs Cost Sweep"
    href: "benchmarks/?view=studies&study=accuracy-spinning-impact"
guides:
  - label: "Simulation Pipeline Architecture"
    href: "docs/?doc=architecture-pipeline"
  - label: "Collisions & Restitution Guide"
    href: "docs/?doc=collisions"
---

## Problem Statement

Sequential-impulse rigid-body solvers split contact resolution into two stages: velocity impulses (which enforce non-interpenetration and restitution `e`) and position correction (which resolves residual geometric overlap after integration). Because position correction displaces bodies against gravity and rotates them around off-center contact lever arms `r`, naive split-impulse or nonlinear Gauss-Seidel position projection silently injects mechanical energy `ΔE = m g Δh` on every energetic bounce.

In 3D, the effect is amplified whenever a spinning box or polyhedron lands obliquely on an edge or corner: the effective inverse mass along the contact normal couples linear inverse mass with the world-space inverse inertia tensor `R I⁻¹ Rᵀ`:

$$
k_n = m_A^{-1} + m_B^{-1} + \left( (r_A \times n)^\top I_A^{-1} (r_A \times n) + (r_B \times n)^\top I_B^{-1} (r_B \times n) \right)
$$

Without accounting for the work done by position correction, high-restitution bounces gain energy until objects bounce higher than their drop height or jitter indefinitely.

## 3D Kinematic Restitution Balancing

Gearbox3D applies an analytic **Kinematic Restitution Balancing (KRB)** energy tax directly to the post-correction velocity along the contact normal, derived cleanly in 3D from the actual position-correction displacement `Δx` and world-space inverse inertia tensor `I⁻¹ = R I_local⁻¹ Rᵀ`.

Key architectural rules:
- **Zero velocity-bias hacks:** KRB does not weaken restitution globally or inject artificial global damping.
- **Exact rotational coupling:** Angular impulse corrections use the same `r × n` effective-mass denominator as the contact solver.
- **Class-wide rule:** Applies uniformly to all unilateral contacts when `world.setHasKrb(true)` is enabled—never gated by scene ID or body shape.

## Methodology

Every number in the verified claims above is produced by the headless Node study runner (`npm run studies:site`) executing the **identical compiled single-threaded SIMD WASM binary** (`dist/wasm/gearbox3d-module-st.wasm`) twice per case: once with `hasKrb: true` and once with `hasKrb: false`.

1. **Spinning Oblique Bounce (`spinning-oblique-bounce`, 450 steps at 60 Hz):** A spinning unit box drops onto a static floor with restitution `0.85` and zero global damping. Total mechanical energy `E(t) = ½ m v² + ½ ωᵀ I ω + m g y` is recorded at every step relative to initial energy `E₀`.
2. **Elastic Head-On Spheres (`elastic-head-on-spheres`, 240 steps):** Two spheres collide repeatedly with high restitution inside a bounded test channel.
3. **Cross-Engine Cost-vs-Error Sweep (`accuracy-spinning-impact`):** Compares Gearbox3D (KRB ON and KRB OFF rungs), Rapier 3D, Jolt WASM, and Cannon-es across iteration/substep ladders, preserving every failing setting in the published dataset.

## Findings & Discussion

- With KRB enabled on the oblique spinning bounce, peak mechanical energy stays bounded within the 3% conservation tolerance across all 450 steps.
- Turning KRB off on the **exact same binary** causes energy gain to breach tolerance at step 53 and reach nearly 20% excess mechanical energy.
- The compute overhead is modest because the effective inverse mass `k_n` and lever arms `r × n` are already computed during manifold contact setup.

Inspect the full cost-vs-error sweep in [Accuracy & Scaling Studies](../benchmarks/?view=studies&study=accuracy-spinning-impact) or toggle `hasKrb` interactively in [Spinning Oblique Bounce](../examples/?scene=spinning-oblique-bounce&preset=reference&seed=1).
