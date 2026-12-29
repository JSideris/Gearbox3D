// Run after npm run build. Add --strict to require the milestone corrections.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

const scalar = process.argv.includes("--scalar");
const engine = scalar
  ? (
      await (
        await import("../dist/site-node/headless.mjs")
      ).loadIsolatedNodeEngine({ variant: "scalar-st" })
    ).engine
  : gearbox;
if (!scalar)
  await engine.init({
    mode: "st",
    wasmBinary: readFileSync(
      new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
    ),
  });

const cube = {
  shape: engine.shapes.BOX,
  width: 1,
  height: 1,
  depth: 1,
  density: 1,
  restitution: 0,
};
function measure(run) {
  const world = engine.createWorld();
  try {
    world.setTimeStep(1 / 60);
    world.setGravity(0, 0, 0);
    return run(world);
  } finally {
    world.destroy();
  }
}

const reactions = [60, 120].flatMap((hz) =>
  [1, 2, 4, 8].map((substeps) =>
    measure((w) => {
      w.setTimeStep(1 / hz);
      w.setVelocitySubSteps(substeps);
      const base = w.createBody({
        ...cube,
        type: engine.bodyTypes.FIXED_OBJECT,
      });
      const load = w.createBody({ ...cube, x: 2, canSleep: false });
      const joint = w.createDistanceJoint(base, load, { length: 2 });
      for (let i = 0; i < 10; ++i) {
        load.applyForce(120, 0, 0);
        w.step();
      }
      assert.ok(Math.abs(load.x - 2) < 1e-5 && Math.abs(load.vx) < 1e-5);
      const reactionN = joint.getReactionForce().x;
      assert.ok(Number.isFinite(reactionN));
      if (substeps === 1) assert.ok(Math.abs(reactionN + 120) < 1e-3);
      return { hz, substeps, reactionN };
    }),
  ),
);

const inertia = measure((w) => {
  const body = w.createBody({
    mass: 3,
    fixtures: [
      { ...cube, localX: -1, localY: -0.5 },
      { ...cube, localX: 0.5, localY: 0.25, density: 2 },
    ],
  });
  body.recomputeMassProperties();
  body.applyAngularImpulse(1, 0, 0);
  w.step();
  // First column of inverse inertia. The xy block has Ixy = -0.75 kg m².
  const det = 0.875 * 2 - 0.75 ** 2;
  const expected = [2 / det, 0.75 / det, 0];
  const observed = [body.wx, body.wy, body.wz];
  assert.ok(observed.every(Number.isFinite));
  return {
    expected,
    observed,
    maxError: Math.max(...observed.map((x, i) => Math.abs(x - expected[i]))),
  };
});

const exclusion = measure((w) => {
  const held = w.createBody({ ...cube, vx: 1 });
  const neighbor = w.createBody({ ...cube, x: -1.01, vx: 3 });
  const supported = typeof held.setEnabled === "function";
  if (supported) held.setEnabled(false);
  else held.sleep();
  for (let i = 0; i < 60; i++) w.step();
  const result = { supported, heldX: held.x, neighborVx: neighbor.vx };
  if (supported) {
    held.setEnabled(true);
    assert.equal(held.vx, 1);
    w.step();
    assert.ok(Math.abs(held.x - 1 / 60) < 1e-5);
  }
  return result;
});

function tail(speed, angle, density = 1) {
  return measure((w) => {
    w.setAir({ density, velocity: { x: 0, y: 0, z: 0 } });
    const body = w.createBody({ ...cube, density: 100, vx: speed });
    const c = Math.cos(angle),
      s = Math.sin(angle);
    body.setLiftingSurfaces([
      {
        localCenter: { x: -1, y: 0, z: 0 },
        area: 1,
        localChordAxis: { x: c, y: s, z: 0 },
        localNormalAxis: { x: -s, y: c, z: 0 },
        polar: [-0.2, 0, 0.2].map((alpha) => ({
          alpha,
          cl: 5 * alpha,
          cd: 0.02,
        })),
      },
    ]);
    w.step();
    return body.wz;
  });
}
const pitch = [
  tail(20, 0.1),
  tail(20, -0.1),
  tail(40, 0.1),
  tail(20, 0),
  tail(20, 0.1, 0),
];
for (const [i, expected] of [-0.1, 0.1, -0.4, 0, 0].entries())
  assert.ok(Math.abs(pitch[i] - expected) < 1e-5);

function averageUs(count, fn) {
  for (let i = 0; i < 5; i++) fn();
  const t = performance.now();
  for (let i = 0; i < count; i++) fn();
  return ((performance.now() - t) * 1000) / count;
}

const vehicles = [5, 100].map((parts) =>
  measure((w) => {
    const body = w.createBody({
      id: 1,
      canSleep: false,
      vx: 10,
      wy: 0.1,
      fixtures: Array.from({ length: parts }, (_, i) => ({
        ...cube,
        id: i + 1,
        localY: i - (parts - 1) / 2,
      })),
    });
    const stepUs = averageUs(1000, () => w.step());
    const buffer = w.createSnapshotBuffer();
    const saveUs = averageUs(50, () => w.writeSnapshot(buffer));
    const savedX = body.x;
    w.step();
    const nextX = body.x;
    const restoreUs = averageUs(20, () => w.restoreSnapshot(buffer));
    const restored = w.getBodyById(1);
    assert.equal(restored.x, savedX);
    assert.equal(restored.fixtures.length, parts);
    w.step();
    assert.equal(restored.x, nextX);
    return { parts, stepUs, saveUs, restoreUs, bytes: buffer.length };
  }),
);

console.log(
  JSON.stringify(
    { scalar, reactions, inertia, exclusion, pitch, vehicles },
    null,
    2,
  ),
);
if (process.argv.includes("--strict")) {
  assert.ok(
    reactions.every((r) => Math.abs(r.reactionN + 120) < 1e-3),
    "Substep reaction force",
  );
  assert.ok(inertia.maxError < 1e-5, "Full inertia response");
  assert.ok(
    exclusion.supported && exclusion.heldX === 0 && exclusion.neighborVx === 3,
    "Body exclusion",
  );
}

// Exercise one attributed input per part. Timings include JS calls and readback.
// Repeated rows must reuse their wrappers after the first frame.
for (const parts of [5, 100]) {
  const test = (enabled) =>
    measure((world) => {
      const body = world.createBody({
        canSleep: false,
        fixtures: Array.from({ length: parts }, (_, i) => ({
          ...cube,
          id: i + 1,
          localY: i - (parts - 1) / 2,
        })),
      });
      const sources = body.fixtures.map((f) => ({
        fixtureId: f.id,
        sourceId: f.id,
      }));
      world.setLoadReportingEnabled(enabled);
      function tick() {
        for (const source of sources) body.applyForce(0, 1, 0, source);
        world.step();
        return world.getLoads();
      }
      const rows = [...tick()];
      const stepUs = averageUs(200, tick);
      assert.equal(rows.length, enabled ? parts : 0);
      const last = world.getLoads();
      assert.equal(last.length, rows.length);
      rows.forEach((row, i) => assert.equal(last[i], row));
      return {
        stepUs,
        bytes: world.takeSnapshot().length,
        state: [
          body.x,
          body.y,
          body.z,
          body.vx,
          body.vy,
          body.vz,
          body.wx,
          body.wy,
          body.wz,
        ],
      };
    });
  const off = test(false),
    on = test(true);
  assert.deepEqual(on.state, off.state);
  console.error("Load reporting benchmark", {
    parts,
    offUs: off.stepUs,
    onUs: on.stepUs,
    offBytes: off.bytes,
    onBytes: on.bytes,
  });
}
