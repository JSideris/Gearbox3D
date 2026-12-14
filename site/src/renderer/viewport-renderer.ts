import { Gearbox3DDebugRenderer } from "../../../typescript/src/DebugRenderer.js";
import type { ScenarioRunner } from "../runner/scenario-runner.js";
import type { CameraPreset } from "../scenarios/types.js";
import { ViewportCameraControls } from "./camera-controls.js";
import { ViewportSceneVisuals } from "./scene-visuals.js";
import type {
  PickResult,
  RenderMode,
  TrackedResourceCounts,
  ViewportOverlays,
  ViewportRendererOptions,
  ViewportThreeModule,
} from "./types.js";
import { ViewportStage } from "./viewport-stage.js";

export type {
  PickResult,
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
      onResize: (w, h) => this.stage.setSize(w, h),
      getPickableObjects: () => this.visuals.getPickableObjects(),
      onPickBody: options.onPickBody,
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
    const wireframeChanged =
      partial.wireframe !== undefined &&
      partial.wireframe !== this.overlays.wireframe;
    this.overlays = { ...this.overlays, ...partial };
    if (wireframeChanged && this.runner && this.debugRenderer) {
      this.debugRenderer.dispose();
      this.debugRenderer = null;
      this.createDebugRendererForRunner(this.runner);
    }
    this.stage.applyModeVisibility(this.mode, this.overlays);
    this.sync(1.0);
  }

  isVisible(): boolean {
    return this.controls.isVisible();
  }

  setScenario(runner: ScenarioRunner): void {
    if (this.disposed) return;
    this.clearSceneObjects();
    this.runner = runner;

    const scenario = runner.getScenario();
    this.controls.setCameraPreset(scenario.camera);

    const world = runner.getWorld();
    if (!world) return;

    this.visuals.build(world, runner.getVisualHints());
    if (this.mode === "debug") {
      this.createDebugRendererForRunner(runner);
    }
    this.stage.applyModeVisibility(this.mode, this.overlays);
    this.sync(1.0);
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

    const t = Math.max(0, Math.min(1, alpha));
    if (this.mode !== "debug") {
      this.visuals.syncLit(world, t);
    } else if (this.debugRenderer) {
      this.debugRenderer.sync(t);
    }

    if (this.overlays.bodyAxes) {
      this.visuals.syncBodyAxes(world);
    }
  }

  render(alpha = 1.0): number {
    if (this.disposed) return 0;
    const t0 = nowMs();
    this.controls.updateProjection();
    this.controls.updateTransform();
    this.sync(alpha);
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
  }
}
