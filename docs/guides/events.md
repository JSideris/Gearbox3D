---
id: events
title: Events & Sensors
section: Contacts, Constraints & Forces
order: 12
summary: Opt-in collision start/end events (wantsEvents), sleep/wake notifications, sensor triggers, and event callback lifetime semantics.
tags: [events, onCollisionStart, onCollisionEnd, onSleep, onWake, sensors, wantsEvents]
examples:
  - id: disappearing-floor
    label: Disappearing Floor (Wake Events)
  - id: interactive-sandbox
    label: Interactive Sandbox
benchmarks:
  - id: independent-collision-pairs
    label: Independent Collision Pairs
api:
  - World.getContacts
  - World.setContactReportingEnabled
  - World.onContactImpulse
  - World.onCollisionStart
  - World.onCollisionEnd
  - World.onSleep
  - World.onWake
  - EVENT_TYPES
  - FIXTURE_FLAGS
---

# Events & Sensors

Gearbox3D dispatches lifecycle and contact notifications from C++ via a compact float `eventData` buffer read at the end of `world.step()`. Events are **opt-in per body** via `wantsEvents: true` so large background piles pay zero event-queue overhead.

## Subscribing to Collision & Sleep Events

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

const started: Array<[number | undefined, number | undefined]> = [];
world.onCollisionStart = (idA, idB) => {
  started.push([idA, idB]);
};

// Trigger sensor volume at y = 1.5 m
world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  y: 1.5,
  shape: SHAPES.BOX,
  width: 4,
  height: 0.4,
  depth: 4,
  isSensor: true,
  wantsEvents: true,
});

// Falling ball with wantsEvents enabled
world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 3.0,
  shape: SHAPES.SPHERE,
  radius: 0.4,
  wantsEvents: true,
});

for (let i = 0; i < 60; i++) world.step();
if (started.length === 0) {
  throw new Error("Expected at least one sensor COLLISION_START event");
}
world.destroy();
```

## Contact reporting

Reporting defaults to off. Enable it before stepping. In this example, `wheelFixture` is the fixture for a wheel. It works independently of diagnostic overlays and the collision lifecycle event flags.

```js
world.setContactReportingEnabled(true);
world.onContactImpulse = (hit) => {
  if (hit.impactSpeed > 3) {
    console.log(hit.fixtureIdA, hit.fixtureIdB, hit.normalImpulse);
  }
};
world.step();

let loadImpulse = 0;
for (const sample of wheelFixture.getContacts()) {
  loadImpulse += sample.normalImpulse;
}
```

- `world.getContacts()` returns reusable views of all solved points and sensor overlaps from the most recent step, including intermediate velocity substeps. Each sample carries a zero-based `substep` and a feature `contactKey`. Sleeping pairs that skip solving do not generate solved samples.
- `body.getContacts()` and `fixture.getContacts()` produce filtered arrays of those same views. IDs use external IDs where assigned and otherwise fall back to internal IDs. Use `internalBodyIdA`, `internalFixtureIdA` and the corresponding B properties to look up wrappers directly.
- Impulse is measured in N·s and speed in m/s. The normal points from A to B. The impulse on B is the sum of `normal * normalImpulse`, `tangent1 * tangentImpulse1` and `tangent2 * tangentImpulse2`. The opposite impulse acts on A. The reported speed is pre-solve relative closing speed along the normal at the contact point, including angular motion.
- Sum individual `normalImpulse` values for a load across samples. Alternatively, read `pairNormalImpulse` once for each fixture pair. It repeats the whole-step scalar total on every sample.
- Sensor overlaps have `isSensor === true` and zero impulses. Negative depths indicate speculative contacts. Only points with positive normal impulse invoke `onContactImpulse`, including sustained support. Defer world mutations until after callbacks finish.
- Copy any needed scalar values before stepping, mutating or destroying the world. The arrays and rows are reused. Native buffers grow to peak demand without truncating contacts, subject to available WASM memory. Disable reporting to clear the stream and stop collection.

## Defaults & Units

- `wantsEvents`: `false` by default on `BodyOptions`.
- `isSensor`: `false` by default on `BodyOptions`/`FixtureOptions`.
- `sensorContacts`: `false` by default (set `true` if a sensor also needs contact-point manifold generation rather than overlap-only detection).
- `EVENT_TYPES`: `COLLISION_START` (`0`), `COLLISION_END` (`1`), `SLEEP` (`2`), `WAKE` (`3`).

## View Lifetimes & Lifecycle

- The C++ `eventData` buffer is cleared at the beginning of every `world.step()` and dispatched synchronously before `world.step()` returns.
- `world.onCollisionStart(idA, idB, fixtureIdA, fixtureIdB, impulse)` and `world.onCollisionEnd(idA, idB, fixtureIdA, fixtureIdB)` fire once per pair transition, passing external IDs (look up live wrappers via `world.getBodyById(id)`).
- `world.onSleep(bodyId)` and `world.onWake(bodyId)` fire when an island transitions into or out of sleep.
- Avoid calling `world.destroy()` inside an event callback; defer structural world teardown until after `world.step()` returns.

## Common Mistakes

- **Forgetting `wantsEvents: true`:** Without `wantsEvents: true` on at least one body in a colliding pair (or on a body for sleep/wake), no event entry is emitted into `eventData`.
- **Expecting `onCollisionStart` every step while resting:** `onCollisionStart` fires on contact *entry*; check `(body.flags & HAS_PHYSICAL_COLLISION) !== 0` if you need per-step touching status.

## Performance Implications

The world-wide contact stream is independent of lifecycle events. Enabling reporting collects every solved contact, even for bodies without `wantsEvents`. Enable `wantsEvents: true` selectively on player characters, triggers, projectiles, and gameplay sensors.
