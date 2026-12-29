// From a built checkout, run node examples/float-loads.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import engine from "../dist/js/gearbox.js";

await engine.init({
  mode: "st",
  wasmBinary: readFileSync(
    new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
  ),
});

const w = engine.createWorld();
const pontoon = {
  shape: engine.shapes.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 500,
};
const measure = () => {
  w.step();
  // Copy values before restoring or changing the world.
  const samples = w
    .getLoads()
    .filter((row) => row.kind === "buoyancy")
    .map((row) => ({
      body: row.bodyId,
      float: row.fixtureId,
      cubicMeters: row.displacedVolume,
      centerX: row.point.x,
      supportN: row.linearImpulse.y / row.duration,
    }));
  return samples.sort((a, b) => a.float - b.float);
};

try {
  w.setWater({ surfacePoint: { x: 0, y: 0, z: 0 }, density: 1000, drag: true });
  w.setGravity(0, -10, 0);
  w.setVelocitySubSteps(1);
  w.setLoadReportingEnabled(true);
  const craft = w.createBody({
    id: 1,
    vx: 1,
    canSleep: false,
    fixtures: [
      { ...pontoon, id: 11, localX: -1 },
      { ...pontoon, id: 12, localX: 1 },
    ],
  });
  craft.setBuoyancy();
  const start = w.takeSnapshot();
  const attached = measure();
  assert.equal(attached.length, 2);
  assert.ok(
    craft.fixtures[0]
      .getLoads()
      .some((row) => row.kind === "waterDrag" && row.linearImpulse.x < 0),
  );
  console.table(attached);

  // Split at the original step boundary. Initial spin is zero so each float
  // inherits the same velocity. Reuse the fixture IDs on the new owners.
  for (let attempt = 0; attempt < 2; ++attempt) {
    w.restoreSnapshot(start);
    w.removeBody(w.getBodyById(1));
    for (const [id, x, fixtureId] of [
      [2, -1, 11],
      [3, 1, 12],
    ]) {
      const part = w.createBody({
        id,
        x,
        vx: 1,
        fixtures: [{ ...pontoon, id: fixtureId }],
      });
      part.setBuoyancy();
    }
    const split = measure();
    assert.deepEqual(
      split,
      attached.map((row, i) => ({ ...row, body: i + 2 })),
    );
    if (!attempt) console.table(split);
  }
} finally {
  w.destroy();
}
