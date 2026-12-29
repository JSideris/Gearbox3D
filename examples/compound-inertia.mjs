// After building the library, run node examples/compound-inertia.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

await gearbox.init({
  mode: "st",
  wasmBinary: readFileSync(new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url)),
});
const world = gearbox.createWorld();
world.setGravity(0, 0, 0);
const cube = { shape: gearbox.shapes.BOX, width: 1, height: 1, depth: 1 };
const craft = world.createBody({
  fixtures: [
    { ...cube, density: 1, localX: -1, localY: -0.5 },
    { ...cube, density: 2, localX: 0.5, localY: 0.25 },
  ],
});
console.log("Local inertia (kg m²)", craft.localInertiaTensor);
assert.ok(Math.abs(craft.localInertiaTensor.xy + 0.75) < 1e-6);
craft.applyAngularImpulse(1, 0, 0);
world.step();
assert.ok(Math.abs(craft.wx - 32 / 19) < 1e-6);
assert.ok(Math.abs(craft.wy - 12 / 19) < 1e-6);
assert.ok(Math.abs(craft.rotationalKineticEnergy - 16 / 19) < 1e-6);
console.log("Angular velocity (rad/s)", craft.wx, craft.wy, craft.wz);
world.destroy();
