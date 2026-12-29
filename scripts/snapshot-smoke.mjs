import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

const wasmBinary = readFileSync(
  new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
);
await gearbox.init({ mode: "st", wasmBinary });
const w = gearbox.createWorld();
const shapeHandle = w.createHeightfieldShape(2, 2, 8, 8, [0, 0, 0, 0]);
w.createBody({
  id: 11,
  type: gearbox.bodyTypes.FIXED_OBJECT,
  shape: gearbox.shapes.HEIGHTFIELD,
  shapeHandle,
});
const a = w.createBody({
  id: 12,
  y: 0.49,
  fixtures: [{ id: 55, shape: gearbox.shapes.SPHERE, radius: 0.5, density: 1 }],
});
const b = w.createBody({ id: 13, y: 2, shape: gearbox.shapes.BOX, density: 1 });
w.createSpringJoint(a, b, { id: 40, frequencyHz: 4, length: 1 });
w.createForceField({ force: { x: 1, y: 0, z: 0 } });
w.step();
const buffer = w.createSnapshotBuffer();
const bytes = w.writeSnapshot(buffer);
assert.deepEqual(bytes, w.takeSnapshot());
const clone = gearbox.createWorldFromSnapshot(buffer);
assert.equal(clone.getJointById(40).frequencyHz, 4);
assert.equal(clone.fixturesById[55].body, clone.getBodyById(12));
assert.deepEqual(
  clone.getShapeDescriptor(shapeHandle),
  w.getShapeDescriptor(shapeHandle),
);
for (let i = 0; i < 60; ++i) {
  w.step();
  clone.step();
  assert.equal(w.getBodyById(12).y, clone.getBodyById(12).y);
  assert.equal(w.getBodyById(13).x, clone.getBodyById(13).x);
}
const damaged = bytes.slice();
damaged[damaged.length - 1] ^= 1;
assert.throws(() => w.restoreSnapshot(damaged));
assert.equal(w.getBodyById(12), a);
w.restoreSnapshot(bytes);
assert.throws(() => a.y);
assert.equal(w.stepCount, 1);
assert.equal(w.getBodyById(12).fixtures[0].id, 55);
assert.equal(w.writeSnapshot(buffer).buffer, bytes.buffer);
w.destroy();
clone.destroy();
