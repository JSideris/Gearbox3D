// Run after npm run build with node examples/load-reporting.mjs.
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
  world.setVelocitySubSteps(4);
  world.setTimeStep(1 / 60);
  world.setLoadReportingEnabled(true);
  const craft = world.createBody({
    id: 42,
    fixtures: [
      {
        id: 11,
        shape: engine.shapes.BOX,
        width: 2,
        height: 2,
        depth: 2,
        density: 1,
      },
    ],
  });
  // Two opposite forces cancel in the force accumulator. Both still load
  // the vehicle, with moments in the same direction.
  for (const side of [-1, 1])
    craft.applyForceAtPoint(
      { x: 0, y: side * 60, z: 0 },
      { x: side, y: 0, z: 0 },
      { fixtureId: 11, sourceId: side < 0 ? 101 : 102 },
    );
  craft.applyTorque(0, 0, 30, { sourceId: 103 });
  craft.applyImpulse(0, 0, 4, 0, 0, 0, { sourceId: 104 });
  const before = world.takeSnapshot();
  const clone = engine.createWorldFromSnapshot(before);
  try {
    for (const w of [world, clone]) {
      w.step();
      const body = w.getBodyById(42);
      const rows = body.getLoads();
      assert.equal(rows.length, 13);
      assert.equal(body.fixtures[0].getLoads().length, 8);
      assert.equal(rows.filter((l) => l.sourceId === 104).length, 1);
      // Shift each moment from the application point to the world origin.
      let torqueImpulse = 0;
      for (const row of rows) {
        assert.equal(row.bodyId, 42);
        torqueImpulse +=
          row.angularImpulse.z +
          row.point.x * row.linearImpulse.y -
          row.point.y * row.linearImpulse.x;
      }
      assert.ok(Math.abs(torqueImpulse - 2.5) < 1e-5);
      assert.ok(Math.abs(body.vz * body.mass - 4) < 1e-5);
      console.log("Moment integrated about Z", torqueImpulse, "N·m·s");
    }
    assert.equal(craft.wz, clone.getBodyById(42).wz);
  } finally {
    clone.destroy();
  }
} finally {
  world.destroy();
}
