// Run from a built checkout with node examples/joint-reactions.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import engine from "../dist/js/gearbox.js";

const wasmBinary = readFileSync(
  new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
);
await engine.init({ mode: "st", wasmBinary });
const world = engine.createWorld();
try {
  world.setGravity(0, 0, 0);
  const cube = { shape: engine.shapes.BOX, width: 1, height: 1, depth: 1 };
  const support = world.createBody({ ...cube, type: engine.bodyTypes.FIXED_OBJECT });
  const payload = world.createBody({ ...cube, x: 2, mass: 2, canSleep: false });
  const link = world.createDistanceJoint(support, payload, { id: 1, length: 2 });
  for (const hz of [60, 120]) {
    world.setTimeStep(1 / hz);
    for (const count of [1, 2, 4, 8]) {
      world.setVelocitySubSteps(count);
      payload.applyForce(120, 0, 0);
      world.step();
      const fx = link.getReactionForce().x;
      assert.ok(Math.abs(fx + 120) < 1e-3);
      console.log(hz, "Hz,", count, "substeps, reaction on payload", fx, "N");
    }
  }
  // Changing the next step's duration must not rescale the previous reading.
  world.setTimeStep(1 / 60);
  world.restoreSnapshot(world.takeSnapshot());
  assert.ok(Math.abs(world.getJointById(1).getReactionForce().x + 120) < 1e-3);
} finally {
  world.destroy();
}
