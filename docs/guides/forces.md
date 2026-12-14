---
id: forces
title: Forces, Impulses & ForceFields
section: Contacts, Constraints & Forces
order: 14
summary: Applying continuous forces and torques, instantaneous off-center impulses, angular impulses, and region-scoped box/sphere ForceFields with bitmask filtering.
tags: [forces, torque, impulse, forcefield, lever-arm, masks]
examples:
  - id: zero-gravity
    label: Zero Gravity Cluster
  - id: interactive-sandbox
    label: Interactive Sandbox
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
api:
  - Body.applyForce
  - Body.applyTorque
  - Body.applyImpulse
  - Body.applyAngularImpulse
  - World.createForceField
  - ForceField
---

# Forces, Impulses & ForceFields

Gearbox3D separates **continuous forces/torques** (integrated over `dt`, cleared each step) from **instantaneous impulses** (applied directly to linear/angular momentum via `invMass` and `R I⁻¹ Rᵀ`), and adds spatial **`ForceField`s** for wind tunnels, gravity wells, and thruster zones.

## Applying Impulses & Region ForceFields

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, 0, 0);

const crate = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  x: 0,
  y: 0,
  z: 0,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 1.0,
  categoryBits: 0x0002,
});

// Off-center impulse at world point (0, 0.5, 0) creates both +X translation and -Z spin
crate.applyImpulse(2.0, 0, 0, 0, 0.5, 0);

// Box ForceField applying continuous +Y lift only to categoryBits 0x0002
const updraft = world.createForceField({
  shape: "box",
  min: { x: -5, y: -5, z: -5 },
  max: { x: 5, y: 5, z: 5 },
  force: { x: 0, y: 12, z: 0 },
  mask: 0x0002,
});

for (let i = 0; i < 30; i++) world.step();
if (!(crate.x > 0.5 && crate.y > 0.5 && Math.abs(crate.wz) > 0.1)) {
  throw new Error("Expected off-center impulse spin and ForceField lift");
}

updraft.remove();
world.destroy();
```

## Defaults & Units

- `applyForce(fx, fy, fz)`: **Newtons** (`N`), integrated over `dt` (one step) and cleared after integration.
- `applyTorque(tx, ty, tz)`: **Newton-meters** (`N·m`), world-space vector.
- `applyImpulse(ix, iy, iz, px?, py?, pz?)`: **N·s** (`kg·m/s`); optional `(px, py, pz)` is a **world-space** application point generating lever-arm torque `(p - center) × J`.
- `applyAngularImpulse(ax, ay, az)`: **N·m·s**, world-space angular momentum impulse.
- `ForceFieldOptions`: `shape: "box" | "sphere"`, `force` in **Newtons**, optional `mask` (defaults to `0xFFFFFFFF`, affecting all dynamic bodies).

## View Lifetimes & Lifecycle

Queued forces and impulses accumulate into dedicated SoA columns (`NFX..NIAZ`) and are consumed and zeroed inside `world.step()`. `ForceField` instances stay active across steps until you call `field.remove()`, `world.clear()`, or `world.destroy()`, and can be mutated live via `field.update(options)`.

## Common Mistakes

- **Passing local coordinates to `applyImpulse`'s optional point `(px, py, pz)`:** The optional application point is in **world coordinates**; convert a local offset with `body.localToWorld(localPt)` first.
- **Calling `applyForce()` once and expecting a permanent thruster:** `applyForce()` applies for one step only; call it every step or use a persistent `ForceField`.

## Performance Implications

Discrete impulse integration skips empty 4-body blocks with SIMD checks, so idle bodies pay near-zero cost. `ForceField`s evaluate directly inside C++ without JS per-body iteration overhead.
