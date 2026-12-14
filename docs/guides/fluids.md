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
