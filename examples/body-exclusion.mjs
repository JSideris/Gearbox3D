// After building Gearbox3D, run node examples/body-exclusion.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

await gearbox.init({
  mode: "st",
  wasmBinary: readFileSync(new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url)),
});

const world = gearbox.createWorld();
try {
  world.setGravity(0, 0, 0);
  world.setTimeStep(1 / 60);
  const sphere = { shape: gearbox.shapes.SPHERE, radius: 0.5, density: 1 };
  const craft = world.createBody({ ...sphere, id: 1, vx: 3 });
  const neighbor = world.createBody({ ...sphere, id: 2, x: -2, vx: 240, ccd: true });
  world.setBodiesEnabled([craft], false);
  craft.applyImpulse(50, 0, 0);
  assert.equal(world.queryRadius(0, 0, 0, 0.25).length, 0);
  const checkpoint = world.takeSnapshot();
  world.step();
  assert.equal(craft.x, 0);
  assert.equal(neighbor.vx, 240);
  assert.ok(Math.abs(neighbor.x - 2) < 1e-5);

  world.restoreSnapshot(checkpoint);
  const restored = world.getBodyById(1);
  assert.equal(restored.isEnabled(), false);
  world.step();
  assert.equal(world.getBodyById(2).vx, 240);
  restored.setEnabled(true);
  world.step();
  assert.ok(Math.abs(restored.x - 0.05) < 1e-5);
  console.log("Excluded craft resumed at its saved velocity after replay.");
} finally {
  world.destroy();
}
