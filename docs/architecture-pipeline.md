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
3. **Contact management:** Diff `currentPairs` vs `prevPairs` to emit `COLLISION_START` and `COLLISION_END` events into `eventData`.

## 3D Kinematic Restitution Balancing (KRB)

In Gearbox2D, KRB eliminates artificial energy gain from position-correction displacement by analytically taxing the energy added during penetration resolution. In 3D, the exact same principle applies to every contact point using the 3D effective mass along the contact normal:

$$K_n = m_A^{-1} + m_B^{-1} + \big((\mathbf{r}_A \times \mathbf{n})^\top \mathbf{I}_A^{-1} (\mathbf{r}_A \times \mathbf{n})\big) + \big((\mathbf{r}_B \times \mathbf{n})^\top \mathbf{I}_B^{-1} (\mathbf{r}_B \times \mathbf{n})\big)$$

and the recorded force-velocity change `FORCE_VX..FORCE_VZ` from integration. Both native and WASM builds expose `GEARBOX_DISABLE_KRB=1` and `world.setHasKrb(bool)` for clean A/B energy ablation tests.

## 3D Fluid Dynamics

Gearbox3D reserves first-class hooks in the step loop and TS API for both water and air:
- **Buoyancy (`buoyancy.h`):** Arbitrary 3D water plane (`surfacePoint`, `normal`, `density`, `velocity`). Computes submerged volume and center of buoyancy (analytical sphere cap, plane-clipped boxes & convex hulls via tetrahedral volume integration) to apply Archimedes lift, righting torque, and hydrodynamic drag.
- **Aerodynamics (`aerodynamics.h`):** Uniform atmosphere or 3D trilinear wind/density grid (`AirGrid3D`). Supports automatic drag, oriented 3D drag panels (`DragSurface3D`), and 3D lifting surfaces (`LiftingSurface3D`) with angle-of-attack polars (`Cl`, `Cd`).
