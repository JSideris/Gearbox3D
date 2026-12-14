import type { Gearbox3D } from "../../../typescript/src/engine.js";

export interface GearboxSiteTestHook {
  readonly scenarioId: string;
  readonly presetId: string;
  readonly seed: number;
  getStep(): number;
  stepTo(targetStep: number): {
    step: number;
    measurements: Record<string, number>;
    invariants: Array<{
      id: string;
      label: string;
      passed: boolean;
      step: number;
      observed: number;
      expected: string;
      unit?: string;
      bodyId?: number;
      message?: string;
    }>;
    bodies: Array<{
      id: number | undefined;
      internalId: number;
      x: number;
      y: number;
      z: number;
      qx: number;
      qy: number;
      qz: number;
      qw: number;
      vx: number;
      vy: number;
      vz: number;
    }>;
  };
  setMode(mode: "showcase" | "interactive" | "debug"): void;
  getMode(): "showcase" | "interactive" | "debug";
  selectScenario(id: string): void;
  getCsv(): string;
  getTelemetrySummary(): {
    sampleCount: number;
    physicsMedianMs: number;
    physicsP95Ms: number;
    physicsMeanMs: number;
    renderMedianMs: number;
    renderMeanMs: number;
    fps: number;
    wasmHeapBytes: number;
    worldEstimatedBytes: number;
  };
  getResourceCounts(): {
    geometries: number;
    materials: number;
    textures: number;
    listeners: number;
    observers: number;
  };
  dispose(): void;
  // Additive Phase 2 inspection & workbench hooks
  listScenarioIds?(): string[];
  inspectBody?(bodyId: number): unknown;
  getActions?(): Array<{ step: number; type: string; payload: Record<string, unknown> }>;
  getEvents?(): Array<{
    step: number;
    simTimeSec: number;
    type: string;
    bodyIdA: number;
    bodyIdB?: number;
    impulse?: number;
  }>;
  selectBody?(bodyId: number | null): void;
  getSelectedBodyId?(): number | null;
  isReferenceValid?(): boolean;
  // Additive Phase 3 regression, rewind, repro & diagnostics hooks
  exportReproReport?(): unknown;
  buildReproUrl?(): {
    url: string;
    token: string;
    tooLarge: boolean;
    byteLength: number;
  };
  importReproReport?(report: unknown): unknown;
  getReproVerification?(): unknown;
  setPauseOnFailure?(enabled: boolean): void;
  getFirstFailure?(): unknown;
  rewindTo?(step: number): boolean;
  getRewindState?(): {
    active: boolean;
    rewindStep: number | null;
    range: { minStep: number; maxStep: number; count: number };
  };
  resumeFromRewind?(): void;
  setDiagnosticsEnabled?(enabled: boolean): void;
  getDiagnosticsSnapshot?(): unknown;
  enqueueAction?(action: {
    step?: number;
    type: string;
    payload: Record<string, unknown>;
  }): unknown;
}

declare global {
  interface Window {
    gearbox3d?: Gearbox3D;
    gearbox3dStandalone?: unknown;
    __gearboxSiteTest?: GearboxSiteTestHook;
  }
}
