---
id: fluids
title: 3D Buoyancy & Aerodynamics
section: Contacts, Constraints & Forces
order: 15
summary: Archimedes buoyancy with center-of-buoyancy righting torque and hydrodynamic drag, plus 3D aerodynamics with uniform wind, AirGrid3D flow fields, drag panels, and lifting wing polars.
tags: [fluids, buoyancy, water, aerodynamics, air, drag, lift, glider, airgrid]
examples:
  - id: floating-hull
    label: Floating Hull
  - id: cargo-harbour
    label: Movable-Cargo Harbour (Flagship)
  - id: glider
    label: 3D Lifting-Surface Glider
  - id: air-grid-wind-shear
    label: AirGrid3D Wind Shear
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
api:
  - World.setWater
  - Body.setBuoyancy
  - Body.submersion
  - World.setAir
  - World.setAirGrid
  - Body.setAerodynamics
  - Body.setDragSurfaces
  - Body.setLiftingSurfaces
  - uniformAirProperties
---

# 3D Buoyancy & Aerodynamics

Gearbox3D models water and air directly in C++ so ships self-right under Archimedes torque and gliders generate realistic lift/drag without ad-hoc global damping hacks.

## 3D Buoyancy (`setWater`, `setBuoyancy`, `submersion`)

Configure a 3D water plane with `world.setWater()` and opt bodies in with `body.setBuoyancy()`:

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setWater({
  surfacePoint: { x: 0, y: 2.0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  density: 1000,
  drag: true,
});

// 1 m^3 wooden crate (500 kg/m^3 -> floats ~50% submerged in 1000 kg/m^3 water)
const crate = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 2.3,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 500,
  canSleep: false,
});
crate.setBuoyancy({ linearDrag: 2.5, angularDrag: 2.5 });

for (let i = 0; i < 180; i++) world.step();
const sub = crate.submersion;
if (!(sub.fraction > 0.35 && sub.fraction < 0.65 && sub.center !== null)) {
  throw new Error(`Unexpected submersion: ${JSON.stringify(sub)}`);
}
world.destroy();
```

## Fixture water loads

Call `world.setLoadReportingEnabled(true)` before stepping. Read
`fixture.getLoads()` for a single pontoon or filter `world.getLoads()` by
`fixtureId`. The latter reuses the world's live buffer. Copy values before
another step, restore or world mutation.

- Each wet solid fixture contributes one `buoyancy` sample per active velocity
  substep. Its `displacedVolume` is in m³ and `submergedFraction` is the
  submerged share of that fixture. Sum volumes within **one** substep.
  Dry fixtures, sensors, sleeping and disabled bodies produce no water rows.
- `point` is the fixture's submerged centroid in world space. Divide
  `linearImpulse` by `duration` for the force in newtons.
- The drag model samples the flow at the compound's submerged centroid and
  limits the force before reporting. Each `waterDrag` sample carries a share
  of this applied impulse and intrinsic angular drag proportional to displaced
  volume. This estimates the load distribution without resolving local
  pressure or flow around each float. The weighted fixture points reproduce
  the original drag moment.
- About a mount, add `angularImpulse` and the cross product of
  `point − mount` with `linearImpulse` for each water row. These rows
  already account for the whole body. Adding diagnostic totals again
  would double the load.

Run `node examples/float-loads.mjs` after building to split two floating
pontoons at a checkpoint and verify their support forces on replay.

## 3D Aerodynamics (`setAir`, `setAirGrid`, `setLiftingSurfaces`)

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setAir({ density: 1.225, velocity: { x: 0, y: 0, z: 0 } });

const wing = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 10,
  vx: 12,
  shape: SHAPES.BOX,
  width: 1.2,
  height: 0.1,
  depth: 2.4,
  density: 4.0,
  canSleep: false,
});
wing.setAerodynamics({ cd: 0.25 });
wing.setLiftingSurfaces([
  {
    localCenter: { x: 0, y: 0, z: 0 },
    localChordAxis: { x: 1, y: 0, z: 0 },
    localNormalAxis: { x: 0, y: 1, z: 0 },
    area: 2.8,
    polar: [
      { alpha: -0.25, cl: -0.8, cd: 0.08 },
      { alpha: 0.0, cl: 0.35, cd: 0.03 },
      { alpha: 0.2, cl: 1.15, cd: 0.09 },
    ],
  },
]);

for (let i = 0; i < 30; i++) world.step();
if (!(wing.x > 4.0 && wing.y > 8.5)) {
  throw new Error(`Expected wing glide lift, got x=${wing.x}, y=${wing.y}`);
}
world.destroy();
```

## Moving control surfaces

Give each panel a unique nonnegative 32-bit signed `id` within its body. Omitted
IDs default to the index in the setup list. Coordinates are body-local. Positive
deflection follows the right-hand rule around `hingeAxis`, which defaults
to the neutral span (chord × normal). The center rotates around `hingeOrigin`,
which defaults to `localCenter`. The neutral geometry and polar remain in memory.

```ts exec
import gearbox from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, 0, 0);
world.setAir({ density: 1 });
world.setLoadReportingEnabled(true);
const plane = world.createBody({
  shape: gearbox.shapes.SPHERE, radius: 1, mass: 100, vx: 20,
});
plane.setLiftingSurfaces([{
  id: 42, area: 1,
  localCenter: { x: -2, y: 0, z: 0 },
  localChordAxis: { x: 1, y: 0, z: 0 },
  localNormalAxis: { x: 0, y: 1, z: 0 },
  hingeOrigin: { x: -1, y: 0, z: 0 },
  hingeAxis: { x: 0, y: 0, z: 1 },
  polar: [{alpha: -0.2, cl: -1, cd: 0.02}, {alpha: 0.2, cl: 1, cd: 0.02}],
}]);
plane.setSurfaceDeflection(42, 0.1);
world.step();
const tail = plane.getSurfaceLoads()[0];
if (Math.abs(tail.liftForce.y - 100) > 0.001 || tail.hingeMoment >= 0)
  throw new Error("Check tail load and hinge direction");
world.destroy();
```

- Set the achieved angle in radians, including any trim or actuator limits.
  `setSurfaceDeflections([{ id: 42, angle: 0.1 }])` validates every command
  before applying any. The last command for an ID wins. Read the angle with
  `getSurfaceDeflection(id)`. Snapshots preserve neutral geometry and deflection.
- For a partial flap, supply `flapPolars` as a list of `{ deflection, polar }`
  rows in increasing deflection order. The parent wing stays fixed. Each
  row is sampled at the current angle of attack, then interpolated between
  deflections. Polar points must increase in `alpha`. Both dimensions clamp
  to their endpoint values. Include a neutral row since this table supersedes
  the base polar. Pass an empty list to `setLiftingSurfaces` to remove all wings.
- Optional `cm` coefficients add a pitching couple about the positive span.
  Moment equals dynamic pressure based on flow perpendicular to span times
  area, `chordLength` (default 1 m) and `cm`. The couple is independent of
  force limiting. `limited` reports lift or drag clipping.
- `world.getSurfaceLoads()` reuses rows for each active panel and velocity
  substep. A sleeping or excluded body, vacuum or negligible relative flow
  produces no row. `body.getSurfaceLoads()` filters those same views. Copy
  data before stepping, mutating or restoring the world.
- `localAirflow` is air velocity relative to the moving center in body axes.
  `dynamicPressure` uses the full relative speed in Pa. Lift and drag are
  applied world-space forces in N. `hingeMoment` is an estimate in N·m
  projected onto the hinge axis using the applied forces and intrinsic couple.
  It does not model pressure distribution or actuator dynamics.
- These values describe the same physical loads recorded by `world.getLoads()`.
  Count each impulse once. The lift row includes the intrinsic pitching impulse.
  Avoid also assigning the panel's drag area to an automatic drag model.

Run `node examples/control-surfaces.mjs` for elevator, differential roll,
rudder and replay checks.

## Defaults & Units

- `setWater`: `normal = (0, 1, 0)`, `density = 1000` kg/m³ (fresh water), `drag = true`, `velocity = (0, 0, 0)` m/s.
- `setBuoyancy`: `linearDrag = 0`, `angularDrag = 0` (set `2.0–4.0` for smooth settling).
- `setAir`: `density = 1.225` kg/m³ (sea-level air), `speedOfSound = 343` m/s, `velocity = (0, 0, 0)` m/s.
- `PolarPoint3D.alpha`: angle of attack in **radians**; `area` in **m²**.

## View Lifetimes & Lifecycle

`body.submersion` returns `{ volume, fraction, center }` computed on demand from the current body pose and active water plane (`center` is `null` when fully out of water). Pass `null` to `world.setWater(null)` or `world.setAir(null)` to disable fluid forces.

## Common Mistakes

- **Calling `setBuoyancy` or `setAerodynamics` on a `FIXED_OBJECT`:** Fluid forces act only on dynamic bodies.
- **Using `density: 1.0` for boats in `1000 kg/m³` water:** A `1 kg/m³` box is 1,000× lighter than water and will launch violently skyward! Use realistic SI densities (`300–900 kg/m³` for floating hulls, `2000–8000 kg/m³` for ballast keels).
- **Forgetting to COM-center compound hulls:** Center fixture `localX/Y/Z` around the true composite center of mass so the center of buoyancy sits above the body pivot for true self-righting metacentric torque.

## Performance Implications

Only bodies opted in via `setBuoyancy()` or `setAerodynamics()` are evaluated in `_applyBuoyancy` / `_applyAerodynamics`. `AirGrid3D` uses O(1) trilinear grid lookup per body/panel with zero per-step JS allocations.
