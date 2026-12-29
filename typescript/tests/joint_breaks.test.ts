import { World } from "../src/world";
import { Body } from "../src/Body";
import { FixedJoint } from "../src/joints";
import type { CppWorld } from "../src/wasm-types";

test("joint limits validate before arming and detach before dispatch", () => {
  const setBreakLimits = jest.fn(() => true);
  const world = new World({
    getLiveBodyFloatData: () => new Float32Array(1),
    getLiveBodyIntData: () => new Int32Array(1),
    getLiveFixtureFloatData: () => new Float32Array(1),
    getLiveFixtureIntData: () => new Int32Array(1),
    getJoint: () => ({ setBreakLimits }),
    getEventCount: () => 0,
    getJointBreakCount: () => 1,
    getJointBreak: () => ({
      jointId: 4,
      mode: 2,
      measuredLoad: 10,
      limit: 9,
      timeOffset: 0.01,
      duration: 0.005,
      autoRemove: true,
    }),
    step() {},
  } as unknown as CppWorld);
  const a = new Body(0, world, 1, 12);
  const b = new Body(1, world, 2, 13);
  const origin = { x: 0, y: 0, z: 0 };
  const joint = new FixedJoint(4, world, a, b, origin, origin, 57);
  world.jointsByInternalId[4] = world.jointsById[57] = joint;
  for (const maxForce of [-1, NaN, Infinity, 1e50])
    expect(() => joint.setBreakLimits({ maxForce })).toThrow(RangeError);
  expect(setBreakLimits).not.toHaveBeenCalled();
  joint.setBreakLimits(null);
  expect(setBreakLimits).toHaveBeenCalledWith(-1, -1, -1, -1, false);
  joint.setBreakLimits({ maxImpulse: 9, autoRemove: true });
  expect(setBreakLimits).toHaveBeenCalledWith(-1, -1, 9, -1, true);
  world.onJointBreak = jest.fn((event) => {
    expect(a.joints).toHaveLength(0);
    expect(b.joints).toHaveLength(0);
    expect(world.getJointById(57)).toBeUndefined();
    expect(event).toEqual({
      jointId: 57,
      internalJointId: 4,
      step: 1,
      mode: "impulse",
      measuredLoad: 10,
      limit: 9,
      timeOffset: 0.01,
      duration: 0.005,
      autoRemove: true,
    });
  });
  world.step();
  expect(world.onJointBreak).toHaveBeenCalledTimes(1);
  expect(world.getJointBreaks()).toHaveLength(1);
  expect(() => joint.setBreakLimits(null)).toThrow();
});

test("a gear and its failing hinge retain both IDs across cascaded removal", () => {
  const ids: number[] = [];
  const world = new World({
    getLiveBodyFloatData: () => new Float32Array(1),
    getLiveBodyIntData: () => new Int32Array(1),
    getLiveFixtureFloatData: () => new Float32Array(1),
    getLiveFixtureIntData: () => new Int32Array(1),
    createHingeJoint() {},
    createGearJoint() {},
    getEventCount: () => 0,
    getJointBreakCount: () => ids.length,
    getJointBreak: (i: number) => ({
      jointId: ids[i],
      mode: 1,
      measuredLoad: 10,
      limit: 9,
      timeOffset: 0,
      duration: 0.01,
      autoRemove: true,
    }),
    step() {},
  } as unknown as CppWorld);
  const a = new Body(0, world, 1, 12);
  const b = new Body(1, world, 2, 13);
  const c = new Body(2, world, 3, 14);
  const first = world.createHingeJoint(a, b, { id: 72 });
  const second = world.createHingeJoint(a, c, { id: 23 });
  const gear = world.createGearJoint(first, second, { id: 42 });
  ids.push(first.internalId, gear.internalId);
  const seen: number[] = [];
  world.onJointBreak = (event) => {
    seen.push(event.jointId);
    expect(world.getJointById(42)).toBeUndefined();
    expect(world.getJointById(72)).toBeUndefined();
    expect(world.getJointById(23)).toBe(second);
    expect(c.joints).toEqual([second]);
  };
  world.step();
  expect(seen).toEqual([72, 42]);
});
