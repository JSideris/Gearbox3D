import { World } from "../src/world";
import { Body } from "../src/Body";
import { Fixture } from "../src/Fixture";
import type { CppWorld } from "../src/wasm-types";

test("contact views use fixture identity, survive heap growth and reuse rows", () => {
  let enabled = false;
  let floats = new Float32Array(36);
  const ids = new Int32Array([1, 2, 8, 9, 45, 0, 0, 1, 3, 7, 6, 2, 1, 1]);
  floats[7] = 5;
  floats[16] = 4;
  const world = new World({
    getLiveBodyFloatData: () => new Float32Array(1),
    getLiveBodyIntData: () => new Int32Array(1),
    getLiveFixtureFloatData: () => new Float32Array(1),
    getLiveFixtureIntData: () => new Int32Array(1),
    getContactIntsView: () => ids,
    getContactFloatsView: () => floats,
    getContactReportingEnabled: () => enabled,
    setContactReportingEnabled: (v: boolean) => {
      enabled = v;
    },
    getEventCount: () => 0,
    step() {},
  } as unknown as CppWorld);
  const a = new Body(0, world, 1, 123);
  const f = new Fixture(0, a, 8, 432);
  world.bodiesByInternalId[1] = a;
  world.fixturesByInternalId[8] = f;
  expect(world.getContacts()).toHaveLength(0);
  world.setContactReportingEnabled(true);
  const hits: number[] = [];
  world.onContactImpulse = (c) => hits.push(c.fixtureIdA);
  world.step();
  expect(hits).toEqual([432]);
  expect(a.getContacts()).toHaveLength(2);
  expect(f.getContacts()).toHaveLength(1);
  const row = f.getContacts()[0];
  expect(row.bodyIdA).toBe(123);
  expect(row.impactSpeed).toBe(4);
  expect(row.normalImpulse).toBe(5);
  structuredClone(floats, { transfer: [floats.buffer] });
  floats = new Float32Array(36);
  floats[7] = 10;
  expect(row.normalImpulse).toBe(10);
  world.step();
  expect(world.getContacts()[0]).toBe(row);
  world.setContactReportingEnabled(false);
  expect(world.getContacts()).toHaveLength(0);
});
