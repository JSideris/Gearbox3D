import assert from "node:assert/strict";

function state(body) {
  return [body.x, body.y, body.z, body.qx, body.qy, body.qz, body.qw,
    body.vx, body.vy, body.vz, body.wx, body.wy, body.wz];
}

function contacts(world) {
  return world.getContacts().map(c => [
    c.fixtureIdA, c.fixtureIdB, c.contactKey, c.substep, c.impactSpeed,
    c.normalImpulse, c.tangentImpulse1, c.tangentImpulse2,
  ]);
}

function impact(gearbox) {
  const w = gearbox.createWorld();
  try {
    w.setGravity(0, 0, 0);
    w.setTimeStep(1 / 60);
    w.setContactReportingEnabled(true);
    w.setMaxCCDSubSteps(5);
    const wall = w.createBody({
      id: 100, fixtureId: 101, type: gearbox.bodyTypes.FIXED_OBJECT,
      shape: gearbox.shapes.BOX, width: 0.1, height: 4, depth: 4, restitution: 0,
    });
    const ball = w.createBody({
      id: 200, fixtureId: 201, ccd: true, shape: gearbox.shapes.SPHERE,
      x: -2.5, vx: 300, radius: 0.2, density: 1, restitution: 0,
    });
    const cast = {
      shape: gearbox.shapes.SPHERE, radius: 0.2, exclude: ball,
      position: { x: -2.5, y: 0, z: 0 }, translation: { x: 5, y: 0, z: 0 },
    };
    const hit = w.shapeCast(cast);
    assert.equal(hit?.body, wall);
    assert.equal(hit.fixtureId, 101);
    assert.ok(Math.abs(hit.fraction - 0.45) < 1e-4);
    assert.ok(hit.normal.x < -0.99);
    const queries = [{ ...cast, maxFraction: 0.2 }, cast];
    assert.deepEqual(w.shapeCastBatch(queries), [null, hit]);
    assert.equal(w.shapeCastBatchRaw(queries), 1);
    assert.deepEqual(Array.from(w.batchOffsets), [0, 0, 1]);
    assert.equal(w.queryHits[1], wall.internalId);
    assert.equal(w.rayHits[0], hit.fraction);
    assert.equal(ball.x, -2.5);

    const before = w.takeSnapshot();
    let impulse = 0;
    w.onContactImpulse = c => { impulse += c.normalImpulse; };
    w.step();
    assert.ok(ball.x < -0.19, "CCD should stop the sphere at the near face");
    assert.ok(impulse > 0);
    assert.ok(Math.abs(impulse - ball.mass * (300 - ball.vx)) < 1e-3);
    assert.ok(ball.fixtures[0].getContacts().some(c => c.impactSpeed > 290));
    const expected = [state(ball), contacts(w)];
    w.restoreSnapshot(before);
    const replay = w.getBodyById(200);
    assert.equal(replay.getCCDEnabled(), true);
    assert.equal(w.getMaxCCDSubSteps(), 5);
    assert.equal(w.getContacts().length, 0);
    impulse = 0;
    w.step();
    assert.ok(impulse > 0, "in-place restore should retain the callback");
    assert.deepEqual([state(replay), contacts(w)], expected);
  } finally {
    w.destroy();
  }
}

function support(gearbox) {
  const w = gearbox.createWorld();
  try {
    w.setContactReportingEnabled(true);
    w.createBody({
      id: 31, type: gearbox.bodyTypes.FIXED_OBJECT, shape: gearbox.shapes.PLANE,
      nx: 0, ny: 1, nz: 0, restitution: 0,
    });
    w.createBody({
      id: 32, y: 0.5, canSleep: false, wantsEvents: true,
      fixtures: [-1, 1].map(x => ({
        id: 50 + x, shape: gearbox.shapes.SPHERE, localX: x,
        radius: 0.5, density: 1, restitution: 0,
      })),
    });
    for (let i = 0; i < 60; i++) w.step();
    const buffer = w.createSnapshotBuffer();
    w.writeSnapshot(buffer);
    let starts = 0;
    w.onCollisionStart = () => { starts++; };
    w.step();
    const body = w.getBodyById(32);
    for (const f of body.fixtures) assert.ok(f.getContacts().some(c => c.normalImpulse > 0));
    const expected = [state(body), contacts(w)];
    for (let i = 0; i < 1000; i++) {
      w.restoreSnapshot(buffer);
      w.step();
      assert.deepEqual([state(w.getBodyById(32)), contacts(w)], expected);
    }
    assert.equal(starts, 0, "restoring contact history must not retrigger start");
  } finally {
    w.destroy();
  }
}

function fluids(gearbox) {
  const w = gearbox.createWorld();
  let clone;
  try {
    w.setWater({ surfacePoint: { x: 0, y: 0, z: 0 }, density: 1000, drag: true });
    w.setAir({ density: 1.2, velocity: { x: 3, y: 0, z: 0 } });
    w.createBody({
      id: 40, shape: gearbox.shapes.SPHERE, radius: 0.5, density: 750,
      buoyancy: { linearDrag: 1, angularDrag: 1 }, vx: 1,
    });
    w.createBody({
      id: 41, shape: gearbox.shapes.BOX, width: 1, height: 0.5, depth: 2,
      density: 2, y: 20, vx: 15, aerodynamics: { cd: 1 },
    });
    for (let i = 0; i < 10; i++) w.step();
    clone = gearbox.createWorldFromSnapshot(w.takeSnapshot());
    assert.notEqual(w.getBodyById(40), clone.getBodyById(40));
    for (let i = 0; i < 60; i++) {
      w.step();
      clone.step();
      for (const id of [40, 41]) {
        const sample = state(w.getBodyById(id));
        assert.ok(sample.every(Number.isFinite));
        assert.deepEqual(state(clone.getBodyById(id)), sample);
      }
    }
    assert.ok(w.getBodyById(41).vx < 15);
    assert.ok(w.getBodyById(40).y > -1);
  } finally {
    clone?.destroy();
    w.destroy();
  }
}

export function testImpactReplay(gearbox) {
  impact(gearbox);
  support(gearbox);
  fluids(gearbox);
}
