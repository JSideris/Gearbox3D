import { Gearbox3DDebugRenderer } from "../../../typescript/src/DebugRenderer.js";
import { resolveBodyByStableId } from "../runner/body-inspector.js";
import type { ScenarioRunner } from "../runner/scenario-runner.js";
import type { CameraPreset } from "../scenarios/types.js";
import { ViewportCameraControls } from "./camera-controls.js";
import { ViewportSceneVisuals } from "./scene-visuals.js";
import type {
  InteractionMode,
  PickResult,
  QueryVisuals,
  RenderMode,
  TrackedResourceCounts,
  ViewportOverlays,
  ViewportRendererOptions,
  ViewportThreeModule,
} from "./types.js";
import { ViewportStage } from "./viewport-stage.js";

export type {
  InteractionMode,
  PickResult,
  QueryVisuals,
  RenderMode,
  TrackedResourceCounts,
  ViewportOverlays,
  ViewportRendererOptions,
  ViewportThreeModule,
} from "./types.js";

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export class ViewportRenderer {
  private readonly THREE: ViewportThreeModule;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly stage: ViewportStage;
  private readonly visuals: ViewportSceneVisuals;
  private readonly controls: ViewportCameraControls;

  private mode: RenderMode;
  private overlays: Required<ViewportOverlays>;
  private runner: ScenarioRunner | null = null;
  private debugRenderer: Gearbox3DDebugRenderer | null = null;
  private lastSceneRevision = -1;
  private selectedBodyId: number | null = null;
  private followBodyId: number | null = null;
  private queryVisuals: QueryVisuals | null = null;
  private disposed = false;

  constructor(options: ViewportRendererOptions) {
    this.THREE = options.THREE;
    this.canvas = options.canvas ?? null;
    this.mode = options.mode ?? "showcase";
    this.overlays = {
      bodyAxes: options.overlays?.bodyAxes ?? false,
      wireframe: options.overlays?.wireframe ?? false,
      showWater: options.overlays?.showWater ?? true,
      showJoints: options.overlays?.showJoints ?? true,
      grid: options.overlays?.grid ?? true,
      sleepingState:
        options.overlays?.sleepingState ?? this.mode === "interactive",
      queryHits: options.overlays?.queryHits ?? false,
      selectionHighlight: options.overlays?.selectionHighlight ?? true,
    };

    this.stage = new ViewportStage({
      THREE: this.THREE,
      canvas: this.canvas,
      renderer: options.renderer,
      RoundedBoxGeometry: options.RoundedBoxGeometry,
      RoomEnvironment: options.RoomEnvironment,
    });

    this.visuals = new ViewportSceneVisuals(this.THREE, this.stage);

    this.controls = new ViewportCameraControls({
      THREE: this.THREE,
      canvas: this.canvas,
      enablePointerControls: options.enablePointerControls,
      interactionMode: options.interactionMode,
      onResize: (w, h) => this.stage.setSize(w, h),
      getPickableObjects: () => this.visuals.getPickableObjects(),
      onPickBody: options.onPickBody,
      onDragStart: options.onDragStart,
      onDragMove: options.onDragMove,
      onDragEnd: options.onDragEnd,
      onCanvasClickPoint: options.onCanvasClickPoint,
      onVisibilityChange: options.onVisibilityChange,
      onCameraDirty: options.onCameraDirty,
    });

    this.stage.applyModeVisibility(this.mode, this.overlays);
  }

  resize(width: number, height: number): void {
    this.controls.resize(width, height);
  }

  setCameraPreset(preset: CameraPreset): void {
    this.controls.setCameraPreset(preset);
  }

  setOrthoHeight(height: number): void {
    this.controls.setOrthoHeight(height);
  }

  setOrbit(yaw: number, pitch: number): void {
    this.controls.setOrbit(yaw, pitch);
  }

  getMode(): RenderMode {
    return this.mode;
  }

  setMode(mode: RenderMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.stage.applyModeVisibility(this.mode, this.overlays);
    if (mode === "debug" && this.runner && !this.debugRenderer) {
      this.createDebugRendererForRunner(this.runner);
    }
    this.sync(1.0);
  }

  setOverlays(partial: Partial<ViewportOverlays>): void {
    const debugRelevantChanged =
      (partial.wireframe !== undefined &&
        partial.wireframe !== this.overlays.wireframe) ||
      (partial.showWater !== undefined &&
        partial.showWater !== this.overlays.showWater) ||
      (partial.showJoints !== undefined &&
        partial.showJoints !== this.overlays.showJoints);
    this.overlays = { ...this.overlays, ...partial };
    if (debugRelevantChanged && this.runner && this.debugRenderer) {
      this.debugRenderer.dispose();
      this.debugRenderer = null;
      this.createDebugRendererForRunner(this.runner);
    }
    this.stage.applyModeVisibility(this.mode, this.overlays);
    this.sync(1.0);
  }

  setInteractionMode(mode: InteractionMode): void {
    this.controls.setInteractionMode(mode);
  }

  setSelectedBody(bodyId: number | null): void {
    this.selectedBodyId = bodyId;
  }

  setFollowBody(bodyId: number | null): void {
    this.followBodyId = bodyId;
  }

  setQueryVisuals(visuals: QueryVisuals | null): void {
    this.queryVisuals = visuals;
  }

  isVisible(): boolean {
    return this.controls.isVisible();
  }

  setScenario(runner: ScenarioRunner): void {
    if (this.disposed) return;
    this.clearSceneObjects();
    this.runner = runner;
    this.selectedBodyId = null;
    this.followBodyId = null;

    const scenario = runner.getScenario();
    this.controls.setCameraPreset(scenario.camera);

    const world = runner.getWorld();
    if (!world) return;

    this.visuals.build(world, runner.getVisualHints());
    this.lastSceneRevision = runner.getSceneRevision();
    if (this.mode === "debug") {
      this.createDebugRendererForRunner(runner);
    }
    this.stage.applyModeVisibility(this.mode, this.overlays);
    this.sync(1.0);
  }

  /**
   * Rebuilds visual meshes and debug renderer in-place after structural mutations
   * (spawn, remove, duplicate, drag start/end, water toggle) without resetting
   * the camera or simulation state.
   */
  rebuildVisuals(): void {
    if (this.disposed || !this.runner) return;
    const world = this.runner.getWorld();
    if (!world) return;

    this.clearSceneObjects();
    this.visuals.build(world, this.runner.getVisualHints());
    this.lastSceneRevision = this.runner.getSceneRevision();
    if (this.mode === "debug") {
      this.createDebugRendererForRunner(this.runner);
    }
    this.stage.applyModeVisibility(this.mode, this.overlays);
  }

  private createDebugRendererForRunner(runner: ScenarioRunner): void {
    const world = runner.getWorld();
    if (!world) return;
    this.debugRenderer = new Gearbox3DDebugRenderer(
      this.THREE,
      this.stage.debugRoot,
      world,
      {
        wireframe: this.overlays.wireframe,
        showWater: this.overlays.showWater,
        showJoints: this.overlays.showJoints,
      },
    );
  }

  sync(alpha = 1.0): void {
    if (this.disposed || !this.runner) return;
    const world = this.runner.getWorld();
    if (!world) return;

    const rev = this.runner.getSceneRevision();
    if (rev !== this.lastSceneRevision) {
      this.rebuildVisuals();
    }

    const t = Math.max(0, Math.min(1, alpha));
    const isDebug = this.mode === "debug";

    if (!isDebug) {
      this.visuals.syncLit(world, t, this.overlays.sleepingState);
    } else if (this.debugRenderer) {
      this.debugRenderer.sync(t);
    }

    // Overlays
    this.visuals.syncBodyAxes(world, this.overlays.bodyAxes);
    this.visuals.syncWater(world, !isDebug && this.overlays.showWater);
    this.visuals.syncJoints(world, !isDebug && this.overlays.showJoints);
    this.visuals.syncSelectionHighlight(
      world,
      this.selectedBodyId,
      this.overlays.selectionHighlight,
    );
    this.visuals.syncDragLine(this.runner.getActiveDragLine());
    this.visuals.syncQueryVisuals(this.queryVisuals, this.overlays.queryHits);

    // Follow-selection camera target tracking
    if (this.followBodyId !== null) {
      const targetBody = resolveBodyByStableId(world, this.followBodyId);
      if (targetBody) {
        const useInterp = t < 0.999;
        const fx = useInterp
          ? targetBody.prevX + (targetBody.x - targetBody.prevX) * t
          : targetBody.x;
        const fy = useInterp
          ? targetBody.prevY + (targetBody.y - targetBody.prevY) * t
          : targetBody.y;
        const fz = useInterp
          ? targetBody.prevZ + (targetBody.z - targetBody.prevZ) * t
          : targetBody.z;
        this.controls.setTarget(fx, fy, fz);
      } else {
        this.followBodyId = null;
      }
    }
  }

  render(alpha = 1.0): number {
    if (this.disposed) return 0;
    const t0 = nowMs();
    this.sync(alpha);
    this.controls.updateProjection();
    this.controls.updateTransform();
    this.stage.renderScene(this.controls.getActiveCamera());
    if (this.canvas && !this.canvas.classList.contains("ready")) {
      this.canvas.classList.add("ready");
    }
    return Math.max(0, nowMs() - t0);
  }

  pickBody(clientX: number, clientY: number): PickResult | null {
    return this.controls.pickBody(
      clientX,
      clientY,
      this.visuals.getPickableObjects(),
    );
  }

  getTrackedResourceCounts(): TrackedResourceCounts {
    const gpu = this.stage.getGpuResourceCounts();
    const dom = this.controls.getDomResourceCounts();
    return {
      geometries: gpu.geometries,
      materials: gpu.materials,
      textures: gpu.textures,
      listeners: dom.listeners,
      observers: dom.observers,
    };
  }

  private clearSceneObjects(): void {
    this.visuals.clear();
    this.stage.disposeSceneResources();
    if (this.debugRenderer) {
      this.debugRenderer.dispose();
      this.debugRenderer = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.clearSceneObjects();
    this.controls.dispose();
    this.stage.dispose();
    this.runner = null;
    this.selectedBodyId = null;
    this.followBodyId = null;
    this.queryVisuals = null;
  }
}
