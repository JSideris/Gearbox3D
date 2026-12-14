---
id: units
title: Units, Scale & Solver Tolerances
section: Conventions & Core
order: 5
summary: SI unit conventions (meters, kilograms, seconds, radians), recommended rigid-body scale range, and solver tolerance constants.
tags: [units, si, scale, tolerances, slop, gravity]
examples:
  - id: seven-box-stack
    label: Seven-Box Stack
  - id: heavy-on-light-stack
    label: Heavy-on-Light Stack
benchmarks:
  - id: heavy-on-light-stack
    label: Heavy-on-Light Stack
api:
  - World.setGravity
  - World.setSpeculativeMargin
  - World.setVelocityIterations
  - World.setPositionIterations
---

# Units, Scale & Solver Tolerances

Gearbox3D uses standard **SI units** throughout its C++ solver and TypeScript API. Keeping dynamic body dimensions and masses in the engine's tuned physical scale ensures stable contacts, accurate sleeping, and realistic buoyancy/aerodynamics.

| Quantity | Unit | Typical Range / Default |
| --- | --- | --- |
| Length / Position | meters (`m`) | Dynamic body sizes `0.1 m` – `10 m` |
| Time | seconds (`s`) | `dt = 1 / 60` s (`0.01667` s) |
| Mass | kilograms (`kg`) | Mass ratios `<= 10:1` in stacked contacts |
| Density | `kg / m³` | Default `1.0`; water `1000`; air `1.225` |
| Angle / Angular Velocity | `rad` / `rad/s` | Identity quat `(0, 0, 0, 1)` |
| Linear Velocity | `m/s` | Clamped internally at `MAX_LINEAR_VELOCITY` |
| Force / Impulse | `N` / `N·s` | `F = m·a`, `J = m·Δv` |
| Torque / Angular Impulse | `N·m` / `N·m·s` | World-space vectors |

## Defaults & Units

- `gravity`: `(0, -9.81, 0)` m/s².
- `speculativeMargin`: `0.02` m (`world.setSpeculativeMargin(0.02)`).
- `velocityIterations`: `8`, `positionIterations`: `3`, `velocitySubSteps`: `1`.
- Sleep thresholds are calibrated in SI (`m/s` and `rad/s`) assuming ~`0.2 m` – `10 m` objects.

## View Lifetimes & Lifecycle

Changing `world.setGravity()`, `world.setTimeStep()`, or `world.setSpeculativeMargin()` takes effect on the very next `world.step()` without recreating bodies or invalidating `BufferView`s.

## Common Mistakes

- **Modeling in pixels or centimeters (100× too large):** A 100-unit crate under `-9.81` gravity looks like it falls in slow motion, and penetration slop (`~0.005 m`) becomes invisible while velocity caps distort motion. Convert art assets to meters at import time.
- **Using millimeters (0.001 m dynamic boxes):** Slop and speculative margin (`0.02 m`) will dwarf the geometry.
- **Extreme mass ratios (e.g., 10,000 kg boulder atop a 1 kg crate):** Increases PGS iteration requirements; use higher `velocityIterations` / `velocitySubSteps` or keep stacked mass ratios modest.

## Performance Implications

Well-scaled SI bodies converge in `8` velocity iterations and `3` position iterations and enter sleep cleanly. Oversized or undersized coordinates force extra contact churn and prevent island sleeping.

## Verified SI Scale Check

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setTimeStep(1 / 60);

// 1 m^3 box with density 500 kg/m^3 => exact 500 kg mass
const crate = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 10,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 500,
  linearDamping: 0,
});

if (Math.abs(crate.mass - 500) > 1e-2) {
  throw new Error(`Expected 500 kg mass, got ${crate.mass}`);
}

// 1 second of free fall: Δy ≈ -0.5 * g * t^2 ≈ -4.905 m
for (let i = 0; i < 60; i++) world.step();
if (Math.abs((10 - crate.y) - 4.905) > 0.2) {
  throw new Error(`Unexpected 1s free-fall drop: ${10 - crate.y}`);
}
world.destroy();
```
