import assert from "node:assert/strict";
import {
  createAircraft,
  flyTick,
  releaseMounts,
  TAIL,
  SURFACE,
  MOUNT,
  DT,
} from "../examples/aircraft.mjs";

function state(body) {
  return [
    body.x,
    body.y,
    body.z,
    body.qx,
    body.qy,
    body.qz,
    body.qw,
    body.vx,
    body.vy,
    body.vz,
    body.wx,
    body.wy,
    body.wz,
  ];
}

function flight(engine) {
  const world = createAircraft(engine);
  try {
    const checkpoint = world.takeSnapshot();
    function trial() {
      const first = flyTick(world, 0.15, 10);
      assert.ok(first.lift > 0);
      assert.ok(Math.abs(first.bending) > 10);
      assert.deepEqual(first.removed, [MOUNT]);
      assert.equal(world.getJointById(MOUNT), undefined);
      const tail = world.getBodyById(TAIL);
      assert.ok(Math.abs(tail.getSurfaceDeflection(SURFACE) - 0.15) < 1e-6);
      const after = flyTick(world, 0.15, 10);
      assert.deepEqual(after.removed, []);
      const surfaces = world.getSurfaceLoads();
      assert.ok(surfaces.length > 0);
      assert.ok(
        surfaces.every((s) => s.bodyId === TAIL && s.surfaceId === SURFACE),
      );
      assert.equal(
        world.getLoads().filter((s) => s.kind === "lift").length,
        surfaces.length,
      );
      assert.equal(
        world.getLoads().filter((s) => s.kind === "joint").length,
        0,
      );
      for (let i = 0; i < 10; ++i) world.step();
      return [first, after, state(tail), state(world.getBodyById(1))];
    }
    const result = trial();
    world.restoreSnapshot(checkpoint);
    assert.deepEqual(trial(), result);
    world.restoreSnapshot(checkpoint);
    const neutral = flyTick(world, 0, 10);
    assert.ok(Math.abs(neutral.lift) < 1e-6);
    assert.deepEqual(neutral.removed, []);
    world.restoreSnapshot(checkpoint);
    const saved = flyTick(world, 0.15, Infinity);
    assert.equal(saved.bending, result[0].bending);
    assert.ok(world.getJointById(MOUNT));
    const before = world.takeSnapshot();
    const preview = engine.createWorldFromSnapshot(before);
    try {
      const replay = flyTick(preview, 0.15, 0);
      assert.deepEqual(replay.removed, [MOUNT]);
      assert.ok(world.getJointById(MOUNT));
      world.step();
      assert.ok(world.getSurfaceLoads().length);
      assert.ok(world.getBodyById(TAIL).getSurfaceDeflection(SURFACE) > 0.14);
    } finally {
      preview.destroy();
    }
  } finally {
    world.destroy();
  }
}

function staging(engine) {
  const world = engine.createWorld();
  try {
    world.setGravity(0, 0, 0);
    const box = {
      shape: engine.shapes.BOX,
      width: 1,
      height: 1,
      depth: 1,
      canSleep: false,
      maskBits: 0,
    };
    const bodies = [0, 1, 2].map((i) =>
      world.createBody({
        ...box,
        id: 10 + i,
        x: i,
        mass: i + 1,
        vx: 3,
        vy: i,
        wz: 1,
      }),
    );
    for (const i of [0, 1])
      world.createFixedJoint(bodies[i], bodies[i + 1], {
        id: 100 + i,
        worldAnchor: { x: i + 0.5, y: 0, z: 0 },
      });
    world.setBodiesEnabled(bodies, false);
    const parked = world.takeSnapshot();
    world.step();
    assert.equal(bodies[0].x, 0);
    world.restoreSnapshot(parked);
    const active = bodies.map((_, i) => world.getBodyById(10 + i));
    world.setBodiesEnabled(active, true);
    const rocket = active[1];
    const mount = world.getJointById(100);
    const point = rocket.localToWorld(mount.anchorB);
    rocket.setMassProperties({
      mass: 1.5,
      centerOfMass: { x: 0.25, y: 0, z: 0 },
      inertiaTensor: { xx: 0.25, yy: 0.3, zz: 0.3, xy: 0.01, xz: 0, yz: 0 },
    });
    assert.deepEqual(rocket.localToWorld(mount.anchorB), point);
    assert.equal(rocket.vy, 1.25);
    world.step();
    // Identical poses, mass, inertia, linear and angular velocities imply identical
    // total linear and angular momentum about any fixed origin before/after release.
    const preBreak = active.map(state);
    assert.deepEqual(releaseMounts(world, [101, 100, 101]), [100, 101]);
    assert.deepEqual(releaseMounts(world, [100, 101]), []);
    assert.deepEqual(active.map(state), preBreak);
    assert.equal(world.getBodyCount(), 3);
  } finally {
    world.destroy();
  }
}

function shock(engine) {
  const simulate = (hz, substeps, report) => {
    const world = engine.createWorld();
    try {
      world.setGravity(0, 0, 0);
      world.setTimeStep(1 / hz);
      world.setVelocitySubSteps(substeps);
      world.setLoadReportingEnabled(report);
      world.setContactReportingEnabled(true);
      world.createBody({
        id: 1,
        shape: engine.shapes.BOX,
        type: engine.bodyTypes.FIXED_OBJECT,
        width: 0.1,
        height: 3,
        depth: 3,
        restitution: 1,
      });
      const foot = world.createBody({
        id: 2,
        shape: engine.shapes.SPHERE,
        radius: 0.2,
        mass: 2,
        ccd: true,
        vx: 300,
        x: -1.9,
        restitution: 1,
      });
      world.step();
      const samples = world
        .getLoads()
        .filter((r) => r.kind === "contact" && r.bodyId === 2);
      if (report) {
        const total = samples.reduce((sum, r) => sum + r.linearImpulse.x, 0);
        assert.ok(total < -1000);
        assert.ok(Math.abs(total - foot.mass * (foot.vx - 300)) < 1e-3);
        assert.ok(
          Math.abs(
            total +
              foot.getContacts().reduce((sum, c) => sum + c.normalImpulse, 0),
          ) < 1e-3,
        );
        assert.ok(
          samples.every(
            (r) =>
              r.timeOffset >= 0 &&
              r.duration > 0 &&
              r.timeOffset + r.duration <= 1 / hz + 1e-6,
          ),
        );
      } else assert.equal(samples.length, 0);
      return state(foot);
    } finally {
      world.destroy();
    }
  };
  for (const hz of [60, 120])
    for (const sub of [1, 4]) {
      assert.deepEqual(simulate(hz, sub, true), simulate(hz, sub, false));
    }
}

export function testFlightIntegration(engine) {
  flight(engine);
  staging(engine);
  shock(engine);
}
