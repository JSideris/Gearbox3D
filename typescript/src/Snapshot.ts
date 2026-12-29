import { Body } from "./Body.js";
import { Fixture } from "./Fixture.js";
import {
  HingeJoint,
  BallSocketJoint,
  FixedJoint,
  SpringJoint,
  SliderJoint,
  DistanceJoint,
  GearJoint,
} from "./joints.js";
import type { World, PooledShapeDescriptor, Joint } from "./world.js";
import { MAX_BODIES, MAX_FIXTURES } from "./constants.js";

/** Reusable destination. Only bytes [0, length) are part of the snapshot. */
export class SnapshotBuffer {
  bytes = new Uint8Array(0);
  length = 0;
}

export type WorldSnapshot = Uint8Array | SnapshotBuffer;
const magic = 0x31534247; // GBS1
const header = 16;

function checksum(bytes: Uint8Array) {
  let hash = 2166136261;
  for (const b of bytes) hash = Math.imul(hash ^ b, 16777619);
  return hash >>> 0;
}

function jointRecord(j: Joint) {
  const base = {
    id: j.internalId,
    external: j.id,
    a: j.bodyA.internalId,
    b: j.bodyB.internalId,
  };
  if (j instanceof GearJoint)
    return {
      ...base,
      kind: "gear" as const,
      j1: j.joint1.internalId,
      j2: j.joint2.internalId,
      ratio: j.ratio,
    };
  const anchors = { ...base, anchorA: j.anchorA, anchorB: j.anchorB };
  if (j instanceof HingeJoint || j instanceof SliderJoint) {
    const limits = {
      ...anchors,
      lower: j.lowerLimit,
      upper: j.upperLimit,
      enabled: j.limitEnabled,
      axisA: j.axisA,
    };
    return j instanceof HingeJoint
      ? { ...limits, kind: "hinge" as const, axisB: j.axisB }
      : { ...limits, kind: "slider" as const };
  }
  if (j instanceof FixedJoint) return { ...anchors, kind: "fixed" as const };
  if (j instanceof DistanceJoint)
    return { ...anchors, kind: "distance" as const, length: j.length };
  if (j instanceof SpringJoint)
    return {
      ...anchors,
      kind: "spring" as const,
      length: j.length,
      frequency: j.frequencyHz,
      damping: j.dampingRatio,
    };
  return { ...anchors, kind: "ball" as const };
}

function metadata(w: World, shapes: Map<number, PooledShapeDescriptor>) {
  return {
    nextBody: w.nextInternalBodyId,
    nextFixture: w.nextInternalFixtureId,
    nextJoint: w.nextInternalJointId,
    threshold: w.maxInternalIdThreshold,
    invDt: w.invDt,
    lastStepInvDt: w.lastStepInvDt,
    step: w.stepCount,
    alpha: w.interpolationAlpha,
    water: w.waterPlane,
    shapes: [...shapes],
    bodies: Object.values(w.bodiesByInternalId).map((b) => ({
      id: b.internalId,
      external: b.id,
      index: b.index,
      color: b.color,
      fixtures: b.fixtures.map((f) => ({
        id: f.internalId,
        external: f.id,
        index: f.index,
      })),
    })),
    joints: Object.values(w.jointsByInternalId).map(jointRecord),
  };
}

export function encode(
  w: World,
  shapes: Map<number, PooledShapeDescriptor>,
  buffer: SnapshotBuffer,
) {
  // Native bytes hold the solver. Metadata restores the wrapper-only ID
  // mappings, geometry descriptors and public joint properties.
  const data = new TextEncoder().encode(
    JSON.stringify(metadata(w, shapes), (_, value) =>
      ArrayBuffer.isView(value) ? Array.from(value as Float32Array) : value,
    ),
  );
  const native = w.world.snapshotView();
  if (!native.length) throw new Error("Cannot snapshot an invalid world");
  const length = header + data.length + native.length;
  if (buffer.bytes.length < length) buffer.bytes = new Uint8Array(length);
  buffer.length = length;
  const view = new DataView(buffer.bytes.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, length, true);
  view.setUint32(8, data.length, true);
  view.setUint32(12, checksum(data), true);
  buffer.bytes.set(data, header);
  buffer.bytes.set(native, header + data.length);
  return buffer.bytes.subarray(0, length);
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or incompatible Gearbox3D snapshot");
}

export function decode(w: World, snapshot: WorldSnapshot) {
  const bytes =
    snapshot instanceof SnapshotBuffer
      ? snapshot.bytes.subarray(0, snapshot.length)
      : snapshot;
  requireValid(bytes instanceof Uint8Array && bytes.length >= header);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(8, true);
  requireValid(
    view.getUint32(0, true) === magic &&
      view.getUint32(4, true) === bytes.length &&
      header + size < bytes.length,
  );
  const data = bytes.subarray(header, header + size);
  requireValid(checksum(data) === view.getUint32(12, true));
  const meta: ReturnType<typeof metadata> = JSON.parse(
    new TextDecoder().decode(data),
  );
  const shapes = new Map(meta.shapes);
  for (const shape of shapes.values()) {
    if (shape.kind === "heightfield")
      shape.heights = Float32Array.from(shape.heights);
    else {
      shape.vertices = Float32Array.from(shape.vertices);
      if (shape.indices) shape.indices = Uint32Array.from(shape.indices);
    }
  }
  // Stage every wrapper before committing native state. Constructors here
  // only build JS associations and lazy row views.
  const bodies: World["bodiesByInternalId"] = {},
    fixtures: World["fixturesByInternalId"] = {},
    joints: World["jointsByInternalId"] = {};
  const byBody: World["bodiesById"] = {},
    byFixture: World["fixturesById"] = {},
    byJoint: World["jointsById"] = {};
  for (const item of meta.bodies) {
    requireValid(
      Number.isInteger(item.id) &&
        item.id > 0 &&
        !bodies[item.id] &&
        Number.isInteger(item.index) &&
        item.index >= 0 &&
        item.index < MAX_BODIES,
    );
    const body = new Body(item.index, w, item.id, item.external);
    body.color = item.color;
    bodies[item.id] = body;
    if (item.external !== undefined) byBody[item.external] = body;
    for (const f of item.fixtures) {
      requireValid(
        Number.isInteger(f.id) &&
          f.id > 0 &&
          !fixtures[f.id] &&
          Number.isInteger(f.index) &&
          f.index >= 0 &&
          f.index < MAX_FIXTURES,
      );
      const fixture = new Fixture(f.index, body, f.id, f.external);
      body.fixtures.push(fixture);
      fixtures[f.id] = fixture;
      if (f.external !== undefined) byFixture[f.external] = fixture;
    }
  }
  for (const gear of [false, true])
    for (const j of meta.joints) {
      if ((j.kind === "gear") !== gear) continue;
      const a = bodies[j.a],
        b = bodies[j.b];
      requireValid(a && b && Number.isInteger(j.id) && !joints[j.id]);
      let joint: Joint;
      switch (j.kind) {
        case "gear": {
          const first = joints[j.j1],
            second = joints[j.j2];
          requireValid(
            (first instanceof HingeJoint || first instanceof SliderJoint) &&
              (second instanceof HingeJoint || second instanceof SliderJoint),
          );
          joint = new GearJoint(j.id, w, first, second, j.ratio, j.external);
          break;
        }
        case "slider":
        case "hinge":
          joint =
            j.kind === "slider"
              ? new SliderJoint(
                  j.id,
                  w,
                  a,
                  b,
                  j.anchorA,
                  j.anchorB,
                  j.axisA,
                  j.external,
                )
              : new HingeJoint(
                  j.id,
                  w,
                  a,
                  b,
                  j.anchorA,
                  j.anchorB,
                  j.axisA,
                  j.axisB,
                  j.external,
                );
          requireValid(
            joint instanceof HingeJoint || joint instanceof SliderJoint,
          );
          joint.lowerLimit = j.lower;
          joint.upperLimit = j.upper;
          joint.limitEnabled = j.enabled;
          break;
        case "distance":
          joint = new DistanceJoint(
            j.id,
            w,
            a,
            b,
            j.anchorA,
            j.anchorB,
            j.length,
            j.external,
          );
          break;
        case "fixed":
          joint = new FixedJoint(
            j.id,
            w,
            a,
            b,
            j.anchorA,
            j.anchorB,
            j.external,
          );
          break;
        case "ball":
          joint = new BallSocketJoint(
            j.id,
            w,
            a,
            b,
            j.anchorA,
            j.anchorB,
            j.external,
          );
          break;
        case "spring":
          joint = new SpringJoint(
            j.id,
            w,
            a,
            b,
            j.anchorA,
            j.anchorB,
            j.length,
            j.frequency,
            j.damping,
            j.external,
          );
          break;
        default:
          throw new Error("Unknown joint type in snapshot");
      }
      joints[j.id] = joint;
      if (j.external !== undefined) byJoint[j.external] = joint;
    }
  const native = bytes.subarray(header + size);
  w.world.snapshotInput(native.length).set(native);
  requireValid(w.world.restoreSnapshotInput());
  // Invalidate the old generation so stale writes cannot reach reused slots.
  for (const b of Object.values(w.bodiesByInternalId)) b.world = null!;
  for (const j of Object.values(w.jointsByInternalId)) j.world = null!;
  w.bodiesByInternalId = bodies;
  w.fixturesByInternalId = fixtures;
  w.jointsByInternalId = joints;
  w.bodiesById = byBody;
  w.fixturesById = byFixture;
  w.jointsById = byJoint;
  w.nextInternalBodyId = meta.nextBody;
  w.nextInternalFixtureId = meta.nextFixture;
  w.nextInternalJointId = meta.nextJoint;
  w.maxInternalIdThreshold = meta.threshold;
  w.invDt = meta.invDt;
  w.lastStepInvDt = meta.lastStepInvDt;
  w.stepCount = meta.step;
  w.interpolationAlpha = meta.alpha;
  w.waterPlane = meta.water;
  return shapes;
}
