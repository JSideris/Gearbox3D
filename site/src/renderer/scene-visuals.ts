import type { World } from "../../../typescript/src/world.js";
import type { DragLineState } from "../runner/action-dispatcher.js";
import type {
  DiagnosticSnapshot,
  RewindFrame,
} from "../runner/rewind-buffer.js";
import type { VisualHint } from "../scenarios/types.js";
import type {
  QueryVisuals,
  ViewportOverlays,
  ViewportThreeModule,
} from "./types.js";
import type { ViewportStage } from "./viewport-stage.js";
import { DiagnosticOverlayVisuals } from "./scene-visuals/diagnostic-overlays.js";
import { LitBodyVisuals } from "./scene-visuals/lit-bodies.js";
import { OverlayVisuals } from "./scene-visuals/overlays.js";

export class ViewportSceneVisuals {
  private readonly litBodies: LitBodyVisuals;
  private readonly overlays: OverlayVisuals;
  private readonly diagnostics: DiagnosticOverlayVisuals;

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.litBodies = new LitBodyVisuals(THREE, stage);
    this.overlays = new OverlayVisuals(THREE, stage);
    this.diagnostics = new DiagnosticOverlayVisuals(THREE, stage);
  }

  build(world: World, hints: ReadonlyMap<number, VisualHint>): void {
    this.litBodies.build(world, hints);
  }

  syncLit(
    world: World,
    alpha: number,
    sleepTintEnabled = false,
    islandColors?: ReadonlyMap<number, number> | null,
  ): void {
    this.litBodies.sync(world, alpha, sleepTintEnabled, islandColors);
  }

  syncLitRewind(
    frame: RewindFrame,
    sleepTintEnabled = false,
    islandColors?: ReadonlyMap<number, number> | null,
  ): void {
    this.litBodies.syncFromRewindFrame(frame, sleepTintEnabled, islandColors);
  }

  syncBodyAxes(world: World, visible: boolean): void {
    this.overlays.syncBodyAxes(world, visible);
  }

  syncWater(world: World, visible: boolean): void {
    this.overlays.syncWater(world, visible);
  }

  syncJoints(world: World, visible: boolean): void {
    this.overlays.syncJoints(world, visible);
  }

  syncSelectionHighlight(
    world: World,
    selectedBodyId: number | null,
    visible: boolean,
  ): void {
    this.overlays.syncSelectionHighlight(world, selectedBodyId, visible);
  }

  syncDragLine(dragLine: DragLineState | null): void {
    this.overlays.syncDragLine(dragLine);
  }

  syncQueryVisuals(visuals: QueryVisuals | null, visible: boolean): void {
    this.overlays.syncQueryVisuals(visuals, visible);
  }

  syncDiagnostics(
    snapshot: DiagnosticSnapshot | null,
    overlays: Required<ViewportOverlays>,
  ): void {
    this.diagnostics.sync(snapshot, overlays);
  }

  getPickableObjects(): readonly any[] {
    return this.litBodies.getPickableObjects();
  }

  clear(): void {
    this.litBodies.clear();
    this.overlays.clear();
    this.diagnostics.clear();
  }
}
