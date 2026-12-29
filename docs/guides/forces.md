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
  - Body.applyForceAtPoint
  - World.setLoadReportingEnabled
  - World.getLoads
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

// Off-center impulse at world-space offset (0, 0.5, 0) creates both +X translation and -Z spin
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
- `applyImpulse(ix, iy, iz, px?, py?, pz?)`: **N·s** (`kg·m/s`); optional `(px, py, pz)` is the **world-space offset** from the center of mass. It generates angular impulse `offset × J`.
- `applyAngularImpulse(ax, ay, az)`: **N·m·s**, world-space angular momentum impulse.
- `ForceFieldOptions`: `shape: "box" | "sphere"`, `force` in **Newtons**, optional `mask` (defaults to `0xFFFFFFFF`, affecting all dynamic bodies).

## View Lifetimes & Lifecycle

Queued forces and impulses accumulate into dedicated SoA columns (`NFX..NIAZ`) and are consumed and zeroed inside `world.step()`. `ForceField` instances stay active across steps until you call `field.remove()`, `world.clear()`, or `world.destroy()`, and can be mutated live via `field.update(options)`.

## Common Mistakes

- **Passing an absolute position to `applyImpulse`** gives the wrong lever arm. Convert a local point with `body.localToWorld(localPt)`, then subtract the body's center of mass.
- **Calling `applyForce()` once and expecting a permanent thruster:** `applyForce()` applies for one step only; call it every step or use a persistent `ForceField`.

## Performance Implications

Discrete impulse integration skips empty 4-body blocks with SIMD checks, so idle bodies pay near-zero cost. `ForceField`s evaluate directly inside C++ without JS per-body iteration overhead.

## Reading physical loads

Enable reporting **before** queuing any inputs. The stream preserves the
source even when two forces cancel in the body's accumulators. For example,
a thruster applying 60 N one metre from the center produces a 60 N·m moment.

```ts exec
import gearbox from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, 0, 0);
world.setTimeStep(1 / 60);
world.setLoadReportingEnabled(true);
const craft = world.createBody({
  id: 42,
  x: 5,
  fixtures: [{
    id: 11, shape: gearbox.shapes.BOX,
    width: 2, height: 2, depth: 2, density: 1,
  }],
});
craft.applyForceAtPoint(
  { x: 0, y: 60, z: 0 },
  { x: craft.x + 1, y: craft.y, z: craft.z },
  { sourceId: 101, fixtureId: 11 },
);
world.step();
let impulseY = 0;
for (const load of world.getLoads()) {
  if (load.kind === "force" && load.sourceId === 101) {
    impulseY += load.linearImpulse.y;
  }
}
if (Math.abs(impulseY - 1) > 1e-5 || !(craft.wz > 0))
  throw new Error("Expected 1 N·s of impulse and positive spin");
world.destroy();
```

Run `node examples/load-reporting.mjs` from a built checkout to reproduce a
pure couple, with a second simulation restored after queuing the inputs.

- `applyForce`, `applyTorque`, `applyAngularImpulse` and `applyImpulse` accept
  a final optional `{ sourceId, fixtureId }`. For `applyImpulse` supply all three
  lever-arm coordinates before the options. A source ID is a nonnegative
  signed 32-bit integer. Fixture attribution uses an external fixture ID
  belonging to that body. It labels the sample without changing mass or force.
- `applyForceAtPoint` takes a world-space point. The force and its initial
  world-space offset from the center are held over the step. Recompute them
  from local coordinates on subsequent steps for a rotating thruster.
- Each row describes one receiver. Vectors use world axes. Linear impulse
  is in N·s. Intrinsic angular impulse is in N·m·s. For a fixed origin O,
  sum `angularImpulse + (point − O) × linearImpulse` once per row. At a
  moving attachment use its position at the sample time. Gravity acts at
  the mass center. The application owns distribution across parts.
- `step` is the completed world step. `substep` starts at zero. `timeOffset`
  and `duration` are seconds from step start and seconds of integration,
  respectively. Discrete impulse and angular impulse rows have zero duration.
  Gravity, fields, surface and queued forces integrate once per velocity
  substep. Contacts and joints use each actual CCD interval. An exhausted CCD
  budget can leave the last interval short. Divide summed impulse by the
  outer step duration for mean load. Compare individual impact impulses
  directly to shock limits.
- Contact rows include both friction directions and the final normal
  impulse. Joint rows include the final solver multipliers at each anchor,
  including the warm start once. Both sides are emitted, including fixed
  supports and both gear ports. Filter to the receiver before summing.
  These rows already include the effects measured by contact reports and
  reaction getters. Position correction, sleep, numerical velocity caps,
  global damping and direct edits of raw buffers have no source rows.
- `field` uses its field ID as `sourceId`. `lift` and `aeroDrag` record
  post-limit forces. Drag panels use their zero-based panel index as
  `sourceId`. Wing lift and drag share `surfaceId`. Each wet fixture has a `buoyancy`
  row and, when drag acts, a `waterDrag` row at its submerged centroid.
  See the [water load accounting guide](fluids.md#fixture-water-loads).
- `world.getLoads()` returns pooled live views over WASM memory. Native
  buffers grow to peak demand without dropping rows. Body, fixture and
  joint `getLoads()` methods allocate filtered arrays of those same views.
  Read or copy individual values before another step, mutation, restore or
  destruction. Snapshots retain reporting enablement and pending sources.
  Restoring or cloning starts with empty output. Disabling clears attribution
  and prior rows while leaving physical inputs intact.

## From load reports to breakage

Open `examples/breakable-aircraft.html` over HTTP from a built checkout.
The elevator generates lift and drag on the tail body. A fixed joint at the
tail root transmits the resulting loads to the fuselage.

1. Change the deflection before stepping. Use `world.getSurfaceLoads()` to
   inspect the aerodynamic forces and the estimated hinge moment. The hinge
   and the tail root are different measurement points.
2. For bending at the root, select joint rows for the mount ID on the tail
   side. Sum the signed Z angular impulses at this anchor and divide by
   the step duration. The example uses a planar motion with Z as the bending
   axis. In 3D, project onto the relevant axis at each sample.
3. Compare the magnitude of the step average with a game-defined strength.
   Copy report values and collect failed mount IDs before removing any joint.
   Remove each failed joint once between steps. Both bodies keep moving.
4. Rewind to compare settings. Reacquire wrappers by ID after restore.
   Save application state such as damage history separately.

An inline compound has one rigid velocity field and no solved joint between
its fixtures. Use fixture attribution and the application's connection graph
to estimate internal loads there, or model the interfaces of interest as
fixed joints between separate bodies.
