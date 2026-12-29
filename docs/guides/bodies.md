---
id: bodies
title: Rigid Bodies
section: Conventions & Core
order: 8
summary: Dynamic, fixed, and kinematic body types, mass and inertia properties, sleeping and waking, linear/angular damping, and queued forces/impulses.
tags: [bodies, dynamic, fixed, kinematic, mass, inertia, sleep, damping]
examples:
  - id: disappearing-floor
    label: Disappearing Floor (Wake Propagation)
  - id: multi-island-sleep-stress
    label: Multi-Island Sleep Stress
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
  - id: box-pyramid
    label: Box Pyramid
api:
  - Body
  - World.createBody
  - BODY_TYPES
  - Body.wakeUp
  - Body.isSleeping
  - Body.canSleep
  - Body.mass
---

# Rigid Bodies

Every simulated entity in Gearbox3D is a `Body` owning one or more `Fixture`s. Bodies come in three types defined in `BODY_TYPES`:

- **`BODY_TYPES.FIXED_OBJECT` (`0`):** Infinite mass, zero velocity, static walls/floors/terrain. Never moves under solver impulses.
- **`BODY_TYPES.DYNAMIC_OBJECT` (`1`):** Full 6-DOF rigid body responding to gravity, contacts, joints, forces, torques, impulses, buoyancy, and aerodynamics.
- **`BODY_TYPES.KINEMATIC_OBJECT` (`2`):** Infinite mass to the solver, but moves at its user-assigned `(vx, vy, vz)` and `(wx, wy, wz)` velocities to drive moving platforms, doors, or elevators.

## Creating and Controlling Bodies

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

const kinematicPlatform = world.createBody({
  id: 1,
  type: BODY_TYPES.KINEMATIC_OBJECT,
  x: 0,
  y: 1,
  z: 0,
  vx: 1.5,
  shape: SHAPES.BOX,
  width: 3,
  height: 0.4,
  depth: 3,
});

const dynamicBall = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 0,
  y: 3,
  z: 0,
  shape: SHAPES.SPHERE,
  radius: 0.5,
  density: 2.0,
  linearDamping: 0.05,
  angularDamping: 0.05,
  canSleep: true,
});

dynamicBall.applyImpulse(3.0, 0, 0);
for (let i = 0; i < 30; i++) world.step();

if (!(kinematicPlatform.x > 0.5 && dynamicBall.x > 0.5)) {
  throw new Error("Expected kinematic platform and dynamic ball to advance");
}
world.destroy();
```

## Defaults & Units

- `type`: `BODY_TYPES.DYNAMIC_OBJECT` (`1`)
- `x, y, z`: `0, 0, 0` m; `qx, qy, qz, qw`: `0, 0, 0, 1`
- `gscale` (`body.gScale`): `1.0` (per-body gravity multiplier; set `0` for zero-G objects)
- `linearDamping`: `0.0` (1/s), `angularDamping`: `0.0` (1/s)
- `canSleep`: `true`, `isSleeping`: `false`, `sleepTimeRequired`: `0.5` s

## View Lifetimes & Lifecycle

All numeric getters (`x`, `y`, `z`, `qx..qw`, `vx..vz`, `wx..wz`, `mass`, `flags`) read live SoA columns via `RowView`. Setting velocity, position, or queuing forces/impulses (`applyForce`, `applyTorque`, `applyImpulse`, `applyAngularImpulse`) automatically wakes a sleeping dynamic body on the next step.

## Common Mistakes

- **Using high global `linearDamping` instead of physical fluid drag:** Keep `linearDamping` near `0` when using 3D buoyancy or aerodynamics so physical drag isn't double-counted.
- **Assigning non-zero velocity to a `FIXED_OBJECT`:** Static bodies are not integrated; use `BODY_TYPES.KINEMATIC_OBJECT` for scripted moving obstacles.
- **Assigning `body.mass = m` directly without scaling inertia:** Prefer setting fixture `density` and calling `body.recomputeMassProperties()` so the 3×3 principal inertia tensor matches mass and geometry automatically.

## Performance Implications

Allowing resting dynamic bodies to sleep (`canSleep: true`) lets DFS island sleeping skip integration and contact solving for idle stacks, yielding dramatic speedups in dense scenes.

## Suspend a body or an assembly

Call `body.setEnabled(false)` between steps or create the body with
`enabled: false`. Use `body.isEnabled()` to check participation. To suspend an
assembly, pass its current wrappers to `world.setBodiesEnabled([hull, leg], false)`.
The world checks all wrappers before toggling any of them.

- A disabled body retains its identity, fixtures, pose, velocities and joint
  definitions. It remains accessible by ID. Its fixtures leave the broadphase
  and all spatial queries, including rays and shape casts. Sleeping bodies, in
  contrast, remain collidable.
- Integration, CCD, force fields, fluid loads and attached constraints pause.
  A gear pauses if any of its four endpoints is disabled. Other connected
  bodies can still move. Queued loads are discarded and forces, torques and
  impulses submitted while disabled are ignored.
- Disabling drops contact history without generating collision-end events.
  A later collision starts a fresh pair. Re-enable with `body.setEnabled(true)`
  to wake at the current pose with no catch-up time or cached constraint
  impulses. Align separated joint anchors before resuming to avoid an abrupt
  physical correction.
- Snapshots preserve participation. Reacquire wrappers after restoration.

Run `node examples/body-exclusion.mjs` from a built checkout to replay a
high-speed crossing while the suspended body is absent from collisions.

## Asymmetric compound inertia

Place the fixture mass center at the body origin. Each solid fixture contributes its rotated centroidal tensor plus the parallel-axis offset about that origin. The tensor retains all six symmetric entries in kg·m², so an angular impulse along X can also produce Y and Z rotation.

Use `body.localInertiaTensor` for the mass tensor, `body.localInverseInertiaTensor` for its inverse, and `body.worldInverseInertia` for the rotated inverse. The legacy `body.localInverseInertia` vector gives just the three diagonal entries of the inverse. Taking their reciprocals is only correct in principal axes. Use `body.rotationalKineticEnergy` for the full quadratic form in joules. The inertia overlay shows the principal directions and moments.

Run `node examples/compound-inertia.mjs` after building to check a two-cube assembly. A unit X angular impulse produces angular velocity (1.68421, 0.63158, 0) rad/s.

## Change mass and center of mass in place

Use `body.setMassProperties()` between steps for a dynamic body whose payload
changes. Supply `mass` in kg, `centerOfMass` as a **local displacement from
the current body origin** in meters, and `inertiaTensor` about the new center
in kg·m². The six entries are `xx`, `yy`, `zz`, `xy`, `xz`, and `yz`.
Alternatively supply `principalMoments` (an XYZ vector) and `principalFrame`
(a quaternion rotating the principal axes into body-local coordinates).
The body axes stay unchanged. For successive updates, subtract the previous
design-space center from the new one before calling.

The operation moves the origin and changes its linear velocity by ω × Δx
in world coordinates. Material points therefore keep their positions and
instantaneous velocities. The caller handles the momentum carried by fuel
or cargo and any additional thrust. Fixture IDs and geometry, joint anchors
and aerodynamic application points survive the change. Queued forces and
impulses retain their world-space application points. Connected solver
warm starts are invalidated. A disabled body stays disabled.

Invalid mass, center, or inertia throws before mutation. Moments must be
positive and obey the triangle inequalities. The supplied inertia overrides
fixture-derived inertia until you recompute mass properties, assign mass,
or make a fixture change that causes recomputation. Fixture densities
are unchanged. Keep the mass model in your application for the next update.

Run `node examples/mass-properties.mjs` after building to drain a rotating
offset tank, check an attachment across snapshot restore, and compare the
cost of in-place updates against rebuilding both fixtures.
