import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { FixtureOptions } from "../../../typescript/src/types.js";
import type { ScenarioContext, StepInputAction, VisualHint } from "../scenarios/types.js";
import { resolveBodyByStableId } from "./body-inspector.js";

export interface DragLineState {
  from: [number, number, number];
  to: [number, number, number];
}

export interface ActionDispatchResult {
  handled: boolean;
  mutated: boolean;
  structural: boolean;
  removedBodyId?: number;
}

export interface ActionEnvironmentHooks {
  captureEvents: boolean;
  onGravityChanged(gx: number, gy: number, gz: number): void;
  onWaterChanged(
    water: {
      surfacePoint: { x: number; y: number; z: number };
      normal: { x: number; y: number; z: number };
      density: number;
      drag: boolean;
      velocity: { x: number; y: number; z: number };
    } | null,
  ): void;
  onAirChanged(density: number, velocity: [number, number, number]): void;
  onKrbChanged(enabled: boolean): void;
  onSolverIterationsChanged(velocity?: number, position?: number): void;
  getVisualHint(bodyId: number): VisualHint | undefined;
}

interface ActiveDragState {
  anchorBodyId: number;
  jointId: number;
  targetBodyId: number;
  localAnchorOnTarget: { x: number; y: number; z: number };
}

function finiteOr(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function wakeAllDynamic(ctx: ScenarioContext): void {
  ctx.world.iterateBodies((b) => {
    if (b.type === BODY_TYPES.DYNAMIC_OBJECT) {
      b.forceWakeUp();
    }
  });
}

function shapeEnumToVisual(shape: number): VisualHint["shape"] {
  switch (shape) {
    case SHAPES.SPHERE:
      return "sphere";
    case SHAPES.CAPSULE:
      return "capsule";
    case SHAPES.CYLINDER:
      return "cylinder";
    case SHAPES.PLANE:
      return "plane";
    case SHAPES.CONVEX_HULL:
      return "hull";
    case SHAPES.TRIANGLE_MESH:
      return "mesh";
    case SHAPES.HEIGHTFIELD:
      return "heightfield";
    default:
      return "box";
  }
}

export class ActionDispatcher {
  private nextSpawnId = 1000;
  private nextDragSeq = 1;
  private activeDrag: ActiveDragState | null = null;

  reset(): void {
    this.nextSpawnId = 1000;
    this.nextDragSeq = 1;
    this.activeDrag = null;
  }

  private allocateBodyId(ctx: ScenarioContext, requested?: number): number {
    if (
      requested !== undefined &&
      Number.isInteger(requested) &&
      requested >= 0 &&
      !ctx.world.getBodyById(requested)
    ) {
      if (requested >= this.nextSpawnId) {
        this.nextSpawnId = requested + 1;
      }
      return requested;
    }
    while (ctx.world.getBodyById(this.nextSpawnId)) {
      this.nextSpawnId++;
    }
    return this.nextSpawnId++;
  }

  getActiveDragLine(ctx: ScenarioContext | null): DragLineState | null {
    if (!ctx || !this.activeDrag) return null;
    const anchor = ctx.world.getBodyById(this.activeDrag.anchorBodyId);
    const target = resolveBodyByStableId(ctx.world, this.activeDrag.targetBodyId);
    if (!anchor || !target) return null;
    const worldTargetPt = target.localToWorld(this.activeDrag.localAnchorOnTarget);
    return {
      from: [anchor.x, anchor.y, anchor.z],
      to: [worldTargetPt.x, worldTargetPt.y, worldTargetPt.z],
    };
  }

  private cleanupDrag(ctx: ScenarioContext): boolean {
    if (!this.activeDrag) return false;
    const { anchorBodyId, jointId } = this.activeDrag;
    this.activeDrag = null;
    ctx.world.removeJoint(jointId);
    const anchor = ctx.world.getBodyById(anchorBodyId);
    if (anchor) {
      ctx.world.removeBody(anchor);
    }
    ctx.unregisterVisual(anchorBodyId);
    return true;
  }

  dispatch(
    ctx: ScenarioContext,
    action: StepInputAction,
    hooks: ActionEnvironmentHooks,
  ): ActionDispatchResult {
    const p = action.payload ?? {};

    switch (action.type) {
      case "impulse": {
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body || body.type !== BODY_TYPES.DYNAMIC_OBJECT) {
          return { handled: true, mutated: false, structural: false };
        }
        const hasImpulseVec =
          p.jx !== undefined || p.jy !== undefined || p.jz !== undefined;
        if (hasImpulseVec) {
          const jx = finiteOr(p.jx, 0);
          const jy = finiteOr(p.jy, 0);
          const jz = finiteOr(p.jz, 0);
          const px = finiteOr(p.px, 0);
          const py = finiteOr(p.py, 0);
          const pz = finiteOr(p.pz, 0);
          body.applyImpulse(jx, jy, jz, px, py, pz);
        } else {
          // Preserve Phase 1 vx/vy/vz velocity-delta compatibility
          const dvx = finiteOr(p.vx, 0);
          const dvy = finiteOr(p.vy, 0);
          const dvz = finiteOr(p.vz, 0);
          body.vx += dvx;
          body.vy += dvy;
          body.vz += dvz;
        }
        return { handled: true, mutated: true, structural: false };
      }

      case "torque": {
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body || body.type !== BODY_TYPES.DYNAMIC_OBJECT) {
          return { handled: true, mutated: false, structural: false };
        }
        const hasAngImpulse =
          p.iax !== undefined || p.iay !== undefined || p.iaz !== undefined;
        if (hasAngImpulse) {
          body.applyAngularImpulse(
            finiteOr(p.iax, 0),
            finiteOr(p.iay, 0),
            finiteOr(p.iaz, 0),
          );
        } else {
          body.applyTorque(
            finiteOr(p.tx, 0),
            finiteOr(p.ty, 0),
            finiteOr(p.tz, 0),
          );
        }
        return { handled: true, mutated: true, structural: false };
      }

      case "spawnBody": {
        const shapeName = String(p.shape ?? "box") as
          | "box"
          | "sphere"
          | "capsule"
          | "cylinder";
        const id = this.allocateBodyId(
          ctx,
          p.id !== undefined ? Number(p.id) : undefined,
        );
        const x = finiteOr(p.x, 0);
        const y = finiteOr(p.y, 4);
        const z = finiteOr(p.z, 0);
        const density = Math.max(0.01, finiteOr(p.density, 1.0));
        const restitution = Math.max(0, Math.min(1, finiteOr(p.restitution, 0.2)));
        const sFriction = Math.max(0, finiteOr(p.sFriction, 0.65));
        const kFriction = Math.max(0, finiteOr(p.kFriction, 0.55));
        const vx = finiteOr(p.vx, 0);
        const vy = finiteOr(p.vy, 0);
        const vz = finiteOr(p.vz, 0);
        const canSleep = p.canSleep !== undefined ? Boolean(p.canSleep) : true;
        const colorIndex =
          p.colorIndex !== undefined ? Math.trunc(Number(p.colorIndex)) : id % 3;
        const colorHex =
          p.colorHex !== undefined ? Number(p.colorHex) : undefined;

        let shapeCode: number = SHAPES.BOX;
        const bodyOpts: Record<string, unknown> = {
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y,
          z,
          vx,
          vy,
          vz,
          density,
          restitution,
          sFriction,
          kFriction,
          canSleep,
          wantsEvents: hooks.captureEvents,
        };
        let hint: VisualHint;

        if (shapeName === "sphere") {
          const radius = Math.max(0.05, finiteOr(p.radius, 0.5));
          shapeCode = SHAPES.SPHERE;
          bodyOpts.shape = shapeCode;
          bodyOpts.radius = radius;
          hint = { bodyId: id, shape: "sphere", radius, colorIndex, colorHex };
        } else if (shapeName === "capsule") {
          const radius = Math.max(0.05, finiteOr(p.radius, 0.35));
          const halfHeight = Math.max(0.05, finiteOr(p.halfHeight, 0.5));
          shapeCode = SHAPES.CAPSULE;
          bodyOpts.shape = shapeCode;
          bodyOpts.radius = radius;
          bodyOpts.halfHeight = halfHeight;
          hint = {
            bodyId: id,
            shape: "capsule",
            radius,
            halfHeight,
            colorIndex,
            colorHex,
          };
        } else if (shapeName === "cylinder") {
          const radius = Math.max(0.05, finiteOr(p.radius, 0.45));
          const halfHeight = Math.max(0.05, finiteOr(p.halfHeight, 0.55));
          shapeCode = SHAPES.CYLINDER;
          bodyOpts.shape = shapeCode;
          bodyOpts.radius = radius;
          bodyOpts.halfHeight = halfHeight;
          hint = {
            bodyId: id,
            shape: "cylinder",
            radius,
            halfHeight,
            colorIndex,
            colorHex,
          };
        } else {
          const width = Math.max(0.05, finiteOr(p.width, 1.0));
          const height = Math.max(0.05, finiteOr(p.height, 1.0));
          const depth = Math.max(0.05, finiteOr(p.depth, 1.0));
          shapeCode = SHAPES.BOX;
          bodyOpts.shape = shapeCode;
          bodyOpts.width = width;
          bodyOpts.height = height;
          bodyOpts.depth = depth;
          hint = {
            bodyId: id,
            shape: "box",
            size: [width, height, depth],
            colorIndex,
            colorHex,
          };
        }

        ctx.world.createBody(bodyOpts);
        ctx.registerVisual(hint);
        return { handled: true, mutated: true, structural: true };
      }

      case "removeBody": {
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body) {
          return { handled: true, mutated: false, structural: false };
        }
        if (this.activeDrag && this.activeDrag.targetBodyId === bodyId) {
          this.cleanupDrag(ctx);
        }
        ctx.world.removeBody(body);
        ctx.unregisterVisual(bodyId);
        return {
          handled: true,
          mutated: true,
          structural: true,
          removedBodyId: bodyId,
        };
      }

      case "duplicateBody": {
        const sourceId = Number(p.sourceBodyId);
        const source = resolveBodyByStableId(ctx.world, sourceId);
        if (!source) {
          return { handled: true, mutated: false, structural: false };
        }
        const offsetRaw = Array.isArray(p.offset) ? p.offset : [0.75, 0.75, 0];
        const ox = finiteOr(offsetRaw[0], 0.75);
        const oy = finiteOr(offsetRaw[1], 0.75);
        const oz = finiteOr(offsetRaw[2], 0);
        const newId = this.allocateBodyId(
          ctx,
          p.newBodyId !== undefined ? Number(p.newBodyId) : undefined,
        );

        const fixtureOpts: FixtureOptions[] = source.fixtures.map((f) => {
          const base: FixtureOptions = {
            shape: f.shape,
            localX: f.localX,
            localY: f.localY,
            localZ: f.localZ,
            localQx: f.localQx,
            localQy: f.localQy,
            localQz: f.localQz,
            localQw: f.localQw,
            restitution: f.restitution,
            sFriction: f.sFriction,
            kFriction: f.kFriction,
            density: f.density,
            categoryBits: f.categoryBits,
            maskBits: f.maskBits,
            isSensor: f.isSensor,
          };
          if (f.shape === SHAPES.BOX) {
            base.hx = f.hx;
            base.hy = f.hy;
            base.hz = f.hz;
          } else if (f.shape === SHAPES.SPHERE) {
            base.radius = f.radius;
          } else if (
            f.shape === SHAPES.CAPSULE ||
            f.shape === SHAPES.CYLINDER
          ) {
            base.radius = f.radius;
            base.halfHeight = f.halfHeight;
          } else if (f.shape === SHAPES.PLANE) {
            base.nx = f.nx;
            base.ny = f.ny;
            base.nz = f.nz;
          } else if (
            f.shape === SHAPES.CONVEX_HULL ||
            f.shape === SHAPES.TRIANGLE_MESH ||
            f.shape === SHAPES.HEIGHTFIELD
          ) {
            base.shapeHandle = f.shapeHandle;
          }
          return base;
        });

        ctx.world.createBody({
          id: newId,
          type: source.type,
          x: source.x + ox,
          y: source.y + oy,
          z: source.z + oz,
          qx: source.qx,
          qy: source.qy,
          qz: source.qz,
          qw: source.qw,
          linearDamping: source.linearDamping,
          angularDamping: source.angularDamping,
          canSleep: source.canSleep,
          sleepTimeRequired: source.sleepTimeRequired,
          wantsEvents: hooks.captureEvents || source.wantsEvents,
          fixtures: fixtureOpts,
        });

        const srcHint = hooks.getVisualHint(sourceId);
        if (srcHint) {
          ctx.registerVisual({
            ...srcHint,
            bodyId: newId,
            instanceGroup: undefined,
          });
        } else if (source.fixtures.length > 1) {
          ctx.registerVisual({
            bodyId: newId,
            shape: "compound",
            colorIndex: newId % 3,
          });
        } else if (source.fixtures[0]) {
          const f0 = source.fixtures[0];
          ctx.registerVisual({
            bodyId: newId,
            shape: shapeEnumToVisual(f0.shape),
            size:
              f0.shape === SHAPES.BOX
                ? [f0.hx * 2, f0.hy * 2, f0.hz * 2]
                : undefined,
            radius:
              f0.shape === SHAPES.SPHERE ||
              f0.shape === SHAPES.CAPSULE ||
              f0.shape === SHAPES.CYLINDER
                ? f0.radius
                : undefined,
            halfHeight:
              f0.shape === SHAPES.CAPSULE || f0.shape === SHAPES.CYLINDER
                ? f0.halfHeight
                : undefined,
            colorIndex: newId % 3,
          });
        }

        return { handled: true, mutated: true, structural: true };
      }

      case "dragStart": {
        this.cleanupDrag(ctx);
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body || body.type !== BODY_TYPES.DYNAMIC_OBJECT) {
          return { handled: true, mutated: false, structural: false };
        }
        const wpRaw = Array.isArray(p.worldPoint)
          ? p.worldPoint
          : [body.x, body.y, body.z];
        const wx = finiteOr(wpRaw[0], body.x);
        const wy = finiteOr(wpRaw[1], body.y);
        const wz = finiteOr(wpRaw[2], body.z);
        const frequencyHz = Math.max(0.2, finiteOr(p.frequencyHz, 4.5));
        const dampingRatio = Math.max(0.05, finiteOr(p.dampingRatio, 0.9));

        const seq = this.nextDragSeq++;
        const anchorBodyId = 900000 + seq;
        const jointId = 900000 + seq;

        const anchor = ctx.world.createBody({
          id: anchorBodyId,
          type: BODY_TYPES.FIXED_OBJECT,
          x: wx,
          y: wy,
          z: wz,
          shape: SHAPES.SPHERE,
          radius: 0.08,
          isSensor: true,
          categoryBits: 0,
          maskBits: 0,
        });
        ctx.registerVisual({
          bodyId: anchorBodyId,
          shape: "sphere",
          radius: 0.08,
          hiddenInShowcase: true,
        });

        const worldAnchor = { x: wx, y: wy, z: wz };
        const localAnchorOnTarget = body.worldToLocal(worldAnchor);
        ctx.world.createSpringJoint(anchor, body, {
          id: jointId,
          worldAnchor,
          length: 0,
          frequencyHz,
          dampingRatio,
        });
        body.forceWakeUp();

        this.activeDrag = {
          anchorBodyId,
          jointId,
          targetBodyId: bodyId,
          localAnchorOnTarget,
        };
        return { handled: true, mutated: true, structural: true };
      }

      case "dragMove": {
        if (!this.activeDrag) {
          return { handled: true, mutated: false, structural: false };
        }
        const anchor = ctx.world.getBodyById(this.activeDrag.anchorBodyId);
        const target = resolveBodyByStableId(
          ctx.world,
          this.activeDrag.targetBodyId,
        );
        if (!anchor || !target) {
          this.cleanupDrag(ctx);
          return { handled: true, mutated: false, structural: true };
        }
        const wpRaw = Array.isArray(p.worldPoint)
          ? p.worldPoint
          : [anchor.x, anchor.y, anchor.z];
        anchor.x = finiteOr(wpRaw[0], anchor.x);
        anchor.y = finiteOr(wpRaw[1], anchor.y);
        anchor.z = finiteOr(wpRaw[2], anchor.z);
        target.forceWakeUp();
        return { handled: true, mutated: true, structural: false };
      }

      case "dragEnd": {
        const cleaned = this.cleanupDrag(ctx);
        return { handled: true, mutated: cleaned, structural: cleaned };
      }

      case "setGravity": {
        let gx = 0;
        let gy = -9.81;
        let gz = 0;
        if (
          p.x !== undefined ||
          p.y !== undefined ||
          p.z !== undefined
        ) {
          gx = finiteOr(p.x, 0);
          gy = finiteOr(p.y, -9.81);
          gz = finiteOr(p.z, 0);
        } else if (p.enabled !== undefined) {
          const baseG = finiteOr(ctx.params.gravity, -9.81);
          gy = Boolean(p.enabled) ? baseG : 0;
        }
        ctx.world.setGravity(gx, gy, gz);
        ctx.setMeta("gravityY", gy);
        wakeAllDynamic(ctx);
        hooks.onGravityChanged(gx, gy, gz);
        return { handled: true, mutated: true, structural: false };
      }

      case "setMaterial": {
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body || body.fixtures.length === 0) {
          return { handled: true, mutated: false, structural: false };
        }
        const targetFixtures =
          p.fixtureIndex !== undefined
            ? [body.fixtures[Number(p.fixtureIndex)]].filter(Boolean)
            : body.fixtures;
        let densityChanged = false;
        for (const f of targetFixtures) {
          if (p.restitution !== undefined) {
            f.restitution = Math.max(0, Math.min(1, finiteOr(p.restitution, f.restitution)));
          }
          if (p.sFriction !== undefined) {
            f.sFriction = Math.max(0, finiteOr(p.sFriction, f.sFriction));
          }
          if (p.kFriction !== undefined) {
            f.kFriction = Math.max(0, finiteOr(p.kFriction, f.kFriction));
          }
          if (p.density !== undefined) {
            f.density = Math.max(0.001, finiteOr(p.density, f.density));
            densityChanged = true;
          }
        }
        if (densityChanged) {
          body.recomputeMassProperties();
        }
        body.forceWakeUp();
        return { handled: true, mutated: true, structural: false };
      }

      case "setFilter": {
        const bodyId = Number(p.bodyId);
        const body = resolveBodyByStableId(ctx.world, bodyId);
        if (!body || body.fixtures.length === 0) {
          return { handled: true, mutated: false, structural: false };
        }
        const targetFixtures =
          p.fixtureIndex !== undefined
            ? [body.fixtures[Number(p.fixtureIndex)]].filter(Boolean)
            : body.fixtures;
        let sensorChanged = false;
        for (const f of targetFixtures) {
          if (p.categoryBits !== undefined) {
            f.categoryBits = Number(p.categoryBits) >>> 0;
          }
          if (p.maskBits !== undefined) {
            f.maskBits = Number(p.maskBits) >>> 0;
          }
          if (p.isSensor !== undefined) {
            const nextSensor = Boolean(p.isSensor);
            if (f.isSensor !== nextSensor) sensorChanged = true;
            f.isSensor = nextSensor;
          }
        }
        body.forceWakeUp();
        return { handled: true, mutated: true, structural: sensorChanged };
      }

      case "updateJoint": {
        const jointId = Number(p.jointId);
        const joint =
          ctx.world.getJointById(jointId) ??
          ctx.world.jointsByInternalId[jointId];
        if (!joint) {
          return { handled: true, mutated: false, structural: false };
        }
        const anyJ = joint as any;
        if ("frequencyHz" in anyJ && "dampingRatio" in anyJ) {
          if (p.length !== undefined) {
            anyJ.length = Math.max(0, finiteOr(p.length, anyJ.length));
          }
          if (p.frequencyHz !== undefined) {
            anyJ.frequencyHz = Math.max(
              0,
              finiteOr(p.frequencyHz, anyJ.frequencyHz),
            );
          }
          if (p.dampingRatio !== undefined) {
            anyJ.dampingRatio = Math.max(
              0,
              finiteOr(p.dampingRatio, anyJ.dampingRatio),
            );
          }
        } else if ("length" in anyJ) {
          if (p.length !== undefined) {
            anyJ.length = Math.max(0, finiteOr(p.length, anyJ.length));
          }
        } else if (typeof anyJ.getJointAngle === "function") {
          if (
            p.lowerLimit !== undefined ||
            p.upperLimit !== undefined ||
            p.enableLimit !== undefined
          ) {
            anyJ.setLimits(
              finiteOr(p.lowerLimit, -Math.PI),
              finiteOr(p.upperLimit, Math.PI),
              p.enableLimit !== undefined ? Boolean(p.enableLimit) : true,
            );
          }
          if (
            p.motorSpeed !== undefined ||
            p.maxEffort !== undefined ||
            p.enableMotor !== undefined
          ) {
            anyJ.setMotor(
              finiteOr(p.motorSpeed, 0),
              Math.max(0, finiteOr(p.maxEffort, 40)),
              p.enableMotor !== undefined ? Boolean(p.enableMotor) : true,
            );
          }
        } else if (typeof anyJ.getJointTranslation === "function") {
          if (
            p.lowerLimit !== undefined ||
            p.upperLimit !== undefined ||
            p.enableLimit !== undefined
          ) {
            anyJ.setLimits(
              finiteOr(p.lowerLimit, -2),
              finiteOr(p.upperLimit, 2),
              p.enableLimit !== undefined ? Boolean(p.enableLimit) : true,
            );
          }
          if (
            p.motorSpeed !== undefined ||
            p.maxEffort !== undefined ||
            p.enableMotor !== undefined
          ) {
            anyJ.setMotor(
              finiteOr(p.motorSpeed, 0),
              Math.max(0, finiteOr(p.maxEffort, 40)),
              p.enableMotor !== undefined ? Boolean(p.enableMotor) : true,
            );
          }
        } else if ("ratio" in anyJ || ("joint1" in anyJ && "joint2" in anyJ)) {
          if (p.ratio !== undefined) {
            anyJ.ratio = finiteOr(p.ratio, anyJ.ratio);
          }
        }
        for (const b of joint.getConnectedBodies()) {
          if (b.type === BODY_TYPES.DYNAMIC_OBJECT) b.forceWakeUp();
        }
        return { handled: true, mutated: true, structural: false };
      }

      case "removeJoint": {
        const jointId = Number(p.jointId);
        const joint =
          ctx.world.getJointById(jointId) ??
          ctx.world.jointsByInternalId[jointId];
        if (!joint) {
          return { handled: true, mutated: false, structural: false };
        }
        const connected = joint.getConnectedBodies();
        ctx.world.removeJoint(jointId);
        for (const b of connected) {
          if (b.type === BODY_TYPES.DYNAMIC_OBJECT) b.forceWakeUp();
        }
        return { handled: true, mutated: true, structural: true };
      }

      case "setWater": {
        const surfaceY = finiteOr(p.surfaceY, 2.0);
        const nArr = Array.isArray(p.normal) ? p.normal : [0, 1, 0];
        const vArr = Array.isArray(p.velocity) ? p.velocity : [0, 0, 0];
        const density = Math.max(0, finiteOr(p.density, 1000));
        const drag = p.drag !== undefined ? Boolean(p.drag) : true;
        const water = {
          surfacePoint: { x: 0, y: surfaceY, z: 0 },
          normal: {
            x: finiteOr(nArr[0], 0),
            y: finiteOr(nArr[1], 1),
            z: finiteOr(nArr[2], 0),
          },
          density,
          drag,
          velocity: {
            x: finiteOr(vArr[0], 0),
            y: finiteOr(vArr[1], 0),
            z: finiteOr(vArr[2], 0),
          },
        };
        ctx.world.setWater(water);
        ctx.setMeta("water", water);
        wakeAllDynamic(ctx);
        hooks.onWaterChanged(water);
        return { handled: true, mutated: true, structural: true };
      }

      case "clearWater": {
        ctx.world.clearWater();
        ctx.setMeta("water", null);
        wakeAllDynamic(ctx);
        hooks.onWaterChanged(null);
        return { handled: true, mutated: true, structural: true };
      }

      case "setAir": {
        const density = Math.max(0, finiteOr(p.density, 1.225));
        const vArr = Array.isArray(p.velocity) ? p.velocity : [0, 0, 0];
        const vel: [number, number, number] = [
          finiteOr(vArr[0], 0),
          finiteOr(vArr[1], 0),
          finiteOr(vArr[2], 0),
        ];
        ctx.world.setAir({
          density,
          velocity: { x: vel[0], y: vel[1], z: vel[2] },
        });
        ctx.setMeta("air", { density, velocity: vel });
        hooks.onAirChanged(density, vel);
        return { handled: true, mutated: true, structural: false };
      }

      case "setKrb": {
        const enabled = Boolean(p.enabled);
        ctx.world.setHasKrb(enabled);
        ctx.setMeta("hasKrb", enabled);
        hooks.onKrbChanged(enabled);
        return { handled: true, mutated: true, structural: false };
      }

      case "setSolverIterations": {
        const vel =
          p.velocityIterations !== undefined
            ? Math.max(1, Math.round(finiteOr(p.velocityIterations, 10)))
            : undefined;
        const pos =
          p.positionIterations !== undefined
            ? Math.max(0, Math.round(finiteOr(p.positionIterations, 4)))
            : undefined;
        if (vel !== undefined) ctx.world.setVelocityIterations(vel);
        if (pos !== undefined) ctx.world.setPositionIterations(pos);
        hooks.onSolverIterationsChanged(vel, pos);
        return { handled: true, mutated: true, structural: false };
      }

      case "wakeBody": {
        const body = resolveBodyByStableId(ctx.world, Number(p.bodyId));
        if (!body) return { handled: true, mutated: false, structural: false };
        body.forceWakeUp();
        return { handled: true, mutated: true, structural: false };
      }

      case "sleepBody": {
        const body = resolveBodyByStableId(ctx.world, Number(p.bodyId));
        if (!body) return { handled: true, mutated: false, structural: false };
        body.sleep();
        return { handled: true, mutated: true, structural: false };
      }

      default:
        return { handled: false, mutated: false, structural: false };
    }
  }
}
