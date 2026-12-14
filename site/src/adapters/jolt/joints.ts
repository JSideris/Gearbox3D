import type JoltTypes from "jolt-physics/wasm-compat";
import type { AdapterJointConfig } from "../types.js";

type JoltModule = typeof JoltTypes;

export interface HingeConstraintInfo {
  constraint: JoltTypes.Constraint;
  bodyAId: number;
  bodyBId: number;
  axis: [number, number, number];
}

export interface JoltJointContext {
  readonly Jolt: JoltModule;
  readonly physicsSystem: JoltTypes.PhysicsSystem;
  readonly bodyIdsByStableId: ReadonlyMap<number, JoltTypes.BodyID>;
  readonly constraintsByJointId: Map<number, JoltTypes.Constraint>;
  readonly hingeInfoByJointId: Map<number, HingeConstraintInfo>;
  readonly ownedConstraints: JoltTypes.Constraint[];
}

function perpVector(
  ax: number,
  ay: number,
  az: number,
): [number, number, number] {
  const len = Math.hypot(ax, ay, az) || 1;
  const x = ax / len;
  const y = ay / len;
  const z = az / len;
  const ref: [number, number, number] =
    Math.abs(y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const px = y * ref[2] - z * ref[1];
  const py = z * ref[0] - x * ref[2];
  const pz = x * ref[1] - y * ref[0];
  const pLen = Math.hypot(px, py, pz) || 1;
  return [px / pLen, py / pLen, pz / pLen];
}

export function createJoltJoint(
  ctx: JoltJointContext,
  jointId: number,
  config: AdapterJointConfig,
): number {
  const J = ctx.Jolt;
  const lockIface = ctx.physicsSystem.GetBodyLockInterfaceNoLock();

  if (config.type === "gear") {
    const h1 =
      config.joint1Id !== undefined
        ? ctx.hingeInfoByJointId.get(config.joint1Id)
        : undefined;
    const h2 =
      config.joint2Id !== undefined
        ? ctx.hingeInfoByJointId.get(config.joint2Id)
        : undefined;
    if (!h1 || !h2) {
      throw new Error(
        "Jolt GearConstraint requires valid hinge joint1Id and joint2Id.",
      );
    }
    const b1Id = ctx.bodyIdsByStableId.get(h1.bodyBId);
    const b2Id = ctx.bodyIdsByStableId.get(h2.bodyBId);
    if (!b1Id || !b2Id) {
      throw new Error("Jolt GearConstraint could not resolve hinge bodies.");
    }
    const body1 = lockIface.TryGetBody(b1Id);
    const body2 = lockIface.TryGetBody(b2Id);
    const gs = new J.GearConstraintSettings();
    gs.mSpace = J.EConstraintSpace_LocalToBodyCOM;
    const a1 = new J.Vec3(h1.axis[0], h1.axis[1], h1.axis[2]);
    const a2 = new J.Vec3(h2.axis[0], h2.axis[1], h2.axis[2]);
    gs.mHingeAxis1 = a1;
    gs.mHingeAxis2 = a2;
    gs.mRatio = config.ratio ?? 1.0;
    const constraint = gs.Create(body1, body2);
    const gearConstraint = J.castObject(constraint, J.GearConstraint);
    gearConstraint.SetConstraints(h1.constraint, h2.constraint);
    ctx.physicsSystem.AddConstraint(constraint);
    ctx.ownedConstraints.push(constraint);
    ctx.constraintsByJointId.set(jointId, constraint);
    J.destroy(a1);
    J.destroy(a2);
    J.destroy(gs);
    return jointId;
  }

  const bidA =
    config.bodyAId !== undefined
      ? ctx.bodyIdsByStableId.get(config.bodyAId)
      : undefined;
  const bidB =
    config.bodyBId !== undefined
      ? ctx.bodyIdsByStableId.get(config.bodyBId)
      : undefined;
  if (!bidA || !bidB) {
    throw new Error("Joint requires valid bodyAId and bodyBId.");
  }
  const bodyA = lockIface.TryGetBody(bidA);
  const bodyB = lockIface.TryGetBody(bidB);

  const useWorld = Boolean(config.worldAnchor);
  const p1Coords: [number, number, number] = useWorld
    ? config.worldAnchor!
    : (config.anchorA ?? [0, 0, 0]);
  const p2Coords: [number, number, number] = useWorld
    ? config.worldAnchor!
    : (config.anchorB ?? [0, 0, 0]);

  let constraint: JoltTypes.Constraint;
  switch (config.type) {
    case "hinge": {
      const hs = new J.HingeConstraintSettings();
      hs.mSpace = useWorld
        ? J.EConstraintSpace_WorldSpace
        : J.EConstraintSpace_LocalToBodyCOM;
      const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
      const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
      const ax1Arr = config.worldAxis ?? config.axisA ?? [0, 1, 0];
      const ax2Arr = config.worldAxis ?? config.axisB ?? ax1Arr;
      const n1Arr = perpVector(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
      const n2Arr = perpVector(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
      const a1 = new J.Vec3(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
      const a2 = new J.Vec3(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
      const n1 = new J.Vec3(n1Arr[0], n1Arr[1], n1Arr[2]);
      const n2 = new J.Vec3(n2Arr[0], n2Arr[1], n2Arr[2]);
      hs.mPoint1 = p1;
      hs.mPoint2 = p2;
      hs.mHingeAxis1 = a1;
      hs.mHingeAxis2 = a2;
      hs.mNormalAxis1 = n1;
      hs.mNormalAxis2 = n2;
      if (config.enableLimit) {
        hs.mLimitsMin = config.lowerAngle ?? -Math.PI;
        hs.mLimitsMax = config.upperAngle ?? Math.PI;
      }
      constraint = hs.Create(bodyA, bodyB);
      if (config.enableMotor) {
        const hc = J.castObject(constraint, J.HingeConstraint);
        hc.SetMotorState(J.EMotorState_Velocity);
        hc.SetTargetAngularVelocity(config.motorSpeed ?? 0);
        if (config.maxMotorTorque !== undefined) {
          const ms = hc.GetMotorSettings();
          ms.mMinTorqueLimit = -Math.abs(config.maxMotorTorque);
          ms.mMaxTorqueLimit = Math.abs(config.maxMotorTorque);
        }
      }
      ctx.hingeInfoByJointId.set(jointId, {
        constraint,
        bodyAId: config.bodyAId!,
        bodyBId: config.bodyBId!,
        axis: [ax1Arr[0], ax1Arr[1], ax1Arr[2]],
      });
      J.destroy(p1);
      J.destroy(p2);
      J.destroy(a1);
      J.destroy(a2);
      J.destroy(n1);
      J.destroy(n2);
      J.destroy(hs);
      break;
    }
    case "ball-socket": {
      const ps = new J.PointConstraintSettings();
      ps.mSpace = useWorld
        ? J.EConstraintSpace_WorldSpace
        : J.EConstraintSpace_LocalToBodyCOM;
      const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
      const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
      ps.mPoint1 = p1;
      ps.mPoint2 = p2;
      constraint = ps.Create(bodyA, bodyB);
      J.destroy(p1);
      J.destroy(p2);
      J.destroy(ps);
      break;
    }
    case "distance":
    case "spring": {
      const ds = new J.DistanceConstraintSettings();
      ds.mSpace = useWorld
        ? J.EConstraintSpace_WorldSpace
        : J.EConstraintSpace_LocalToBodyCOM;
      const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
      const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
      ds.mPoint1 = p1;
      ds.mPoint2 = p2;
      let dist = config.length;
      if (dist === undefined) {
        const pa = bodyA.GetPosition();
        const pb = bodyB.GetPosition();
        dist = Math.hypot(
          pb.GetX() - pa.GetX(),
          pb.GetY() - pa.GetY(),
          pb.GetZ() - pa.GetZ(),
        );
      }
      ds.mMinDistance = dist;
      ds.mMaxDistance = dist;
      if (config.type === "spring") {
        const sp = ds.mLimitsSpringSettings;
        if (config.stiffness !== undefined) {
          sp.mMode = J.ESpringMode_StiffnessAndDamping;
          sp.mStiffness = config.stiffness;
          sp.mDamping = config.damping ?? 0;
        } else {
          sp.mMode = J.ESpringMode_FrequencyAndDamping;
          sp.mFrequency = config.frequencyHz ?? 5.0;
          sp.mDamping = config.dampingRatio ?? 0.7;
        }
      }
      constraint = ds.Create(bodyA, bodyB);
      J.destroy(p1);
      J.destroy(p2);
      J.destroy(ds);
      break;
    }
    case "slider": {
      const ss = new J.SliderConstraintSettings();
      ss.mSpace = useWorld
        ? J.EConstraintSpace_WorldSpace
        : J.EConstraintSpace_LocalToBodyCOM;
      const p1 = new J.RVec3(p1Coords[0], p1Coords[1], p1Coords[2]);
      const p2 = new J.RVec3(p2Coords[0], p2Coords[1], p2Coords[2]);
      const ax1Arr = config.worldAxis ?? config.axisA ?? [1, 0, 0];
      const ax2Arr = config.worldAxis ?? config.axisB ?? ax1Arr;
      const n1Arr = perpVector(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
      const n2Arr = perpVector(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
      const a1 = new J.Vec3(ax1Arr[0], ax1Arr[1], ax1Arr[2]);
      const a2 = new J.Vec3(ax2Arr[0], ax2Arr[1], ax2Arr[2]);
      const n1 = new J.Vec3(n1Arr[0], n1Arr[1], n1Arr[2]);
      const n2 = new J.Vec3(n2Arr[0], n2Arr[1], n2Arr[2]);
      ss.mPoint1 = p1;
      ss.mPoint2 = p2;
      ss.mSliderAxis1 = a1;
      ss.mSliderAxis2 = a2;
      ss.mNormalAxis1 = n1;
      ss.mNormalAxis2 = n2;
      if (config.enableLimit) {
        ss.mLimitsMin = config.lowerTranslation ?? -10;
        ss.mLimitsMax = config.upperTranslation ?? 10;
      }
      constraint = ss.Create(bodyA, bodyB);
      if (config.enableMotor) {
        const sc = J.castObject(constraint, J.SliderConstraint);
        sc.SetMotorState(J.EMotorState_Velocity);
        sc.SetTargetVelocity(config.motorSpeed ?? 0);
        if (config.maxMotorForce !== undefined) {
          const ms = sc.GetMotorSettings();
          ms.mMinForceLimit = -Math.abs(config.maxMotorForce);
          ms.mMaxForceLimit = Math.abs(config.maxMotorForce);
        }
      }
      J.destroy(p1);
      J.destroy(p2);
      J.destroy(a1);
      J.destroy(a2);
      J.destroy(n1);
      J.destroy(n2);
      J.destroy(ss);
      break;
    }
  }

  ctx.physicsSystem.AddConstraint(constraint);
  ctx.ownedConstraints.push(constraint);
  ctx.constraintsByJointId.set(jointId, constraint);
  return jointId;
}
