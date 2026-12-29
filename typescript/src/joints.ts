import type { World } from "./world.js";
import type { Body } from "./Body.js";
import type { Vec3Like } from "./types.js";
import { JS_OVERHEAD } from "./MemoryEstimator.js";

/** Optional one-shot thresholds. Omitted quantities are never checked. */
export interface JointBreakLimits {
  /** Magnitude of mean reaction force (N). */
  maxForce?: number;
  /** Magnitude of mean reaction couple at the anchor (N·m). */
  maxTorque?: number;
  /** One solved interval's linear impulse (N·s). */
  maxImpulse?: number;
  /** One solved interval's angular impulse (N·m·s). */
  maxAngularImpulse?: number;
  /** Detach at the end of the step. Defaults to report only. */
  autoRemove?: boolean;
}

export type JointBreakMode = "force" | "torque" | "impulse" | "angularImpulse";

/** Copied event for the first exceeded limit, delivered after solving. */
export interface JointBreakEvent {
  step: number;
  /** External ID when assigned, otherwise internalJointId. */
  jointId: number;
  internalJointId: number;
  mode: JointBreakMode;
  measuredLoad: number;
  limit: number;
  /** Start and length of the sample in seconds, relative to the step. */
  timeOffset: number;
  duration: number;
  autoRemove: boolean;
}

export abstract class BaseJoint {
  _externalId: number | undefined;
  internalId: number;
  world: World;
  bodyA: Body;
  bodyB: Body;

  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    externalId?: number,
  ) {
    this.internalId = internalId;
    this.world = world;
    this.bodyA = bodyA;
    this.bodyB = bodyB;
    this._externalId = externalId;
    bodyA.joints.push(this as any);
    if (bodyB !== bodyA) bodyB.joints.push(this as any);
  }

  get id() {
    return this._externalId;
  }

  protected get cppJoint() {
    return this.world.world.getJoint(this.internalId);
  }

  /** Replace and rearm one-shot limits. Pass null to disable all limits. */
  setBreakLimits(limits: JointBreakLimits | null): void {
    if (!Object.is(this.world?.jointsByInternalId[this.internalId], this))
      throw new Error("Joint is no longer attached");
    const threshold = (n?: number) => {
      if (n === undefined) return -1;
      if (!Number.isFinite(n) || n < 0 || !Number.isFinite(Math.fround(n)))
        throw new RangeError(
          "Joint break limits must be finite nonnegative floats",
        );
      return n;
    };
    if (
      !this.cppJoint?.setBreakLimits(
        threshold(limits?.maxForce),
        threshold(limits?.maxTorque),
        threshold(limits?.maxImpulse),
        threshold(limits?.maxAngularImpulse),
        limits?.autoRemove === true,
      )
    )
      throw new Error("Failed to set joint break limits");
  }

  /** Includes both receivers. Filter by body before summing reactions. */
  getLoads() {
    return this.world
      .getLoads()
      .filter((row) => row.internalJointId === this.internalId);
  }

  getConnectedBodies(): Body[] {
    return this.bodyA === this.bodyB ? [this.bodyA] : [this.bodyA, this.bodyB];
  }

  /** Last step's mean world-space force on B, in N. Gear joints use joint1.bodyB. */
  getReactionForce(): Vec3Like {
    return (
      this.cppJoint?.getReactionForce(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  /** Last step's mean world-space couple at the same anchor, in N·m. */
  getReactionTorque(): Vec3Like {
    return (
      this.cppJoint?.getReactionTorque(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  getMemoryUsage(): number {
    return JS_OVERHEAD.OBJECT_BASE;
  }
}

export interface HingeServoOptions {
  targetAngle: number;
  maxSpeed: number;
  maxTorque: number;
  enabled?: boolean;
}

export interface SliderServoOptions {
  targetTranslation: number;
  maxSpeed: number;
  maxForce: number;
  enabled?: boolean;
}

abstract class MotorJoint extends BaseJoint {
  protected configureServo(
    target: number,
    maxSpeed: number,
    maxEffort: number,
    enabled = true,
  ) {
    if (
      ![target, maxSpeed, maxEffort].every((x) =>
        Number.isFinite(x) && Number.isFinite(Math.fround(x)),
      ) ||
      maxSpeed < 0 ||
      maxEffort < 0
    ) {
      throw new RangeError(
        "Servo inputs must be finite with nonnegative speed and effort limits",
      );
    }
    this.cppJoint?.setServo(target, maxSpeed, maxEffort, enabled);
  }

  /** Signed mechanical work in joules over the last world step. */
  getMotorWork(): number {
    return this.cppJoint?.getMotorWork() ?? 0;
  }

  /** True when the last solve reached full effort at rest with a nonzero speed request. */
  isMotorStalled(): boolean {
    return this.cppJoint?.isMotorStalled() ?? false;
  }
}

export class HingeJoint extends MotorJoint {
  /** Seek an unwrapped angle (rad), at most maxSpeed rad/s and maxTorque N·m. */
  setServo(options: HingeServoOptions) {
    this.configureServo(
      options.targetAngle,
      options.maxSpeed,
      options.maxTorque,
      options.enabled,
    );
  }

  limitEnabled = false;
  lowerLimit = 0;
  upperLimit = 0;

  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    public axisA: Vec3Like,
    public axisB: Vec3Like,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }

  setLimits(lowerAngle: number, upperAngle: number, enabled = true) {
    this.lowerLimit = lowerAngle;
    this.upperLimit = upperAngle;
    this.limitEnabled = enabled;
    this.cppJoint?.setLimits(lowerAngle, upperAngle, enabled);
  }

  setMotor(motorSpeed: number, maxMotorTorque: number, enabled = true) {
    this.cppJoint?.setMotor(motorSpeed, maxMotorTorque, enabled);
  }

  getMotorTorque(): Vec3Like {
    return (
      this.cppJoint?.getMotorTorque(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  getLimitTorque(): Vec3Like {
    return (
      this.cppJoint?.getLimitTorque(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  getJointAngle(): number {
    return this.cppJoint?.getJointAngle() ?? 0;
  }
}

/** Rigid six-axis constraint between two independently simulated bodies. */
export class FixedJoint extends BaseJoint {
  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }
}

export class BallSocketJoint extends BaseJoint {
  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }
}

export class DistanceJoint extends BaseJoint {
  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    private _length: number,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }

  get length() {
    return this.cppJoint?.getLength() ?? this._length;
  }
  set length(v: number) {
    this._length = v;
    this.cppJoint?.setLength(v);
  }
}

export class SpringJoint extends BaseJoint {
  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    private _length: number,
    private _frequencyHz: number,
    private _dampingRatio: number,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }

  get length() {
    return this.cppJoint?.getLength() ?? this._length;
  }
  set length(v: number) {
    this._length = v;
    this.cppJoint?.setLength(v);
  }
  get frequencyHz() {
    return this.cppJoint?.getFrequencyHz() ?? this._frequencyHz;
  }
  set frequencyHz(v: number) {
    this._frequencyHz = v;
    this.cppJoint?.setFrequencyHz(v);
  }
  get dampingRatio() {
    return this.cppJoint?.getDampingRatio() ?? this._dampingRatio;
  }
  set dampingRatio(v: number) {
    this._dampingRatio = v;
    this.cppJoint?.setDampingRatio(v);
  }
}

export class SliderJoint extends MotorJoint {
  /** Seek a translation (m), at most maxSpeed m/s and maxForce N. */
  setServo(options: SliderServoOptions) {
    this.configureServo(
      options.targetTranslation,
      options.maxSpeed,
      options.maxForce,
      options.enabled,
    );
  }

  limitEnabled = false;
  lowerLimit = 0;
  upperLimit = 0;

  constructor(
    internalId: number,
    world: World,
    bodyA: Body,
    bodyB: Body,
    public anchorA: Vec3Like,
    public anchorB: Vec3Like,
    public axisA: Vec3Like,
    externalId?: number,
  ) {
    super(internalId, world, bodyA, bodyB, externalId);
  }

  setLimits(
    lowerTranslation: number,
    upperTranslation: number,
    enabled = true,
  ) {
    this.lowerLimit = lowerTranslation;
    this.upperLimit = upperTranslation;
    this.limitEnabled = enabled;
    this.cppJoint?.setLimits(lowerTranslation, upperTranslation, enabled);
  }

  setMotor(motorSpeed: number, maxMotorForce: number, enabled = true) {
    this.cppJoint?.setMotor(motorSpeed, maxMotorForce, enabled);
  }

  getMotorForce(): Vec3Like {
    return (
      this.cppJoint?.getMotorForce(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  getLimitForce(): Vec3Like {
    return (
      this.cppJoint?.getLimitForce(this.world.lastStepInvDt) ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  getJointTranslation(): number {
    return this.cppJoint?.getJointTranslation() ?? 0;
  }
}

export class GearJoint extends BaseJoint {
  constructor(
    internalId: number,
    world: World,
    public joint1: HingeJoint | SliderJoint,
    public joint2: HingeJoint | SliderJoint,
    private _ratio: number,
    externalId?: number,
  ) {
    super(internalId, world, joint1.bodyA, joint2.bodyA, externalId);
    for (const body of [joint1.bodyB, joint2.bodyB]) {
      if (!body.joints.includes(this as any)) {
        body.joints.push(this as any);
      }
    }
  }

  override getConnectedBodies(): Body[] {
    const unique: Body[] = [];
    for (const body of [
      this.joint1.bodyA,
      this.joint1.bodyB,
      this.joint2.bodyA,
      this.joint2.bodyB,
    ]) {
      if (!unique.includes(body)) unique.push(body);
    }
    return unique;
  }

  get ratio() {
    return this.cppJoint?.getRatio() ?? this._ratio;
  }
  set ratio(v: number) {
    this._ratio = v;
    this.cppJoint?.setRatio(v);
  }
}
