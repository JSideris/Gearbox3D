// Run node examples/control-surfaces.mjs after npm run build.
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
  world.setGravity(0, 0, 0);
  world.setAir({ density: 1 });
  world.setLoadReportingEnabled(true);
  const plane = world.createBody({
    id: 101,
    shape: gearbox.shapes.SPHERE,
    radius: 1,
    mass: 100,
    vx: 20,
  });
  const polar = [
    { alpha: -0.4, cl: -0.5, cd: 0.2 },
    { alpha: -0.2, cl: -1, cd: 0.04 },
    { alpha: 0, cl: 0, cd: 0.02 },
    { alpha: 0.2, cl: 1, cd: 0.04 },
    { alpha: 0.4, cl: 0.5, cd: 0.2 },
  ];
  // Body axes are forward +X, up +Y and right +Z.
  const elevator = (id, z) => ({
    id,
    area: 1,
    polar,
    localCenter: { x: -2, y: 0, z },
    localChordAxis: { x: 1, y: 0, z: 0 },
    localNormalAxis: { x: 0, y: 1, z: 0 },
    hingeOrigin: { x: -1, y: 0, z },
    hingeAxis: { x: 0, y: 0, z: 1 },
  });
  plane.setLiftingSurfaces([elevator(11, -2), elevator(12, 2)]);
  plane.setSurfaceDeflections([
    { id: 11, angle: 0.1 },
    { id: 12, angle: 0.1 },
  ]);
  assert.throws(() =>
    plane.setSurfaceDeflections([
      { id: 11, angle: 0 },
      { id: 404, angle: 0 },
    ]),
  );
  assert.equal(plane.getSurfaceDeflection(11), Math.fround(0.1));
  const start = world.takeSnapshot();
  world.step();
  assert.ok(plane.wz < 0 && Math.abs(plane.wx) < 1e-6);
  const pitch = plane.wz;
  for (const row of plane.getSurfaceLoads()) {
    assert.equal(row.bodyId, 101);
    assert.ok(Math.abs(row.liftForce.y - 100) < 1e-4);
    assert.ok(row.hingeMoment < 0);
    console.log(
      "Panel",
      row.surfaceId,
      "lift (N)",
      row.liftForce.y,
      "hinge moment (N m)",
      row.hingeMoment,
    );
  }
  assert.equal(plane.getLoads().filter((l) => l.kind === "lift").length, 2);

  // Replay, then compare differential deflection from the same initial state.
  world.restoreSnapshot(start);
  world.step();
  assert.equal(world.getBodyById(101).wz, pitch);
  function roll(angle) {
    world.restoreSnapshot(start);
    const craft = world.getBodyById(101);
    craft.setSurfaceDeflection(11, angle);
    craft.setSurfaceDeflection(12, -angle);
    world.step();
    return craft.wx;
  }
  assert.ok(roll(0.1) > 0 && roll(-0.1) < 0);

  world.restoreSnapshot(start);
  const craft = world.getBodyById(101);
  craft.setLiftingSurfaces([
    {
      ...elevator(13, 0),
      localNormalAxis: { x: 0, y: 0, z: 1 },
      hingeAxis: { x: 0, y: -1, z: 0 },
      deflection: 0.1,
    },
  ]);
  world.step();
  assert.ok(craft.wy > 0);
  craft.setLiftingSurfaces([]);
  world.step();
  assert.equal(world.getSurfaceLoads().length, 0);
} finally {
  world.destroy();
}
