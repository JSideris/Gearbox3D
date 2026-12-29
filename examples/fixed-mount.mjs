// Run after npm run build with node examples/fixed-mount.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import engine, { FixedJoint } from "../dist/js/gearbox.js";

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
    id: 3,
    worldAnchor: { x: 0, y: 0, z: 0 },
  });
  world.step();
  assert.ok(Math.abs(mount.getReactionForce().y - 20) < 1e-4);
  assert.ok(Math.abs(mount.getReactionTorque().z - 40) < 1e-4);
  console.log("Support force (N)", mount.getReactionForce());
  console.log("Bending couple at the mount (N·m)", mount.getReactionTorque());

  // Apply a game-defined strength rule only at a committed step boundary.
  const checkpoint = world.takeSnapshot();
  for (let attempt = 0; attempt < 2; ++attempt) {
    if (attempt) world.restoreSnapshot(checkpoint);
    const joint = world.getJointById(3);
    assert.ok(joint instanceof FixedJoint);
    if (Math.abs(joint.getReactionTorque().z) > 35) world.removeJoint(3);
    assert.equal(world.getJointById(3), undefined);
    world.step();
    assert.ok(Math.abs(world.getBodyById(2).vy + 10 / 60) < 1e-4);
  }
} finally {
  world.destroy();
}
