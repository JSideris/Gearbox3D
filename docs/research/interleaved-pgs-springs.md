---
id: interleaved-pgs-springs
title: "Interleaved PGS Order: Joints, Contacts & Soft CFM Springs"
topic: "Joints & Soft Constraints"
order: 4
summary: "Why Gearbox3D solves hard joints, then contacts, then velocity-space CFM soft springs inside the PGS loop—and how spring stiffness interacts with timestep."
tags: [springs, joints, cfm, pgs, suspension, seismic]
methodologyAnchor: "methodology"
claims:
  - id: springs-islands-4ms
    label: "Independent Multi-Body Stacks @ 4 ms"
    metricPath: scalingById.scaling-independent-islands.budgetsByEngine.gearbox3d.budget4ms.sustainableBodies
    decimals: 0
    prefix: "≥ "
    suffix: " bodies"
    context: "Interleaved PGS sustains all 800 tested stacked bodies across 200 islands in 2.51 ms/step."
    dataHref: "benchmarks/?view=studies&study=scaling-independent-islands"
    methodologyHref: "research/?article=interleaved-pgs-springs#methodology"
    runnableHref: "examples/?scene=vehicle-suspension&preset=reference&seed=1"
  - id: springs-stack-ms
    label: "Interleaved Stack Convergence Latency"
    metricPath: accuracyById.accuracy-heavy-stack.bestPassingByEngine.gearbox3d.medianMs
    decimals: 4
    suffix: " ms/step"
    context: "Best passing 10:1 stack rung demonstrates low per-iteration overhead in the interleaved PGS loop."
    dataHref: "benchmarks/?view=studies&study=accuracy-heavy-stack"
    methodologyHref: "research/?article=interleaved-pgs-springs#methodology"
    runnableHref: "examples/?scene=loaded-spring&preset=reference&seed=1"
  - id: springs-oscillator-baseline
    label: "Analytical Oscillator Best Passing RMS Error (Cross-Engine)"
    metricPath: accuracyById.accuracy-damped-oscillator.bestPassingByEngine.rapier3d.primaryError
    decimals: 4
    suffix: " m"
    context: "Measured in the cross-engine damped oscillator sweep; velocity-space CFM damping trades exact 1-substep phase accuracy for unconditional stability."
    dataHref: "benchmarks/?view=studies&study=accuracy-damped-oscillator"
    methodologyHref: "research/?article=interleaved-pgs-springs#methodology"
    runnableHref: "benchmarks/?view=studies&study=accuracy-damped-oscillator"
experiments:
  - label: "4-Wheel Sprung Rover Flagship"
    href: "examples/?scene=vehicle-suspension&preset=reference&seed=1"
  - label: "Earthquake Shake Table Flagship"
    href: "examples/?scene=earthquake-table&preset=reference&seed=1"
  - label: "Loaded Spring Equilibrium"
    href: "examples/?scene=loaded-spring&preset=reference&seed=1"
  - label: "Recirculating Marble Machine"
    href: "examples/?scene=marble-machine&preset=reference&seed=1"
benchmarks:
  - label: "Damped Oscillator Accuracy Sweep"
    href: "benchmarks/?view=studies&study=accuracy-damped-oscillator"
  - label: "Independent Islands Scaling Study"
    href: "benchmarks/?view=studies&study=scaling-independent-islands"
guides:
  - label: "Joints & Soft Springs Guide"
    href: "docs/?doc=joints"
  - label: "Simulation Pipeline Architecture"
    href: "docs/?doc=architecture-pipeline"
---

## Why Solve Order Matters

In a single-pass Projected Gauss-Seidel (PGS) solver, constraint order determines which class gets the final velocity correction before position integration. If hard unilateral contacts are always solved *last*, high-frequency ground contacts overwrite impulses from bilateral soft springs (`frequencyHz > 0`) attached to suspensions, isolation bearings, or shock absorbers—causing wheel-hop, sagging cushions, or starved base-isolation springs.

Gearbox3D uses a deterministic **interleaved PGS order**:
1. **Hard bilateral joints** (`HingeJoint`, `SliderJoint`, `BallSocketJoint`, `DistanceJoint`, `GearJoint`).
2. **Unilateral contacts** (4-point manifolds with 2-axis Coulomb friction).
3. **Soft springs (`frequencyHz > 0`)** formulated with implicit **Constraint Force Mixing (CFM)** and Baumgarte `gamma` in velocity space:

$$
\omega = 2\pi f, \quad c = 2 m_{\text{eff}} \zeta \omega, \quad k = m_{\text{eff}} \omega^2, \quad \gamma = \frac{1}{\Delta t (c + \Delta t k)}
$$

## Implicit CFM Trade-Offs (Honest Measurement)

Implicit velocity-space CFM springs never explode at stiff frequencies even at `1/60 s` single substeps, which makes them ideal for vehicle suspension struts, seismic isolation bearings, and cloth grids. However, implicit Euler / Baumgarte softening introduces measurable numerical damping and phase lag relative to a continuous analytical harmonic oscillator at coarse timesteps.

Our cross-engine **`accuracy-damped-oscillator`** study explicitly keeps every Gearbox3D and competitor point—including rungs that fail the tight `0.06 m` analytical RMS envelope—so developers can see this trade-off directly rather than reading cherry-picked claims.

## Methodology

- **`accuracy-damped-oscillator`:** Sweeps `substeps ∈ {1, 2, 4}` and iteration counts on an undamped/underdamped 2 Hz mass-spring oscillator against its closed-form analytical trajectory.
- **Flagship mechanical stress tests:** `vehicle-suspension` (4-wheel `SliderJoint` + `SpringJoint` + motorized `HingeJoint` rover over washboard bumps) and `earthquake-table` (rigid vs `SpringJoint` base-isolated towers on a harmonic shake table) verify contact-plus-spring coupling headlessly in CI.

## Findings & Discussion

- Interleaved joints → contacts → soft springs eliminates spring starvation in vehicle suspensions and seismic isolation mounts without weakening contacts or resorting to scene-specific hacks.
- For applications requiring exact harmonic phase over many cycles (rather than real-time stability under heavy contact loads), increasing substeps reduces implicit CFM phase lag predictably.

Explore the flagship [4-Wheel Sprung Rover](../examples/?scene=vehicle-suspension&preset=reference&seed=1) and [Earthquake Shake Table](../examples/?scene=earthquake-table&preset=reference&seed=1), or inspect the raw sweep in [Damped Oscillator Study](../benchmarks/?view=studies&study=accuracy-damped-oscillator).
