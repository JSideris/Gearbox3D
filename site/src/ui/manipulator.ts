import { BODY_TYPES } from "../../../typescript/src/constants.js";
import type {
  InteractionMode,
  PickResult,
} from "../renderer/viewport-renderer.js";
import { resolveBodyByStableId } from "../runner/body-inspector.js";
import type { ScenarioRunner } from "../runner/scenario-runner.js";

export type SpawnShapeKind = "box" | "sphere" | "capsule" | "cylinder";

export interface ManipulatorOptions {
  toolButtons: HTMLButtonElement[];
  strengthInput: HTMLInputElement | null;
  spawnShapeSelect: HTMLSelectElement | null;
  spawnNowBtn: HTMLButtonElement | null;
  getRunner: () => ScenarioRunner | null;
  onModeChanged: (mode: InteractionMode) => void;
  onSelectBody: (bodyId: number | null) => void;
  onActionMutated: (opts?: { resumeIfPaused?: boolean; flush?: boolean }) => void;
}

export class ViewportManipulator {
  private readonly toolButtons: HTMLButtonElement[];
  private readonly strengthInput: HTMLInputElement | null;
  private readonly spawnShapeSelect: HTMLSelectElement | null;
  private readonly spawnNowBtn: HTMLButtonElement | null;
  private readonly getRunner: () => ScenarioRunner | null;
  private readonly onModeChanged: (mode: InteractionMode) => void;
  private readonly onSelectBody: (bodyId: number | null) => void;
  private readonly onActionMutated: (opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }) => void;

  private mode: InteractionMode = "orbit";
  private isDragging = false;
  private spawnCounter = 0;

  constructor(options: ManipulatorOptions) {
    this.toolButtons = options.toolButtons;
    this.strengthInput = options.strengthInput;
    this.spawnShapeSelect = options.spawnShapeSelect;
    this.spawnNowBtn = options.spawnNowBtn;
    this.getRunner = options.getRunner;
    this.onModeChanged = options.onModeChanged;
    this.onSelectBody = options.onSelectBody;
    this.onActionMutated = options.onActionMutated;

    for (const btn of this.toolButtons) {
      btn.addEventListener("click", () => {
        const next = btn.dataset.tool as InteractionMode | undefined;
        if (next) this.setMode(next);
      });
    }

    this.spawnNowBtn?.addEventListener("click", () => {
      const jitter = ((this.spawnCounter++ % 5) - 2) * 0.45;
      this.spawnAt(jitter, 5.2, 0);
    });

    this.updateButtons();
  }

  getMode(): InteractionMode {
    return this.mode;
  }

  setMode(mode: InteractionMode): void {
    if (this.isDragging) {
      this.endDrag();
    }
    this.mode = mode;
    this.updateButtons();
    this.onModeChanged(mode);
  }

  private updateButtons(): void {
    for (const btn of this.toolButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.tool === this.mode));
    }
  }

  private getStrength(): number {
    const raw = Number(this.strengthInput?.value ?? 6);
    return Number.isFinite(raw) ? Math.max(0.5, Math.min(100, raw)) : 6;
  }

  private getSpawnShape(): SpawnShapeKind {
    const v = this.spawnShapeSelect?.value;
    if (v === "sphere" || v === "capsule" || v === "cylinder") return v;
    return "box";
  }

  spawnAt(x: number, y: number, z: number): void {
    const runner = this.getRunner();
    if (!runner) return;
    const shape = this.getSpawnShape();
    runner.enqueueAction({
      type: "spawnBody",
      payload: {
        shape,
        x,
        y: Math.max(0.6, y),
        z,
      },
    });
    runner.flushCurrentStepActions();
    this.onActionMutated({ flush: true });
  }

  handlePickBody(hit: PickResult): void {
    this.onSelectBody(hit.bodyId);
  }

  handleDragStart(hit: PickResult): boolean {
    const runner = this.getRunner();
    const world = runner?.getWorld();
    if (!runner || !world) return false;
    const body = resolveBodyByStableId(world, hit.bodyId);
    if (!body || body.type !== BODY_TYPES.DYNAMIC_OBJECT) {
      return false;
    }
    this.isDragging = true;
    this.onSelectBody(hit.bodyId);
    runner.enqueueAction({
      type: "dragStart",
      payload: {
        bodyId: hit.bodyId,
        worldPoint: [hit.point.x, hit.point.y, hit.point.z],
        frequencyHz: 4.5,
        dampingRatio: 0.9,
      },
    });
    runner.flushCurrentStepActions();
    this.onActionMutated({ resumeIfPaused: true, flush: true });
    return true;
  }

  handleDragMove(worldPoint: { x: number; y: number; z: number }): void {
    if (!this.isDragging) return;
    const runner = this.getRunner();
    if (!runner) return;
    runner.enqueueAction({
      type: "dragMove",
      payload: {
        worldPoint: [worldPoint.x, worldPoint.y, worldPoint.z],
      },
    });
    runner.flushCurrentStepActions();
  }

  endDrag(): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    const runner = this.getRunner();
    if (!runner) return;
    runner.enqueueAction({
      type: "dragEnd",
      payload: {},
    });
    runner.flushCurrentStepActions();
    this.onActionMutated({ flush: true });
  }

  handleCanvasClickPoint(
    worldPoint: { x: number; y: number; z: number },
    hit: PickResult | null,
  ): void {
    const runner = this.getRunner();
    const world = runner?.getWorld();
    if (!runner || !world) return;

    if (this.mode === "spawn") {
      this.spawnAt(worldPoint.x, Math.max(1.2, worldPoint.y + 0.8), worldPoint.z);
      return;
    }

    if (!hit) return;
    this.onSelectBody(hit.bodyId);

    const body = resolveBodyByStableId(world, hit.bodyId);
    if (!body || body.type !== BODY_TYPES.DYNAMIC_OBJECT) return;
    const strength = this.getStrength();

    if (this.mode === "impulse") {
      const px = hit.point.x - body.x;
      const py = hit.point.y - body.y;
      const pz = hit.point.z - body.z;
      runner.enqueueAction({
        type: "impulse",
        payload: {
          bodyId: hit.bodyId,
          jx: hit.direction.x * strength,
          jy: hit.direction.y * strength + strength * 0.25,
          jz: hit.direction.z * strength,
          px,
          py,
          pz,
        },
      });
      this.onActionMutated({ resumeIfPaused: true });
    } else if (this.mode === "torque") {
      runner.enqueueAction({
        type: "torque",
        payload: {
          bodyId: hit.bodyId,
          iax: 0,
          iay: strength * 0.6,
          iaz: 0,
        },
      });
      this.onActionMutated({ resumeIfPaused: true });
    }
  }
}
