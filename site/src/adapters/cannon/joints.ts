import type * as CANNON_NS from "cannon-es";
import type { AdapterJointConfig } from "../types.js";
import { worldToLocalDir, worldToLocalPoint } from "./bodies.js";

export interface CannonJointContext {
  readonly CANNON: typeof CANNON_NS;
  readonly world: CANNON_NS.World;
  readonly bodiesByStableId: ReadonlyMap<number, CANNON_NS.Body>;
  readonly springs: CANNON_NS.Spring[];
  addDifferenceOnce(note: string): void;
}

export function createCannonJoint(
  ctx: CannonJointContext,
  config: AdapterJointConfig,
): void {
  const bodyA =
    config.bodyAId !== undefined
      ? ctx.bodiesByStableId.get(config.bodyAId)
      : undefined;
  const bodyB =
    config.bodyBId !== undefined
      ? ctx.bodiesByStableId.get(config.bodyBId)
      : undefined;
  if (!bodyA || !bodyB) {
    throw new Error("Joint requires valid bodyAId and bodyBId.");
  }

  const C = ctx.CANNON;
  const pA = bodyA.position;
  const qA = bodyA.quaternion;
  const pB = bodyB.position;
  const qB = bodyB.quaternion;

  const anchorA = config.worldAnchor
    ? worldToLocalPoint(pA, qA, config.worldAnchor)
    : config.anchorA
      ? { x: config.anchorA[0], y: config.anchorA[1], z: config.anchorA[2] }
      : { x: 0, y: 0, z: 0 };
  const anchorB = config.worldAnchor
    ? worldToLocalPoint(pB, qB, config.worldAnchor)
    : config.anchorB
      ? { x: config.anchorB[0], y: config.anchorB[1], z: config.anchorB[2] }
      : { x: 0, y: 0, z: 0 };

  const vA = new C.Vec3(anchorA.x, anchorA.y, anchorA.z);
  const vB = new C.Vec3(anchorB.x, anchorB.y, anchorB.z);

  switch (config.type) {
    case "hinge": {
      const axA = config.axisA
        ? new C.Vec3(config.axisA[0], config.axisA[1], config.axisA[2])
        : config.worldAxis
          ? (() => {
              const l = worldToLocalDir(qA, config.worldAxis);
              return new C.Vec3(l.x, l.y, l.z);
            })()
          : new C.Vec3(0, 1, 0);
      const axB = config.axisB
        ? new C.Vec3(config.axisB[0], config.axisB[1], config.axisB[2])
        : config.worldAxis
          ? (() => {
              const l = worldToLocalDir(qB, config.worldAxis);
              return new C.Vec3(l.x, l.y, l.z);
            })()
          : axA.clone();
      const hc = new C.HingeConstraint(bodyA, bodyB, {
        pivotA: vA,
        pivotB: vB,
        axisA: axA,
        axisB: axB,
        collideConnected: config.collideConnected ?? false,
      });
      if (config.enableMotor) {
        hc.enableMotor();
        hc.setMotorSpeed(config.motorSpeed ?? 0);
        hc.setMotorMaxForce(config.maxMotorTorque ?? 100);
      }
      if (config.enableLimit) {
        ctx.addDifferenceOnce(
          "Cannon-es HingeConstraint does not support native angular limits.",
        );
      }
      ctx.world.addConstraint(hc);
      break;
    }
    case "ball-socket": {
      const p2p = new C.PointToPointConstraint(bodyA, vA, bodyB, vB);
      p2p.collideConnected = config.collideConnected ?? false;
      ctx.world.addConstraint(p2p);
      break;
    }
    case "distance": {
      let dist = config.length;
      if (dist === undefined) {
        const wa = bodyA.pointToWorldFrame(vA);
        const wb = bodyB.pointToWorldFrame(vB);
        dist = wa.distanceTo(wb);
      }
      const dc = new C.DistanceConstraint(bodyA, bodyB, dist);
      dc.collideConnected = config.collideConnected ?? false;
      ctx.world.addConstraint(dc);
      break;
    }
    case "spring": {
      const mA = bodyA.type === C.Body.DYNAMIC ? bodyA.mass : 0;
      const mB = bodyB.type === C.Body.DYNAMIC ? bodyB.mass : 0;
      const mEff =
        mA > 0 && mB > 0
          ? (mA * mB) / (mA + mB)
          : mA > 0
            ? mA
            : mB > 0
              ? mB
              : 1.0;

      let k: number;
      let c: number;
      if (config.stiffness !== undefined) {
        k = config.stiffness;
        c = config.damping ?? 0;
      } else {
        const f = config.frequencyHz ?? 5.0;
        const zeta = config.dampingRatio ?? 0.7;
        const omega = 2 * Math.PI * f;
        k = mEff * omega * omega;
        c = 2 * zeta * mEff * omega;
      }

      let restLen = config.length;
      if (restLen === undefined) {
        const wa = bodyA.pointToWorldFrame(vA);
        const wb = bodyB.pointToWorldFrame(vB);
        restLen = wa.distanceTo(wb);
      }

      const sp = new C.Spring(bodyA, bodyB, {
        restLength: restLen,
        stiffness: k,
        damping: c,
        localAnchorA: vA,
        localAnchorB: vB,
      });
      ctx.springs.push(sp);
      break;
    }
  }
}
