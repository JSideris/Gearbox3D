// Run after npm run build with node examples/breakable-joints.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import engine from "../dist/js/gearbox.js";

await engine.init({
  mode: "st",
  wasmBinary: readFileSync(
    new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
  ),
});
const world = engine.createWorld();
try {
  world.setGravity(0, -10, 0);
  world.setVelocitySubSteps(4);
  const box = { shape: engine.shapes.BOX, maskBits: 0, canSleep: false };
  const support = world.createBody({
    ...box,
    id: 1,
    type: engine.bodyTypes.FIXED_OBJECT,
  });
  const payload = world.createBody({ ...box, id: 2, mass: 2, x: 2 });
  const mount = world.createFixedJoint(support, payload, {
    id: 57,
    worldAnchor: { x: 0, y: 0, z: 0 },
  });

  // A 2 kg payload at 2 m produces a 40 N·m bending couple.
  const events = [];
  world.onJointBreak = (event) => events.push(event);
  mount.setBreakLimits({ maxTorque: 35 });
  world.step();
  assert.equal(events[0].mode, "torque");
  assert.ok(Math.abs(events[0].measuredLoad - 40) < 1e-4);
  assert.equal(world.getJointById(57), mount);
  world.step();
  assert.equal(events.length, 1); // Report only once while overloaded.

  // Rearm for a shock. The solver finishes this step before detaching.
  world.setLoadReportingEnabled(true);
  mount.setBreakLimits({ maxImpulse: 0.05, autoRemove: true });
  const armed = world.takeSnapshot();
  world.step();
  const [shock] = world.getJointBreaks();
  assert.equal(shock.mode, "impulse");
  assert.equal(world.getJointById(57), undefined);
  assert.ok(mount.getLoads().some((row) => row.jointId === 57));
  assert.ok(Math.abs(payload.vy) < 1e-5);
  world.step();
  assert.ok(payload.vy < 0);

  // Rewind into a second world. Bind listeners there independently.
  const replay = engine.createWorld();
  try {
    replay.restoreSnapshot(armed);
    assert.equal(replay.onJointBreak, undefined);
    const replayEvents = [];
    replay.onJointBreak = (event) => replayEvents.push(event);
    replay.step();
    assert.deepEqual(replayEvents, [shock]);
    assert.equal(events.length, 2);
    console.table(events);
  } finally {
    replay.destroy();
  }
} finally {
  world.destroy();
}
