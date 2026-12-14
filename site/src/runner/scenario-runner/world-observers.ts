import type { FlatWater } from "../../../../typescript/src/Buoyancy.js";
import { BODY_TYPES } from "../../../../typescript/src/constants.js";
import type { World } from "../../../../typescript/src/world.js";
import type { ScenarioContext } from "../../scenarios/types.js";
import type { ActionEnvironmentHooks } from "../action-dispatcher.js";

export interface PhysicsEventRecord {
  step: number;
  simTimeSec: number;
  type: "collisionStart" | "collisionEnd" | "sleep" | "wake";
  bodyIdA: number;
  bodyIdB?: number;
  fixtureIdA?: number;
  fixtureIdB?: number;
  impulse?: number;
}

export interface EnvironmentState {
  gravity: [number, number, number];
  hasKrb: boolean;
  velocityIterations: number;
  positionIterations: number;
  water: FlatWater | null;
  air: {
    density: number;
    velocity: [number, number, number];
  };
}

export interface EventWiringOptions {
  maxEvents?: number;
  getCurrentStep: () => number;
  getDt: () => number;
}

export class WorldObservers {
  private events: PhysicsEventRecord[] = [];
  private activeContactSets = new Map<number, Set<number>>();
  private environmentState: EnvironmentState = {
    gravity: [0, -9.81, 0],
    hasKrb: true,
    velocityIterations: 10,
    positionIterations: 4,
    water: null,
    air: { density: 0, velocity: [0, 0, 0] },
  };

  resetEventsAndContacts(): void {
    this.events = [];
    this.activeContactSets.clear();
  }

  clearContacts(): void {
    this.activeContactSets.clear();
  }

  syncEnvironmentFromSetup(world: World, ctx: ScenarioContext): void {
    const p = ctx.params;
    const gyMeta = ctx.getMeta<number>("gravityY");
    const gy =
      gyMeta !== undefined
        ? gyMeta
        : p.gravity !== undefined
          ? Number(p.gravity)
          : p.gravityEnabled === false
            ? 0
            : -9.81;
    const hasKrbMeta = ctx.getMeta<boolean>("hasKrb");
    const hasKrb =
      hasKrbMeta !== undefined
        ? hasKrbMeta
        : p.hasKrb !== undefined
          ? Boolean(p.hasKrb)
          : true;
    const velItersMeta = ctx.getMeta<number>("velocityIterations");
    const velIters =
      velItersMeta !== undefined
        ? Math.round(velItersMeta)
        : p.velocityIterations !== undefined
          ? Math.round(Number(p.velocityIterations))
          : 10;
    const posItersMeta = ctx.getMeta<number>("positionIterations");
    const posIters =
      posItersMeta !== undefined
        ? Math.round(posItersMeta)
        : p.positionIterations !== undefined
          ? Math.round(Number(p.positionIterations))
          : 4;
    const airMeta = ctx.getMeta<{
      density: number;
      velocity: [number, number, number];
    }>("air");
    const airDensity =
      airMeta?.density ??
      (p.airDensity !== undefined ? Number(p.airDensity) : 0);
    const airVel: [number, number, number] = airMeta?.velocity ?? [
      p.windX !== undefined ? Number(p.windX) : 0,
      p.windY !== undefined ? Number(p.windY) : 0,
      p.windZ !== undefined ? Number(p.windZ) : 0,
    ];

    this.environmentState = {
      gravity: [0, gy, 0],
      hasKrb,
      velocityIterations: velIters,
      positionIterations: posIters,
      water: world.waterPlane
        ? {
            surfacePoint: { ...world.waterPlane.surfacePoint },
            normal: world.waterPlane.normal
              ? { ...world.waterPlane.normal }
              : { x: 0, y: 1, z: 0 },
            density: world.waterPlane.density ?? 1000,
            drag: world.waterPlane.drag ?? false,
            velocity: world.waterPlane.velocity
              ? { ...world.waterPlane.velocity }
              : { x: 0, y: 0, z: 0 },
          }
        : null,
      air: {
        density: airDensity,
        velocity: airVel,
      },
    };
  }

  wireEventHandlers(world: World, opts: EventWiringOptions): void {
    const maxEvents = opts.maxEvents ?? 500;
    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.DYNAMIC_OBJECT) {
        b.wantsEvents = true;
      }
    });

    const pushEvent = (ev: PhysicsEventRecord) => {
      if (this.events.length >= maxEvents) {
        this.events.shift();
      }
      this.events.push(ev);
    };

    const addContact = (a: number, b: number) => {
      let setA = this.activeContactSets.get(a);
      if (!setA) {
        setA = new Set();
        this.activeContactSets.set(a, setA);
      }
      setA.add(b);
      let setB = this.activeContactSets.get(b);
      if (!setB) {
        setB = new Set();
        this.activeContactSets.set(b, setB);
      }
      setB.add(a);
    };

    const removeContact = (a: number, b: number) => {
      this.activeContactSets.get(a)?.delete(b);
      this.activeContactSets.get(b)?.delete(a);
    };

    world.onCollisionStart = (idA, idB, fixtureIdA, fixtureIdB, impulse) => {
      const a = idA ?? -1;
      if (idA !== undefined && idB !== undefined) {
        addContact(idA, idB);
      }
      const nextStep = opts.getCurrentStep() + 1;
      pushEvent({
        step: nextStep,
        simTimeSec: nextStep * opts.getDt(),
        type: "collisionStart",
        bodyIdA: a,
        bodyIdB: idB,
        fixtureIdA,
        fixtureIdB,
        impulse,
      });
    };

    world.onCollisionEnd = (idA, idB, fixtureIdA, fixtureIdB) => {
      if (idA !== undefined && idB !== undefined) {
        removeContact(idA, idB);
      }
      const nextStep = opts.getCurrentStep() + 1;
      pushEvent({
        step: nextStep,
        simTimeSec: nextStep * opts.getDt(),
        type: "collisionEnd",
        bodyIdA: idA ?? -1,
        bodyIdB: idB,
        fixtureIdA,
        fixtureIdB,
      });
    };

    world.onSleep = (idA) => {
      const nextStep = opts.getCurrentStep() + 1;
      pushEvent({
        step: nextStep,
        simTimeSec: nextStep * opts.getDt(),
        type: "sleep",
        bodyIdA: idA ?? -1,
      });
    };

    world.onWake = (idA) => {
      const nextStep = opts.getCurrentStep() + 1;
      pushEvent({
        step: nextStep,
        simTimeSec: nextStep * opts.getDt(),
        type: "wake",
        bodyIdA: idA ?? -1,
      });
    };
  }

  pruneContactBody(bodyId: number): void {
    const partners = this.activeContactSets.get(bodyId);
    if (partners) {
      for (const other of partners) {
        this.activeContactSets.get(other)?.delete(bodyId);
      }
      this.activeContactSets.delete(bodyId);
    }
  }

  setGravity(gx: number, gy: number, gz: number): void {
    this.environmentState.gravity = [gx, gy, gz];
  }

  setWater(water: FlatWater | null): void {
    this.environmentState.water = water;
  }

  setAir(density: number, velocity: [number, number, number]): void {
    this.environmentState.air = { density, velocity };
  }

  setKrb(enabled: boolean): void {
    this.environmentState.hasKrb = enabled;
  }

  setSolverIterations(vel?: number, pos?: number): void {
    if (vel !== undefined) this.environmentState.velocityIterations = vel;
    if (pos !== undefined) this.environmentState.positionIterations = pos;
  }

  createActionEnvironmentHooks(): Omit<
    ActionEnvironmentHooks,
    "captureEvents" | "getVisualHint"
  > {
    return {
      onGravityChanged: (gx, gy, gz) => this.setGravity(gx, gy, gz),
      onWaterChanged: (water) => this.setWater(water),
      onAirChanged: (density, velocity) => this.setAir(density, velocity),
      onKrbChanged: (enabled) => this.setKrb(enabled),
      onSolverIterationsChanged: (vel, pos) =>
        this.setSolverIterations(vel, pos),
    };
  }

  getGravity(): [number, number, number] {
    return this.environmentState.gravity;
  }

  getEvents(): PhysicsEventRecord[] {
    return this.events.map((e) => ({ ...e }));
  }

  getRecentEvents(limit: number): PhysicsEventRecord[] {
    return this.events.slice(Math.max(0, this.events.length - limit));
  }

  getActiveContactPartners(): ReadonlyMap<number, number[]> {
    const out = new Map<number, number[]>();
    for (const [id, set] of this.activeContactSets.entries()) {
      if (set.size > 0) {
        out.set(id, Array.from(set).sort((a, b) => a - b));
      }
    }
    return out;
  }

  getEnvironmentState(): EnvironmentState {
    const w = this.environmentState.water;
    return {
      gravity: [...this.environmentState.gravity],
      hasKrb: this.environmentState.hasKrb,
      velocityIterations: this.environmentState.velocityIterations,
      positionIterations: this.environmentState.positionIterations,
      water: w
        ? {
            surfacePoint: { ...w.surfacePoint },
            normal: w.normal ? { ...w.normal } : { x: 0, y: 1, z: 0 },
            density: w.density,
            drag: w.drag,
            velocity: w.velocity ? { ...w.velocity } : { x: 0, y: 0, z: 0 },
          }
        : null,
      air: {
        density: this.environmentState.air.density,
        velocity: [...this.environmentState.air.velocity],
      },
    };
  }
}
