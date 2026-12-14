import type {
  DiagnosticAeroVector,
  DiagnosticBuoyancyEntry,
  DiagnosticBvhNode,
  DiagnosticContactPoint,
  DiagnosticInertiaAxes,
  DiagnosticIslandEntry,
} from "../../../typescript/src/types.js";
import type { World } from "../../../typescript/src/world.js";
import type { InvariantResult } from "../scenarios/types.js";

export interface DiagnosticSnapshot {
  contacts: DiagnosticContactPoint[];
  islands: DiagnosticIslandEntry[];
  bvhNodes: DiagnosticBvhNode[];
  inertiaAxes: DiagnosticInertiaAxes[];
  aerodynamics: DiagnosticAeroVector[];
  buoyancy: DiagnosticBuoyancyEntry[];
}

export interface RewindFrame {
  step: number;
  simTimeSec: number;
  bodyIds: Int32Array;
  poses: Float32Array;
  sleepingFlags: Uint8Array;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  diagnostics?: DiagnosticSnapshot | null;
}

const MAX_CAPTURED_CONTACTS_PER_FRAME = 128;
const MAX_CAPTURED_BVH_NODES_PER_FRAME = 256;

export function captureRewindFrame(
  world: World,
  step: number,
  simTimeSec: number,
  measurements: Record<string, number>,
  invariants: InvariantResult[],
  diagnostics?: DiagnosticSnapshot | null,
): RewindFrame {
  const count = world.getBodyCount();
  const bodyIds = new Int32Array(count);
  const poses = new Float32Array(count * 7);
  const sleepingFlags = new Uint8Array(count);

  let idx = 0;
  world.iterateBodies((b) => {
    if (idx >= count) return;
    bodyIds[idx] = b.id ?? b.internalId;
    const base = idx * 7;
    poses[base + 0] = b.x;
    poses[base + 1] = b.y;
    poses[base + 2] = b.z;
    poses[base + 3] = b.qx;
    poses[base + 4] = b.qy;
    poses[base + 5] = b.qz;
    poses[base + 6] = b.qw;
    sleepingFlags[idx] = b.isSleeping ? 1 : 0;
    idx++;
  });

  let cappedDiag: DiagnosticSnapshot | null = null;
  if (diagnostics) {
    cappedDiag = {
      contacts:
        diagnostics.contacts.length > MAX_CAPTURED_CONTACTS_PER_FRAME
          ? diagnostics.contacts.slice(0, MAX_CAPTURED_CONTACTS_PER_FRAME)
          : diagnostics.contacts,
      islands: diagnostics.islands,
      bvhNodes:
        diagnostics.bvhNodes.length > MAX_CAPTURED_BVH_NODES_PER_FRAME
          ? diagnostics.bvhNodes.slice(0, MAX_CAPTURED_BVH_NODES_PER_FRAME)
          : diagnostics.bvhNodes,
      inertiaAxes: diagnostics.inertiaAxes,
      aerodynamics: diagnostics.aerodynamics,
      buoyancy: diagnostics.buoyancy,
    };
  }

  return {
    step,
    simTimeSec,
    bodyIds: idx === count ? bodyIds : bodyIds.subarray(0, idx),
    poses: idx === count ? poses : poses.subarray(0, idx * 7),
    sleepingFlags:
      idx === count ? sleepingFlags : sleepingFlags.subarray(0, idx),
    measurements: { ...measurements },
    invariants: invariants.map((inv) => ({ ...inv })),
    diagnostics: cappedDiag,
  };
}

export class RewindRingBuffer {
  private readonly capacity: number;
  private readonly slots: Array<RewindFrame | undefined>;
  private readonly stepIndex = new Map<number, number>();
  private head = 0;
  private count = 0;

  constructor(capacity = 600) {
    this.capacity = Math.max(0, Math.trunc(capacity));
    this.slots = new Array(this.capacity);
  }

  getCapacity(): number {
    return this.capacity;
  }

  push(frame: RewindFrame): void {
    if (this.capacity <= 0) return;

    const existing = this.slots[this.head];
    if (existing !== undefined) {
      if (this.stepIndex.get(existing.step) === this.head) {
        this.stepIndex.delete(existing.step);
      }
    }

    this.slots[this.head] = frame;
    this.stepIndex.set(frame.step, this.head);

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  getByStep(step: number): RewindFrame | undefined {
    const slot = this.stepIndex.get(step);
    if (slot === undefined) return undefined;
    const frame = this.slots[slot];
    return frame && frame.step === step ? frame : undefined;
  }

  getLatest(): RewindFrame | undefined {
    if (this.count === 0) return undefined;
    const latestIdx = (this.head - 1 + this.capacity) % this.capacity;
    return this.slots[latestIdx];
  }

  getRange(): { minStep: number; maxStep: number; count: number } {
    if (this.count === 0) {
      return { minStep: 0, maxStep: 0, count: 0 };
    }
    const oldestIdx =
      this.count < this.capacity ? 0 : this.head % this.capacity;
    const latestIdx = (this.head - 1 + this.capacity) % this.capacity;
    const oldest = this.slots[oldestIdx];
    const latest = this.slots[latestIdx];
    return {
      minStep: oldest?.step ?? 0,
      maxStep: latest?.step ?? 0,
      count: this.count,
    };
  }

  clear(): void {
    this.slots.fill(undefined);
    this.stepIndex.clear();
    this.head = 0;
    this.count = 0;
  }
}
