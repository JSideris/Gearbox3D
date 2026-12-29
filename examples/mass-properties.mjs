// Run node examples/mass-properties.mjs after building the library.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

await gearbox.init({
  mode: "st",
  wasmBinary: readFileSync(
    new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
  ),
});

const world = gearbox.createWorld();
try {
  // Two unit cubes at design X = 0 and 2. The second is an offset tank.
  const dry = 3;
  const center = (fuel) => (2 * fuel) / (dry + fuel);
  const cube = { shape: gearbox.shapes.BOX, width: 1, height: 1, depth: 1 };
  function mount(fuel) {
    const x = center(fuel);
    return world.createBody({
      id: 1,
      x,
      vy: 2 * x,
      wz: 2,
      fixtures: [
        { ...cube, id: 11, localX: -x, density: dry },
        { ...cube, id: 12, localX: 2 - x, density: fuel },
      ],
    });
  }
  const craft = mount(3);
  const tank = craft.fixtures[1];
  const support = world.createBody({
    id: 2,
    type: gearbox.bodyTypes.FIXED_OBJECT,
  });
  const link = world.createDistanceJoint(support, craft, {
    id: 7,
    anchorB: { x: 1, y: 0, z: 0 },
    length: 2,
  });

  function update(body, fuel) {
    const mass = dry + fuel;
    const x = center(fuel);
    const xx = mass / 6;
    const yy = xx + dry * x * x + fuel * (2 - x) ** 2;
    body.setMassProperties({
      mass,
      centerOfMass: { x: x - body.x, y: 0, z: 0 },
      inertiaTensor: { xx, yy, zz: yy, xy: 0, xz: 0, yz: 0 },
    });
  }
  update(craft, 1);
  assert.equal(craft.mass, 4);
  assert.equal(craft.x, 0.5);
  assert.equal(craft.fixtures[1], tank);
  assert.equal(craft.x + tank.localX, 2);
  assert.equal(craft.vy + craft.wz * tank.localX, 4);
  assert.equal(craft.localToWorld(link.anchorB).x, 2);

  const before = world.takeSnapshot();
  assert.throws(() => update(craft, -4));
  assert.deepEqual(world.takeSnapshot(), before);
  world.restoreSnapshot(before);
  let body = world.getBodyById(1);
  assert.equal(body.localToWorld(world.getJointById(7).anchorB).x, 2);
  world.removeJoint(7);

  body.setMassProperties({
    mass: 4,
    centerOfMass: { x: 0, y: 0, z: 0 },
    principalMoments: { x: 2, y: 4, z: 5 },
    principalFrame: {
      x: 0,
      y: 0,
      z: Math.sin(Math.PI / 8),
      w: Math.cos(Math.PI / 8),
    },
  });
  assert.ok(Math.abs(body.localInertiaTensor.xy + 1) < 1e-5);

  // Compare just the body operations, excluding application bookkeeping.
  function time(operation) {
    const start = performance.now();
    for (let i = 0; i < 1000; i++) operation(i % 2 ? 1 : 3);
    return performance.now() - start;
  }
  const updateMs = time((fuel) => update(body, fuel));
  const remountMs = time((fuel) => {
    world.removeBody(body);
    body = mount(fuel);
  });
  console.log("1,000 rotating tank mass changes (ms)", { updateMs, remountMs });
} finally {
  world.destroy();
}
