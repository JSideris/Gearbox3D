---
id: architecture-pipeline
title: 3D Simulation Pipeline, KRB & Fluid Dynamics
section: Architecture & Integration
order: 19
summary: Single-pass Sequential Impulse / PGS step loop, interleaved constraint ordering, 3D Kinematic Restitution Balancing derivation, islands, and fluid hooks.
tags: [pipeline, pgs, krb, solver, islands, fluids, architecture]
examples:
  - id: seven-box-stack
    label: Seven-Box Stack
  - id: spinning-oblique-bounce
    label: Spinning Oblique Bounce (KRB)
  - id: loaded-spring
    label: Loaded Spring (Interleaved PGS)
benchmarks:
  - id: spinning-box-impact
    label: Spinning Box Impact (KRB)
  - id: heavy-on-light-stack
    label: Heavy-on-Light Stack
api:
  - World.step
  - World.setHasKrb
  - World.setVelocityIterations
  - World.setPositionIterations
  - World.setVelocitySubSteps
---

# 3D Simulation Pipeline, KRB & Fluid Dynamics

Gearbox3D executes a single-pass Sequential Impulse / Projected Gauss-Seidel (PGS) step per `world.step()`, mirroring Gearbox2D's pipeline while adapting each stage for 3D rigid bodies.

## Step Pipeline (`world-step.cpp`)

1. **Wake propagation & frame setup**
   - Propagate wakefulness across connected joints when any body is asleep.
   - Snapshot previous positions & quaternions (`PREV_X..PREV_QW`) for render interpolation.
   - Clear per-step collision flags and diagnostic force/impulse columns; clear `eventData`.
2. **Substep loop (`velocitySubSteps`, default 1)**
   - **External loads & fluids:** Wake bodies receiving queued inputs; sample `ForceFieldRegistry`; apply 3D **Buoyancy** (`_applyBuoyancy`) and 3D **Aerodynamics** (`_applyAerodynamics`).
   - **Discrete impulses:** Apply queued linear (`NIX..NIZ`) and angular (`NIAX..NIAZ`) impulses via world inverse inertia tensor `R I⁻¹ Rᵀ`, skipping empty 4-body blocks with SIMD.
   - **SIMD velocity integration (`_integrateVelocitiesSIMD`):** 4-wide Highway SIMD pass applying gravity, continuous forces, torques, linear/angular damping, and velocity clamping, while recording `FORCE_VX..FORCE_VZ` for KRB.
   - **Fixture & 3D BVH sync:** Update world AABBs and refit/re-insert escaped leaves in the 3D dynamic BVH (`bvh.h`).
   - **Broadphase:** Self-query the 3D BVH with aggregated subtree pruning (`userCategory`/`userMask`, awake/sleep, `bodyId` self-exclusion).
   - **Narrowphase (`collision-solver.cpp`):** Analytical fast paths (Sphere/Box/Capsule/Plane) + GJK/EPA + face clipping into persistent 4-point contact manifolds.
   - **Islands & PGS solver (`_buildAndSolveIslands`):**
     - Load hot `SolverData` (velocity, angular velocity, `invMass`, symmetric 6-float world `invInertia`).
     - `preSolve`: build orthonormal 2-tangent friction basis, compute effective masses, apply warm-start impulses, and compute **3D KRB** energy tax.
     - Velocity iterations (`velocityIterations`, default 8): interleaved `joints -> contacts -> soft springs`. Graph-colored 4-wide SIMD batches for contacts and springs.
     - **SIMD position integration (`_integratePositionsSIMD`):** 4-wide Highway SIMD linear translation + quaternion integration/normalization + world inverse inertia tensor refresh (`R I_local⁻¹ Rᵀ`).
     - Position iterations (`positionIterations`, default 3): non-linear Baumgarte/position correction scaled by `krbPositionScale`.
     - Sleep evaluation & event emission.
   - With [CCD](guides/collisions.md#continuous-collision-detection) enabled, a velocity substep can include several impacts. External inputs are integrated once. Contact reports retain samples across solves.
3. **Contact management:** Diff `currentPairs` vs `prevPairs` to emit `COLLISION_START` and `COLLISION_END` events into `eventData`.

## 3D Kinematic Restitution Balancing (KRB)

In Gearbox2D, KRB eliminates artificial energy gain from position-correction displacement by analytically taxing the energy added during penetration resolution. In 3D, the exact same principle applies to every contact point using the 3D effective mass along the contact normal:

$$K_n = m_A^{-1} + m_B^{-1} + \big((\mathbf{r}_A \times \mathbf{n})^\top \mathbf{I}_A^{-1} (\mathbf{r}_A \times \mathbf{n})\big) + \big((\mathbf{r}_B \times \mathbf{n})^\top \mathbf{I}_B^{-1} (\mathbf{r}_B \times \mathbf{n})\big)$$

and the recorded force-velocity change `FORCE_VX..FORCE_VZ` from integration. Both native and WASM builds expose `GEARBOX_DISABLE_KRB=1` and `world.setHasKrb(bool)` for clean A/B energy ablation tests.

## 3D Fluid Dynamics

Gearbox3D reserves first-class hooks in the step loop and TS API for both water and air:
- **Buoyancy (`buoyancy.h`):** Arbitrary 3D water plane (`surfacePoint`, `normal`, `density`, `velocity`). Computes submerged volume and center of buoyancy (analytical sphere cap, plane-clipped boxes & convex hulls via tetrahedral volume integration) to apply Archimedes lift, righting torque, and hydrodynamic drag.
- **Aerodynamics (`aerodynamics.h`):** Uniform atmosphere or 3D trilinear wind/density grid (`AirGrid3D`). Supports automatic drag, oriented 3D drag panels (`DragSurface3D`), and 3D lifting surfaces (`LiftingSurface3D`) with angle-of-attack polars (`Cl`, `Cd`).

## Defaults & Units

- `dt = 1 / 60` s, `gravity = (0, -9.81, 0)` m/s²
- `velocityIterations = 8`, `positionIterations = 3`, `velocitySubSteps = 1`
- `hasKrb = true`, `speculativeMargin = 0.01` m

## View Lifetimes & Lifecycle

`world.step()` clears per-step event buffers at frame start and updates `PREV_X..PREV_QW` before substeps run. Read `world.onCollisionStart` / `onCollisionEnd` callbacks during `step()` and read final poses from `Body` getters or `world.bodyFloats` immediately afterward.

## Common Mistakes

- **Disabling KRB in production scenes:** `world.setHasKrb(false)` exists for A/B ablation studies; disabling KRB lets position correction inject energy into high-restitution bounces.
- **Cranking `velocityIterations` instead of `velocitySubSteps` for fast impacts:** Substeps improve temporal integration and speculative contact stability far more than excessive single-step velocity iterations.

## Performance Implications

Interleaved PGS keeps contacts, bilateral joints, and soft springs converged within fixed iteration counts (typically `8` velocity / `3` position iterations). Graph-colored 4-wide SIMD contact batches accelerate large piles, while DFS island sleeping skips settled stacks automatically.

## Verified KRB Ablation Snippet

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setTimeStep(1 / 60);
world.setHasKrb(true);

world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  shape: SHAPES.PLANE,
  nx: 0,
  ny: 1,
  nz: 0,
  restitution: 1.0,
});

const ball = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 3.0,
  shape: SHAPES.SPHERE,
  radius: 0.4,
  density: 1.0,
  restitution: 1.0,
  linearDamping: 0,
  angularDamping: 0,
  canSleep: false,
});

const initialE = ball.mass * 9.81 * ball.y;
let maxY = 0;
for (let i = 0; i < 120; i++) {
  world.step();
  if (i > 40 && ball.y > maxY) maxY = ball.y;
}
const peakE = ball.mass * 9.81 * maxY;
if (peakE > initialE * 1.03) {
  throw new Error(`KRB energy exceeded bound: ${peakE} > ${initialE}`);
}
world.destroy();
```
