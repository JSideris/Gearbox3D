// Run after npm run build with node examples/servo.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import engine from "../dist/js/gearbox.js";

await engine.init({
  mode: "st",
  wasmBinary: readFileSync(
    new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url),
  ),
});
const world = engine.createWorld();
try {
  world.setGravity(0, 0, 0);
  world.setVelocitySubSteps(4);
  const box = { shape: engine.shapes.BOX, maskBits: 0, canSleep: false };
  const base = world.createBody({
    ...box,
    id: 1,
    type: engine.bodyTypes.FIXED_OBJECT,
  });
  const flap = world.createBody({ ...box, id: 2, mass: 2 });
  const leg = world.createBody({ ...box, id: 3, mass: 2 });
  const anchor = { x: 0, y: 0, z: 0 };
  const axis = { x: 1, y: 0, z: 0 };
  const mount = { anchorA: anchor, anchorB: anchor, axisA: axis };
  const hinge = world.createHingeJoint(base, flap, {
    ...mount,
    id: 4,
    axisB: axis,
  });
  const slider = world.createSliderJoint(base, leg, { ...mount, id: 5 });
  hinge.setServo({ targetAngle: 0.4, maxSpeed: 1, maxTorque: 4 });
  const extend = { targetTranslation: 0.4, maxSpeed: 1, maxForce: 4 };
  slider.setLimits(-1, 0);
  slider.setServo(extend);
  world.step();
  assert.ok(slider.isMotorStalled());
  assert.ok(Math.abs(slider.getMotorWork()) < 1e-6);
  console.log("Stalled leg force (N)", slider.getMotorForce().x);

  slider.setServo({ ...extend, enabled: false });
  slider.setLimits(-1, 1);
  world.step();
  assert.equal(slider.getMotorWork(), 0);
  assert.ok(!slider.isMotorStalled());
  slider.setServo(extend);
  let delivered = 0;
  let absorbed = 0;
  for (let i = 0; i < 150; ++i) {
    world.step();
    const work = slider.getMotorWork();
    delivered += Math.max(0, work);
    absorbed += Math.max(0, -work);
  }
  assert.ok(Math.abs(hinge.getJointAngle() - 0.4) < 1e-4);
  assert.ok(Math.abs(slider.getJointTranslation() - 0.4) < 1e-4);
  assert.ok(delivered > 0 && absorbed > 0);
  console.log("Leg work (J)", { delivered, absorbed });
} finally {
  world.destroy();
}
