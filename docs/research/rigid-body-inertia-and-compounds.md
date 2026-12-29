---
id: rigid-body-inertia-and-compounds
title: "3D Rigid-Body Inertia Tensors & Compound Fixtures"
topic: "Rigid-Body Dynamics"
order: 2
summary: "Parallel-axis theorem aggregation, rotated fixture inertia transforms, and world-space inverse inertia tensors R I⁻¹ Rᵀ for accurate gyroscopic and compound motion."
tags: [inertia, compound, rotation, quaternions, dynamics]
methodologyAnchor: "methodology"
claims:
  - id: inertia-spinning-error
    label: "Spinning Impact Peak Energy Gain"
    metricPath: accuracyById.accuracy-spinning-impact.bestPassingByEngine.gearbox3d.primaryError
    decimals: 2
    suffix: "%"
    context: "Best passing Gearbox3D rung (12v/4p/1s) preserves rotational + translational energy on oblique impact."
    dataHref: "benchmarks/?view=studies&study=accuracy-spinning-impact"
    methodologyHref: "research/?article=rigid-body-inertia-and-compounds#methodology"
    runnableHref: "examples/?scene=free-rotation-dzhanibekov&preset=reference&seed=1"
  - id: inertia-spinning-ms
    label: "Spinning Impact Step Time"
    metricPath: accuracyById.accuracy-spinning-impact.bestPassingByEngine.gearbox3d.medianMs
    decimals: 4
    suffix: " ms/step"
    context: "Median per-step latency for full 3D inertia transform + KRB contact resolution (3 trials, seed 1)."
    dataHref: "data/studies/reference-dataset.json"
    methodologyHref: "research/?article=rigid-body-inertia-and-compounds#methodology"
    runnableHref: "examples/?scene=rotated-fixture-inertia&preset=reference&seed=1"
  - id: inertia-islands-2ms
    label: "Independent Multi-Body Stacks @ 2 ms"
    metricPath: scalingById.scaling-independent-islands.budgetsByEngine.gearbox3d.budget2ms.sustainableBodies
    decimals: 0
    suffix: " bodies"
    context: "Sustainable dynamic body count across independent 4-box islands within a 2 ms step budget."
    dataHref: "benchmarks/?view=studies&study=scaling-independent-islands"
    methodologyHref: "research/?article=rigid-body-inertia-and-compounds#methodology"
    runnableHref: "examples/?scene=tower-crane&preset=reference&seed=1"
experiments:
  - label: "Rotated Fixture Inertia Regression"
    href: "examples/?scene=rotated-fixture-inertia&preset=reference&seed=1"
  - label: "Dzhanibekov Intermediate-Axis Instability"
    href: "examples/?scene=free-rotation-dzhanibekov&preset=reference&seed=1"
  - label: "Compound L-Bracket Interlock"
    href: "examples/?scene=compound-l-bracket-interlock&preset=reference&seed=1"
  - label: "Slewing Tower Crane Flagship"
    href: "examples/?scene=tower-crane&preset=reference&seed=1"
benchmarks:
  - label: "Spinning Impact Accuracy Sweep"
    href: "benchmarks/?view=studies&study=accuracy-spinning-impact"
  - label: "Independent Islands Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-independent-islands"
guides:
  - label: "Bodies & Mass Properties Guide"
    href: "docs/?doc=bodies"
  - label: "Quaternions & Rotations Guide"
    href: "docs/?doc=quaternions"
---

## Exact Compound Inertia in Local Coordinates

Real game objects—tables, L-brackets, cargo barges, cranes, and vehicles—rarely have diagonal inertia tensors aligned with their initial spawn axes. When multiple fixtures are attached to a single rigid body with local offsets `p_i` and local rotations `q_i`, Gearbox3D accumulates exact mass properties:

1. Compute each fixture's volume `V_i`, mass `m_i = ρ_i V_i`, and local center of mass `c_i`.
2. Center the fixture coordinates on the combined mass center `C = (Σ m_i c_i) / M` in the application. Gearbox3D measures offsets from the body origin. Use `body.setMassProperties()` to move that origin explicitly.
3. Rotate each fixture's primitive inertia tensor into body space via `R_i I_prim R_iᵀ`, then shift it to the combined center of mass using the 3D parallel-axis theorem:

$$
I_{\text{body}} = \sum_i \left( R_i I_{\text{prim},i} R_i^\top + m_i \left( \|d_i\|^2 \mathbf{1}_3 - d_i d_i^\top \right) \right), \quad d_i = c_i - C
$$

4. Store all six components of the symmetric inverse tensor in the body SoA. Each step transforms it into world coordinates with `I_world⁻¹ = R I_body⁻¹ Rᵀ`. Diagnostic overlays derive principal directions separately.

## Why Diagonal Approximations Fail

Approximating rotated or compound shapes with axis-aligned bounding-box inertia breaks three observable physical behaviors:
- **Rotated fixture spin-axis coupling:** An elongated rod attached at 45° must resist torque differently along its length than perpendicular to it.
- **Intermediate-axis (Dzhanibekov) flips:** Free rotation near the intermediate principal axis requires distinct principal moments `I₁ < I₂ < I₃` and accurate gyroscopic integration (`ω × (I ω)`).
- **Offset-COM stability:** Tables, hulls, and tower crane counterweights tip or self-right only when lever arms are measured from the true mass-weighted center of mass.

## Methodology

We verify inertia accuracy through two complementary channels:
- **Deterministic headless regression scenes:** `rotated-fixture-inertia`, `free-rotation-dzhanibekov`, `gyroscopic-precession-top`, and `table-and-chairs-offset-com` run in CI on every build to check angular momentum, rotational kinetic energy, and principal-axis response.
- **Cost-vs-error & island-scaling studies (`accuracy-spinning-impact` and `scaling-independent-islands`):** Measure step latency and energy conservation across all 4 adapters on compiled WASM and pure-JS baselines (`3 trials`, `seed 1`).

## Findings & Discussion

Keeping principal-frame inertia in compact SoA buffers allows Gearbox3D to evaluate exact 3D world-space inverse inertia tensors across hundreds of independent articulated stacks within a 2 ms step budget while maintaining rotational energy conservation on oblique impacts.

Try the interactive [Dzhanibekov Free-Rotation Demo](../examples/?scene=free-rotation-dzhanibekov&preset=reference&seed=1) or inspect the [Slewing Tower Crane Flagship](../examples/?scene=tower-crane&preset=reference&seed=1).
