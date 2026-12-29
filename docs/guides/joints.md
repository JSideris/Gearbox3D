---
id: joints
title: Joints & Constraints
section: Contacts, Constraints & Forces
order: 13
summary: Seven 3D joint types (Fixed, Hinge, BallSocket, Distance, Spring, Slider, Gear) with limits, motors, position servos, unwrapped angle tracking, reaction readouts, and interleaved PGS solving.
tags: [joints, fixed, weld, hinge, ball-socket, distance, spring, slider, gear, limits, motors, servos]
examples:
  - id: joints-showcase
    label: Joints & Mechanisms
  - id: loaded-spring
    label: Loaded Spring
  - id: multi-turn-gears
    label: Multi-Turn Unwrapped Gears
  - id: marble-machine
    label: Recirculating Marble Machine (Flagship)
benchmarks:
  - id: spring-lattice
    label: Spring Lattice (210 Springs)
  - id: damped-oscillator
    label: Damped Spring Oscillator
api:
  - World.createFixedJoint
  - World.createHingeJoint
  - World.createBallSocketJoint
  - World.createDistanceJoint
  - World.createSpringJoint
  - World.createSliderJoint
  - World.createGearJoint
  - FixedJoint
  - HingeJoint
  - SpringJoint
  - SliderJoint
  - GearJoint
---

# Joints & Constraints

Gearbox3D implements seven core 3D constraint types solved in **interleaved PGS order** (`joints -> contacts -> soft springs`) so unilateral contacts never starve soft bilateral springs and stiff mechanical chains stay tight.

| Joint | Factory Method | Key Features |
| --- | --- | --- |
| `FixedJoint` | `world.createFixedJoint(a, b, opts)` | Holds both anchors together and locks all three axes of relative rotation |
| `HingeJoint` | `world.createHingeJoint(a, b, opts)` | 1-DOF rotation around local axis, unwrapped multi-turn `getJointAngle()`, angular limits & torque-limited motor |
| `BallSocketJoint` | `world.createBallSocketJoint(a, b, opts)` | 3-DOF spherical point-to-point constraint |
| `DistanceJoint` | `world.createDistanceJoint(a, b, opts)` | Hard fixed-length rod (`length` getter/setter) |
| `SpringJoint` | `world.createSpringJoint(a, b, opts)` | Soft CFM spring (`length`, `frequencyHz`, `dampingRatio`) solved in velocity space |
| `SliderJoint` | `world.createSliderJoint(a, b, opts)` | 1-DOF prismatic translation along local `axisA`, `getJointTranslation()`, limits & motor |
| `GearJoint` | `world.createGearJoint(j1, j2, opts)` | Couples two `HingeJoint` or `SliderJoint` instances with configurable `ratio` (`q1 + ratio * q2 = const`) |

## Fixed mounts

Use a fixed joint for two distinct bodies that must stay rigidly connected until
release. The joint captures the initial relative orientation. A world anchor or a
single local anchor defines the common mount. By default the mount is at B's
center. If you supply two local anchors, choose coincident world points to avoid
initial position correction. Keep overlapping connected shapes collision-filtered.

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -10, 0);
const support = world.createBody({ type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, maskBits: 0 });
const payload = world.createBody({ x: 2, mass: 2, shape: SHAPES.BOX, maskBits: 0 });
const mount = world.createFixedJoint(support, payload, {
  id: 42, worldAnchor: { x: 0, y: 0, z: 0 },
});
world.step();
const bending = mount.getReactionTorque().z;
if (Math.abs(bending - 40) > 0.001) throw new Error("Expected 40 N·m");
if (Math.abs(bending) > 35) world.removeJoint(42);
world.destroy();
```

The support applies 20 N upward at an arm of −2 m from the payload center. Its
+40 N·m couple cancels the moment from that force. Moving the mount to the
payload center eliminates the bending couple. Removing the joint adds no
separation impulse. Run `node examples/fixed-mount.mjs` after building to
replay this break decision from a checkpoint.

## Position servos and actuator work

Use `setServo` to drive an existing hinge or slider to a position. Targets use
the same coordinates as `getJointAngle()` (unwrapped radians) and
`getJointTranslation()` (meters). The following commands persist across steps.

```ts
hinge.setServo({ targetAngle: Math.PI / 4, maxSpeed: 1, maxTorque: 4 });
slider.setServo({ targetTranslation: 0.4, maxSpeed: 1, maxForce: 4 });
world.step();
const joules = slider.getMotorWork();
const jammed = slider.isMotorStalled();
```

The servo limits the requested speed (rad/s or m/s) and slows down near
the target using the available torque (N·m) or force (N). External loads can
push the mechanism faster or prevent it from reaching the target. Joint
limits still apply. A zero speed commands a brake. Set `enabled: false` or
zero effort to cut power and let the mechanism coast. Call `setMotor` to
return to velocity control.

Both modes report signed mechanical work over the last world step. Each
solver segment contributes its net motor impulse times the mean of its
starting and ending relative speeds along the drive axis. Positive work
delivers energy and negative work absorbs it. Divide by the step duration
for average mechanical power. Electrical consumption and regeneration
efficiency are game decisions. A stalled drive can exert full effort while
doing zero work. `isMotorStalled()` indicates that the final solve reached
the effort cap with a nonzero speed request and effectively zero motion.

Snapshots preserve the command and last readings. Reacquire joints by ID
after restore. Run `node examples/servo.mjs` after building to exercise a
flap and a landing leg with a movable stop.

## Motorized Hinge + Unwrapped Gear Train + Soft Spring

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, 0, 0);

const baseA = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, x: 0, shape: SHAPES.BOX, width: 0.4, height: 0.4, depth: 0.4, maskBits: 0 });
const rotorA = world.createBody({ id: 2, type: BODY_TYPES.DYNAMIC_OBJECT, x: 0, shape: SHAPES.BOX, width: 1.5, height: 0.25, depth: 0.25, canSleep: false, maskBits: 0 });
const baseB = world.createBody({ id: 3, type: BODY_TYPES.FIXED_OBJECT, x: 3, shape: SHAPES.BOX, width: 0.4, height: 0.4, depth: 0.4, maskBits: 0 });
const rotorB = world.createBody({ id: 4, type: BODY_TYPES.DYNAMIC_OBJECT, x: 3, shape: SHAPES.BOX, width: 1.5, height: 0.25, depth: 0.25, canSleep: false, maskBits: 0 });

const h1 = world.createHingeJoint(baseA, rotorA, {
  id: 10,
  anchorA: { x: 0, y: 0, z: 0 },
  anchorB: { x: 0, y: 0, z: 0 },
  axisA: { x: 0, y: 1, z: 0 },
  axisB: { x: 0, y: 1, z: 0 },
  enableMotor: true,
  motorSpeed: 4.0,
  maxMotorTorque: 120,
});
const h2 = world.createHingeJoint(baseB, rotorB, {
  id: 11,
  anchorA: { x: 0, y: 0, z: 0 },
  anchorB: { x: 0, y: 0, z: 0 },
  axisA: { x: 0, y: 1, z: 0 },
  axisB: { x: 0, y: 1, z: 0 },
});
const gear = world.createGearJoint(h1, h2, { id: 12, ratio: 2.0 });

for (let i = 0; i < 60; i++) world.step();
const couplingErr = Math.abs(h1.getJointAngle() + gear.ratio * h2.getJointAngle());
if (!(Math.abs(h1.getJointAngle()) > 2.5 && couplingErr < 0.1)) {
  throw new Error(`Gear coupling failed: q1=${h1.getJointAngle()}, err=${couplingErr}`);
}
world.destroy();
```

## Defaults & Units

- Anchors (`anchorA`, `anchorB`) and axes (`axisA`, `axisB`) are in **each body's local coordinates** (meters / unit vectors).
- `SpringJoint`: default `frequencyHz = 5.0` Hz, `dampingRatio = 0.7` (dimensionless; `1.0` = critically damped).
- `HingeJoint`: `lowerAngle`, `upperAngle` in **radians**; `motorSpeed` in **rad/s**; `maxMotorTorque` in **N·m**.
- `SliderJoint`: `lowerTranslation`, `upperTranslation` in **meters**; `motorSpeed` in **m/s**; `maxMotorForce` in **N**.
- `getReactionForce()` returns world **Newtons**; `getReactionTorque()` returns world **N·m**.

## View Lifetimes & Lifecycle

Removing either connected body via `world.removeBody()` automatically detaches and cleans up its joints. Remove a single joint manually via `world.removeJoint(id)`. Remove a `GearJoint` before removing either of the two `HingeJoint`/`SliderJoint` instances it references.

## Common Mistakes

- **Passing world coordinates instead of local coordinates to `anchorA`/`anchorB`:** Anchors are relative to each body's local origin; convert world points with `body.worldToLocal(pt)`.
- **Initial translation outside `SliderJoint` limits:** Ensure `anchorA`/`anchorB` place the initial relative translation inside `[lowerTranslation, upperTranslation]` so the slider doesn't snap violently on step 1.
- **Unfiltered collisions between jointed neighbors:** When two adjacent jointed bodies overlap at the pivot, mask out self-collision via `categoryBits`/`maskBits` so contacts do not fight the joint.

## Performance Implications

Soft `SpringJoint`s are graph-colored and solved in 4-wide Highway SIMD batches. Keeping `frequencyHz` below `~1 / (4 * dt)` (~`15 Hz` at `60 Hz`) preserves smooth CFM stability without requiring substeps.

## Reading joint loads

Call `joint.getReactionForce()` and `joint.getReactionTorque()` after `world.step()`.
The returned world-space vectors are signed means over the completed world step,
in N and N·m. A rod holding body B against a +120 N pull along x reads −120 N
on x. Changing the next step's duration leaves that reading unchanged.

Each velocity substep and CCD split contributes its net solved impulse once,
including its warm start. The engine sums in world axes before dividing by the
configured duration of the full step. Pure position corrections contribute
nothing. An unsolved joint, including one asleep for the entire step, reads
zero. A mean can hide short shocks or opposite loads within a step.

For two-body joints, the force acts on body B at its anchor. Torque reports
the intrinsic couple there. To obtain the moment about a different point,
add the cross product of the lever arm and force. For a moving anchor, use
the instantaneous arm for each impulse before averaging.

- Distance and spring joints transmit axial force. A ball socket transmits force in any direction. These three report zero intrinsic torque.
- A hinge transmits force and resists tilt. A slider resists transverse translation and rotation. Motors and active limits contribute to the reported total on the free axis.
- A gear couples two ports. Its reading covers only the gear contribution to `gear.joint1.bodyB` at the first anchor. A hinge port transmits torque and a slider port transmits force. The second port uses the ratio and its own axis and may even have different units. The generic reaction getters do not expose it. Read the connected joints separately for their own constraint reactions.

Hinges expose `getMotorTorque()` and `getLimitTorque()`. Sliders expose
`getMotorForce()` and `getLimitForce()`. These signed world-space vectors use
the same averaging interval and are already included in the total reaction.
A motor pushing against its stop can have a nonzero effort even when the
opposing limit makes the net effort zero.
When load reporting is enabled, each interval in `joint.getLoads()` includes
`motorLinearImpulse`, `motorAngularImpulse`, `limitLinearImpulse` and
`limitAngularImpulse`. These contributions are already in the impulse totals.

Run `node examples/joint-reactions.mjs` from a built checkout to compare a
steady pull across step rates and substep counts, then restore the reading.

## Break limits

Use `setBreakLimits` on any joint for a one-shot overload event. The joint
stays connected by default. To detach it after the solve, opt into
`autoRemove`. No load reporting buffer is required.

```ts
mount.setBreakLimits({ maxTorque: 35, maxImpulse: 2, autoRemove: true });
world.onJointBreak = (event) => {
  console.log(event.jointId, event.mode, event.measuredLoad, event.limit);
};
world.step();
```

| Limit | Event mode | Measurement |
| --- | --- | --- |
| `maxForce` | `force` | Magnitude of mean force over the step in N |
| `maxTorque` | `torque` | Magnitude of mean anchor couple over the step in N·m |
| `maxImpulse` | `impulse` | Linear impulse magnitude in one solved interval in N·s |
| `maxAngularImpulse` | `angularImpulse` | Angular impulse magnitude in one solved interval in N·m·s |

The same receiver and anchor conventions as the reaction getters apply,
including the first port of a gear. Opposing impulses can cancel in the
step mean. Shock limits use individual velocity substeps or shorter CCD
intervals, so calibrate them with the intended stepping configuration.

Only values strictly above a limit trigger. The first shock wins, then the
step mean is considered if no shock fired. Linear wins ties within either
pair. Limits must be finite, nonnegative floats. Each call replaces all
limits and rearms the joint. Omitted limits are disabled. Pass `null` to
disable all checks.

Poll `world.getJointBreaks()` for the last step or listen on
`world.onJointBreak`. Each event includes the completed step number, internal
joint ID, external ID in `jointId` (falls back to the internal ID), mode,
measurement, threshold and `autoRemove`. The sample starts at `timeOffset`
seconds into the step and spans `duration` seconds. Events are ordered by
internal joint ID. All requested removals and dependent gear cleanup finish
before callbacks. A dependent gear only emits its own event if it exceeded
one of its own limits. The solver adds no separation impulse.

Snapshots preserve thresholds and whether each joint has already fired.
Restoring clears pending results and retains the receiving world's listener.
Bind a listener on each new world and reacquire joints after restore.
Run `node examples/breakable-joints.mjs` after building for an overload,
automatic detachment and replay.
