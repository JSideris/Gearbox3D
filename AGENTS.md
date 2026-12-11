# Gearbox3D — Engineering & Agent Notes

Web-first 3D rigid-body engine for **fast, high-fidelity, realtime games**. Same core philosophy as Gearbox2D: stay in a single-pass sequential-impulse / PGS pipeline (WASM, fixed iteration counts, 4-wide Highway SIMD, optional pthreads).

Fidelity means **no fake energy, no scene-specific silencing of constraints**, and rules that apply to an entire constraint class.

## Solver & Architecture Policy

- **Contacts** are hard unilateral constraints with up to 4 persistent manifold points and 2-axis Coulomb friction. **Soft springs** (`frequencyHz > 0`) are CFM / Baumgarte+gamma in velocity space.
- **Interleaved PGS order**: solve joints, then contacts, then soft springs so contacts-last does not starve bilateral springs.
- **3D Kinematic Restitution Balancing (KRB)**: analytic energy tax on position-correction displacement, derived cleanly in 3D (linear + rotational `r × n` effective mass via world inverse inertia tensor `R I⁻¹ Rᵀ`). Do not add velocity bias to hide solver bugs.
- **SoA + ShapePool split**: hot per-body and per-fixture state lives in dense fixed-capacity SoA buffers (`cpp/include/constants.h` ↔ `typescript/src/constants.ts`). Variable-size 3D geometry (convex hulls, triangle meshes, heightfields) MUST live in `ShapePool` referenced by handle — never bloat the fixed fixture stride.
- **SIMD / scalar parity**: every vectorized constraint or integration path must match its scalar counterpart in native tests.
- **Fluid dynamics**: buoyancy (Archimedes + center-of-buoyancy torque + hydrodynamic drag) and aerodynamics (3D drag panels, lifting surfaces, uniform or 3D-grid atmosphere) replace ad-hoc global damping where physical drag is wanted.

## API Parity with Gearbox2D

Keep naming, lifecycle, and zero-copy ergonomics aligned with Gearbox2D wherever 3D permits:
- `gearbox.init({ mode })`, `createWorld()`, `world.step()`, `world.clear()`, `world.destroy()`
- `world.createBody()`, `world.removeBody()`, `Body` / `Fixture` / `Joint` wrappers backed by `BufferView` & `RowView`
- `world.setWater()`, `body.setBuoyancy()`, `world.setAir()`, `body.setAerodynamics()`, `world.createForceField()`
- Zero-copy spatial queries (`queryAABB`, `queryRadius`, `raycast`, batched queries)

## Invariant-Based Tests

- Keep `cpp/include/constants.h` and `typescript/src/constants.ts` 100% synchronized.
- Run `make test`, `make test-st`, `npm run test:ts`, and `npm run test:wasm` when changing SoA layout, slots, integration, or constraints.
- Test invariants (energy conservation under KRB, slot integrity after swap-and-pop, SIMD vs scalar parity, heap-growth view refresh), not frozen workarounds.

## Forbidden

- Scene-specific or body-name solver branches
- Island-wide spring weakening or killing constraints to hide penetration
- Reusing length constants (`MAX_POSITION_CORRECTION`, `PENETRATION_SLOP`) as impulse/force caps
- Scalar-only or SIMD-only constraint math
