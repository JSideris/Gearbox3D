import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import {
  Gearbox3DDebugRenderer,
  type ThreeLike,
} from "../../../typescript/src/DebugRenderer.js";
import type { World } from "../../../typescript/src/world.js";
import type { ScenarioRunner } from "../runner/scenario-runner.js";
import type { CameraPreset, VisualHint } from "../scenarios/types.js";

export type RenderMode = "showcase" | "interactive" | "debug";

export interface TrackedResourceCounts {
  geometries: number;
  materials: number;
  textures: number;
  listeners: number;
  observers: number;
}

export interface PickResult {
  bodyId: number;
  point: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
}

export interface ViewportOverlays {
  bodyAxes?: boolean;
  wireframe?: boolean;
  showWater?: boolean;
  showJoints?: boolean;
  grid?: boolean;
}

export interface ViewportThreeModule extends ThreeLike {
  WebGLRenderer?: new (params?: {
    canvas?: HTMLCanvasElement;
    alpha?: boolean;
    antialias?: boolean;
  }) => any;
  Scene: new () => any;
  PerspectiveCamera: new (
    fov?: number,
    aspect?: number,
    near?: number,
    far?: number,
  ) => any;
  OrthographicCamera: new (
    left?: number,
    right?: number,
    top?: number,
    bottom?: number,
    near?: number,
    far?: number,
  ) => any;
  DirectionalLight?: new (color?: number, intensity?: number) => any;
  HemisphereLight?: new (
    skyColor?: number,
    groundColor?: number,
    intensity?: number,
  ) => any;
  ShadowMaterial?: new (params?: Record<string, unknown>) => any;
  InstancedMesh?: new (geometry: any, material: any, count: number) => any;
  GridHelper?: new (
    size?: number,
    divisions?: number,
    colorCenterLine?: number,
    colorGrid?: number,
  ) => any;
  PMREMGenerator?: new (renderer: any) => any;
  Raycaster?: new () => any;
  Vector3: new (x?: number, y?: number, z?: number) => any;
  Quaternion: new (x?: number, y?: number, z?: number, w?: number) => any;
  Matrix4: new () => any;
  Color?: new (color?: number | string) => any;
  PCFSoftShadowMap?: number;
}

export interface ViewportRendererOptions {
  THREE: ViewportThreeModule;
  canvas?: HTMLCanvasElement;
  renderer?: any;
  RoundedBoxGeometry?: new (
    w?: number,
    h?: number,
    d?: number,
    segments?: number,
    radius?: number,
  ) => any;
  RoomEnvironment?: new () => any;
  mode?: RenderMode;
  overlays?: ViewportOverlays;
  enablePointerControls?: boolean;
  onPickBody?: (hit: PickResult) => void;
  onVisibilityChange?: (visible: boolean) => void;
  onCameraDirty?: () => void;
}

interface InstancedBatch {
  mesh: any;
  bodyIds: number[];
  scales: Array<[number, number, number]>;
}

interface IndividualEntry {
  mesh: any;
  bodyId: number;
}

interface ListenerEntry {
  target: EventTarget;
  type: string;
  handler: EventListenerOrEventListenerObject;
}

const PALETTE_HEX = [0xff4b06, 0x252832, 0xe2e4e7];

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export class ViewportRenderer {
  private readonly THREE: ViewportThreeModule;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly renderer: any;
  private readonly ownsRenderer: boolean;
  private readonly RoundedBoxGeometry?: ViewportRendererOptions["RoundedBoxGeometry"];
  private readonly RoomEnvironment?: ViewportRendererOptions["RoomEnvironment"];
  private readonly onPickBody?: (hit: PickResult) => void;
  private readonly onVisibilityChange?: (visible: boolean) => void;
  private readonly onCameraDirty?: () => void;

  private readonly scene: any;
  private readonly litGroup: any;
  private readonly interactiveGroup: any;
  private readonly debugRoot: any;
  private readonly overlayGroup: any;

  private perspectiveCamera: any;
  private orthoCamera: any;
  private activeCamera: any;
  private cameraPreset: CameraPreset = {
    id: "default",
    label: "Default",
    projection: "perspective",
    position: [7.5, 5.2, 9.5],
    target: [0, 3.4, 0],
    fov: 45,
  };

  private yaw = 0.68;
  private pitch = 0.46;
  private distance = 12;
  private target: [number, number, number] = [0, 3, 0];
  private orthoHeight = 8.6;
  private viewportWidth = 800;
  private viewportHeight = 600;

  private mode: RenderMode;
  private overlays: Required<ViewportOverlays>;
  private runner: ScenarioRunner | null = null;
  private debugRenderer: Gearbox3DDebugRenderer | null = null;

  private instancedBatches: InstancedBatch[] = [];
  private individualEntries: IndividualEntry[] = [];
  private pickableObjects: any[] = [];
  private axisLines: any | null = null;
  private gridHelper: any | null = null;
  private envRenderTarget: any | null = null;

  // Preallocated hot-loop scratch objects (zero per-frame heap allocations)
  private readonly scratchPos: any;
  private readonly scratchQuat: any;
  private readonly scratchPrevQuat: any;
  private readonly scratchNextQuat: any;
  private readonly scratchScale: any;
  private readonly scratchMat: any;

  // Resource tracking sets for zero-leak verification
  private readonly sharedGeometries = new Set<any>();
  private readonly sharedMaterials = new Set<any>();
  private readonly sharedTextures = new Set<any>();
  private readonly sceneGeometries = new Set<any>();
  private readonly sceneMaterials = new Set<any>();
  private readonly sceneTextures = new Set<any>();
  private readonly listeners: ListenerEntry[] = [];
  private readonly observers = new Set<{ disconnect(): void }>();

  private paletteMaterials: any[] = [];
  private sharedCubeGeometry: any;
  private sharedSphereGeometry: any;
  private visible = true;
  private disposed = false;

  constructor(options: ViewportRendererOptions) {
    this.THREE = options.THREE;
    this.canvas = options.canvas ?? null;
    this.RoundedBoxGeometry = options.RoundedBoxGeometry;
    this.RoomEnvironment = options.RoomEnvironment;
    this.mode = options.mode ?? "showcase";
    this.overlays = {
      bodyAxes: options.overlays?.bodyAxes ?? false,
      wireframe: options.overlays?.wireframe ?? false,
      showWater: options.overlays?.showWater ?? true,
      showJoints: options.overlays?.showJoints ?? true,
      grid: options.overlays?.grid ?? true,
    };
    this.onPickBody = options.onPickBody;
    this.onVisibilityChange = options.onVisibilityChange;
    this.onCameraDirty = options.onCameraDirty;

    const T = this.THREE;
    this.scratchPos = new T.Vector3(0, 0, 0);
    this.scratchQuat = new T.Quaternion(0, 0, 0, 1);
    this.scratchPrevQuat = new T.Quaternion(0, 0, 0, 1);
    this.scratchNextQuat = new T.Quaternion(0, 0, 0, 1);
    this.scratchScale = new T.Vector3(1, 1, 1);
    this.scratchMat = new T.Matrix4();

    if (options.renderer) {
      this.renderer = options.renderer;
      this.ownsRenderer = false;
    } else if (T.WebGLRenderer && this.canvas) {
      this.renderer = new T.WebGLRenderer({
        canvas: this.canvas,
        alpha: true,
        antialias: true,
      });
      this.ownsRenderer = true;
      const dpr =
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      this.renderer.setPixelRatio?.(Math.min(dpr, 1.8));
      if (this.renderer.shadowMap) {
        this.renderer.shadowMap.enabled = true;
        if (T.PCFSoftShadowMap !== undefined) {
          this.renderer.shadowMap.type = T.PCFSoftShadowMap;
        }
      }
    } else {
      this.renderer = {
        setSize() {},
        setPixelRatio() {},
        render() {},
        dispose() {},
      };
      this.ownsRenderer = true;
    }

    this.scene = new T.Scene();
    this.litGroup = new T.Group();
    this.litGroup.name = "GearboxLitGroup";
    this.interactiveGroup = new T.Group();
    this.interactiveGroup.name = "GearboxInteractiveExtras";
    this.debugRoot = new T.Group();
    this.debugRoot.name = "GearboxDebugContainer";
    this.overlayGroup = new T.Group();
    this.overlayGroup.name = "GearboxOverlayGroup";

    this.scene.add(this.litGroup);
    this.scene.add(this.interactiveGroup);
    this.scene.add(this.debugRoot);
    this.scene.add(this.overlayGroup);

    this.perspectiveCamera = new T.PerspectiveCamera(45, 4 / 3, 0.1, 200);
    this.orthoCamera = new T.OrthographicCamera(-4, 4, 4, -4, 0.1, 100);
    this.activeCamera = this.perspectiveCamera;

    this.initSharedEnvironmentAndAssets();
    this.applyModeVisibility();

    if (this.canvas && options.enablePointerControls !== false) {
      this.attachDomControls(this.canvas);
    }
  }

  private trackSharedGeometry<G>(geom: G): G {
    this.sharedGeometries.add(geom);
    return geom;
  }

  private trackSharedMaterial<M>(mat: M): M {
    this.sharedMaterials.add(mat);
    return mat;
  }

  private trackSharedTexture<Tex>(tex: Tex): Tex {
    this.sharedTextures.add(tex);
    return tex;
  }

  private trackSceneGeometry<G>(geom: G): G {
    this.sceneGeometries.add(geom);
    return geom;
  }

  private trackSceneMaterial<M>(mat: M): M {
    this.sceneMaterials.add(mat);
    return mat;
  }

  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
  ): void {
    target.addEventListener(type, handler);
    this.listeners.push({ target, type, handler });
  }

  private initSharedEnvironmentAndAssets(): void {
    const T = this.THREE;

    // PMREM environment (showcase polish)
    if (T.PMREMGenerator && this.RoomEnvironment && this.ownsRenderer && this.canvas) {
      try {
        const pmrem = new T.PMREMGenerator(this.renderer);
        const room = new this.RoomEnvironment();
        const rt = pmrem.fromScene(room, 0.04);
        this.envRenderTarget = rt;
        this.scene.environment = rt.texture;
        this.scene.environmentIntensity = 0.58;
        this.trackSharedTexture(rt.texture);
        room.dispose?.();
        pmrem.dispose?.();
      } catch {
        // Fallback silently in environments without PMREM support
      }
    }

    // Lighting
    if (T.HemisphereLight) {
      const hemi = new T.HemisphereLight(0xf6f8fc, 0xd0d4dc, 0.65);
      this.scene.add(hemi);
    }
    if (T.DirectionalLight) {
      const sun = new T.DirectionalLight(0xfff8ed, 2.15);
      sun.position.set(-4, 10, 4);
      sun.castShadow = true;
      if (sun.shadow?.camera) {
        Object.assign(sun.shadow.camera, {
          left: -8,
          right: 8,
          bottom: -8,
          top: 8,
        });
      }
      sun.shadow?.mapSize?.set(1024, 1024);
      if (sun.shadow) sun.shadow.normalBias = 0.022;
      this.scene.add(sun);
    }

    // Shadow-receiving floor plane for showcase/interactive modes
    const floorGeom = this.trackSharedGeometry(new T.PlaneGeometry(60, 60));
    const floorMat = this.trackSharedMaterial(
      T.ShadowMaterial
        ? new T.ShadowMaterial({ opacity: 0.14 })
        : new T.MeshStandardMaterial({
            color: 0xe8eaee,
            roughness: 0.9,
            metalness: 0.0,
          }),
    );
    const floor = new T.Mesh(floorGeom, floorMat);
    if (floor.rotation) floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.litGroup.add(floor);

    // Interactive coordinate grid
    if (T.GridHelper) {
      const grid = new T.GridHelper(24, 24, 0x8e95a0, 0xd4d7dd);
      if (grid.position) grid.position.y = 0.002;
      this.gridHelper = grid;
      if (grid.geometry) this.trackSharedGeometry(grid.geometry);
      if (grid.material) {
        if (Array.isArray(grid.material)) {
          for (const m of grid.material) this.trackSharedMaterial(m);
        } else {
          this.trackSharedMaterial(grid.material);
        }
      }
      this.interactiveGroup.add(grid);
    }

    // Shared showcase geometries & palette materials
    this.sharedCubeGeometry = this.trackSharedGeometry(
      this.RoundedBoxGeometry
        ? new this.RoundedBoxGeometry(1, 1, 1, 4, 0.065)
        : new T.BoxGeometry(1, 1, 1),
    );
    this.sharedSphereGeometry = this.trackSharedGeometry(
      new T.SphereGeometry(0.5, 36, 24),
    );
    this.paletteMaterials = PALETTE_HEX.map((color, i) =>
      this.trackSharedMaterial(
        new T.MeshStandardMaterial({
          color,
          roughness: 0.29,
          metalness: i === 1 ? 0.45 : 0.12,
        }),
      ),
    );
  }

  private attachDomControls(canvas: HTMLCanvasElement): void {
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        this.resize(canvas.clientWidth, canvas.clientHeight);
        this.onCameraDirty?.();
      });
      ro.observe(canvas);
      this.observers.add(ro);
    }

    if (typeof IntersectionObserver !== "undefined") {
      const io = new IntersectionObserver(([entry]) => {
        this.visible = Boolean(entry?.isIntersecting);
        this.onVisibilityChange?.(this.visible);
      });
      io.observe(canvas);
      this.observers.add(io);
    }

    let drag: { x: number; y: number; yaw: number; pitch: number } | null =
      null;

    this.addListener(canvas, "pointerdown", (ev) => {
      const e = ev as PointerEvent;
      canvas.setPointerCapture?.(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch };
    });

    this.addListener(canvas, "pointermove", (ev) => {
      if (!drag) return;
      const e = ev as PointerEvent;
      this.yaw = drag.yaw - (e.clientX - drag.x) * 0.009;
      this.pitch = Math.max(
        0.05,
        Math.min(1.45, drag.pitch + (e.clientY - drag.y) * 0.009),
      );
      this.updateCameraTransform();
      this.onCameraDirty?.();
    });

    this.addListener(canvas, "pointercancel", () => {
      drag = null;
    });

    this.addListener(canvas, "pointerup", (ev) => {
      if (!drag) return;
      const e = ev as PointerEvent;
      const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
      drag = null;
      if (dist > 5) return;
      const hit = this.pickBody(e.clientX, e.clientY);
      if (hit) this.onPickBody?.(hit);
    });

    this.addListener(canvas, "keydown", (ev) => {
      const e = ev as KeyboardEvent;
      switch (e.key) {
        case "ArrowLeft":
          this.yaw -= 0.12;
          break;
        case "ArrowRight":
          this.yaw += 0.12;
          break;
        case "ArrowUp":
          this.pitch = Math.min(1.45, this.pitch + 0.12);
          break;
        case "ArrowDown":
          this.pitch = Math.max(0.05, this.pitch - 0.12);
          break;
        case "Enter": {
          const rect = canvas.getBoundingClientRect();
          const hit = this.pickBody(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          if (hit) this.onPickBody?.(hit);
          break;
        }
        default:
          return;
      }
      e.preventDefault();
      this.updateCameraTransform();
      this.onCameraDirty?.();
    });
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width || 800));
    const h = Math.max(1, Math.round(height || 600));
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.renderer.setSize?.(w, h, false);
    this.updateCameraProjection();
  }

  setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = { ...preset };
    this.target = [...preset.target];
    const dx = preset.position[0] - preset.target[0];
    const dy = preset.position[1] - preset.target[1];
    const dz = preset.position[2] - preset.target[2];
    const dist = Math.hypot(dx, dy, dz) || 12;
    this.distance = dist;
    this.pitch = Math.max(
      0.05,
      Math.min(1.45, Math.asin(Math.max(-1, Math.min(1, dy / dist)))),
    );
    this.yaw = Math.atan2(dx, dz);
    this.orthoHeight = preset.orthoHeight ?? 8.6;

    if (preset.projection === "orthographic") {
      this.activeCamera = this.orthoCamera;
    } else {
      this.perspectiveCamera.fov = preset.fov ?? 45;
      this.activeCamera = this.perspectiveCamera;
    }
    this.updateCameraProjection();
    this.updateCameraTransform();
  }

  setOrthoHeight(height: number): void {
    this.orthoHeight = height;
    this.updateCameraProjection();
  }

  setOrbit(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(0.05, Math.min(1.45, pitch));
    this.updateCameraTransform();
  }

  getMode(): RenderMode {
    return this.mode;
  }

  setMode(mode: RenderMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.applyModeVisibility();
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
    this.applyModeVisibility();
    this.sync(1.0);
  }

  isVisible(): boolean {
    return this.visible;
  }

  setScenario(runner: ScenarioRunner): void {
    if (this.disposed) return;
    this.clearSceneObjects();
    this.runner = runner;

    const scenario = runner.getScenario();
    this.setCameraPreset(scenario.camera);

    const world = runner.getWorld();
    if (!world) return;

    this.buildLitVisuals(world, runner.getVisualHints());
    if (this.mode === "debug") {
      this.createDebugRendererForRunner(runner);
    }
    this.applyModeVisibility();
    this.sync(1.0);
  }

  private createDebugRendererForRunner(runner: ScenarioRunner): void {
    const world = runner.getWorld();
    if (!world) return;
    this.debugRenderer = new Gearbox3DDebugRenderer(
      this.THREE,
      this.debugRoot,
      world,
      {
        wireframe: this.overlays.wireframe,
        showWater: this.overlays.showWater,
        showJoints: this.overlays.showJoints,
      },
    );
  }

  private buildLitVisuals(
    world: World,
    hints: ReadonlyMap<number, VisualHint>,
  ): void {
    const T = this.THREE;
    const groups = new Map<
      string,
      {
        shape: "box" | "sphere";
        colorIndex: number;
        colorHex?: number;
        bodyIds: number[];
        scales: Array<[number, number, number]>;
      }
    >();

    const seenBodyIds = new Set<number>();

    for (const hint of hints.values()) {
      seenBodyIds.add(hint.bodyId);
      if (hint.hiddenInShowcase) continue;
      if (hint.shape === "plane") continue;

      const body = world.getBodyById(hint.bodyId);
      if (!body) continue;

      if (
        hint.instanceGroup &&
        T.InstancedMesh &&
        (hint.shape === "box" || hint.shape === "sphere")
      ) {
        let g = groups.get(hint.instanceGroup);
        if (!g) {
          g = {
            shape: hint.shape,
            colorIndex: hint.colorIndex ?? 0,
            colorHex: hint.colorHex,
            bodyIds: [],
            scales: [],
          };
          groups.set(hint.instanceGroup, g);
        }
        g.bodyIds.push(hint.bodyId);
        if (hint.shape === "box") {
          const s = hint.size ?? [1, 1, 1];
          g.scales.push([s[0], s[1], s[2]]);
        } else {
          const d = (hint.radius ?? 0.5) * 2;
          g.scales.push([d, d, d]);
        }
      } else {
        this.createIndividualMesh(hint);
      }
    }

    // Fallback visuals for any dynamic bodies without explicit visual hints
    world.iterateBodies((b) => {
      const id = b.id;
      if (id === undefined || seenBodyIds.has(id)) return;
      if (b.type === BODY_TYPES.FIXED_OBJECT) return;
      const f = b.fixtures[0];
      if (!f) return;
      if (f.shape === SHAPES.SPHERE) {
        this.createIndividualMesh({
          bodyId: id,
          shape: "sphere",
          radius: f.radius,
          colorIndex: id % 3,
        });
      } else if (f.shape === SHAPES.BOX) {
        this.createIndividualMesh({
          bodyId: id,
          shape: "box",
          size: [f.hx * 2, f.hy * 2, f.hz * 2],
          colorIndex: id % 3,
        });
      }
    });

    // Materialize InstancedMeshes for batched groups
    for (const g of groups.values()) {
      const geom =
        g.shape === "sphere"
          ? this.sharedSphereGeometry
          : this.sharedCubeGeometry;
      const mat =
        g.colorHex !== undefined
          ? this.trackSceneMaterial(
              new T.MeshStandardMaterial({
                color: g.colorHex,
                roughness: 0.29,
                metalness: 0.12,
              }),
            )
          : this.paletteMaterials[
              ((g.colorIndex % this.paletteMaterials.length) +
                this.paletteMaterials.length) %
                this.paletteMaterials.length
            ];
      const mesh = new T.InstancedMesh!(geom, mat, g.bodyIds.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { instancedBodyIds: g.bodyIds };
      this.litGroup.add(mesh);
      this.instancedBatches.push({
        mesh,
        bodyIds: g.bodyIds,
        scales: g.scales,
      });
      this.pickableObjects.push(mesh);
    }
  }

  private createIndividualMesh(hint: VisualHint): void {
    const T = this.THREE;
    let geom: any;
    let scale: [number, number, number] = [1, 1, 1];

    switch (hint.shape) {
      case "sphere":
        geom = this.sharedSphereGeometry;
        const d = (hint.radius ?? 0.5) * 2;
        scale = [d, d, d];
        break;
      case "box":
        geom = this.sharedCubeGeometry;
        scale = hint.size ?? [1, 1, 1];
        break;
      case "cylinder":
        geom = this.trackSceneGeometry(
          new T.CylinderGeometry(
            hint.radius ?? 0.5,
            hint.radius ?? 0.5,
            (hint.halfHeight ?? 0.5) * 2,
            24,
          ),
        );
        break;
      case "capsule":
        geom = this.trackSceneGeometry(
          T.CapsuleGeometry
            ? new T.CapsuleGeometry(
                hint.radius ?? 0.5,
                (hint.halfHeight ?? 0.5) * 2,
                8,
                16,
              )
            : new T.CylinderGeometry(
                hint.radius ?? 0.5,
                hint.radius ?? 0.5,
                ((hint.halfHeight ?? 0.5) + (hint.radius ?? 0.5)) * 2,
                16,
              ),
        );
        break;
      default:
        geom = this.sharedCubeGeometry;
        scale = hint.size ?? [1, 1, 1];
        break;
    }

    const mat =
      hint.colorHex !== undefined
        ? this.trackSceneMaterial(
            new T.MeshStandardMaterial({
              color: hint.colorHex,
              roughness: 0.29,
              metalness: 0.12,
            }),
          )
        : this.paletteMaterials[
            (((hint.colorIndex ?? 0) % this.paletteMaterials.length) +
              this.paletteMaterials.length) %
              this.paletteMaterials.length
          ];

    const mesh = new T.Mesh(geom, mat);
    mesh.scale?.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { bodyId: hint.bodyId };
    this.litGroup.add(mesh);
    this.individualEntries.push({ mesh, bodyId: hint.bodyId });
    this.pickableObjects.push(mesh);
  }

  private applyModeVisibility(): void {
    const isDebug = this.mode === "debug";
    const isInteractive = this.mode === "interactive";
    this.litGroup.visible = !isDebug;
    this.interactiveGroup.visible = isInteractive && this.overlays.grid;
    this.debugRoot.visible = isDebug;
    this.overlayGroup.visible = this.overlays.bodyAxes;
  }

  private updateCameraProjection(): void {
    const w = this.viewportWidth;
    const h = this.viewportHeight;
    if (this.activeCamera === this.orthoCamera) {
      const height = Math.max(this.orthoHeight, (8.6 * h) / w);
      const width = (height * w) / h;
      this.orthoCamera.left = -width / 2;
      this.orthoCamera.right = width / 2;
      this.orthoCamera.top = height / 2;
      this.orthoCamera.bottom = -height / 2;
      this.orthoCamera.updateProjectionMatrix?.();
    } else {
      this.perspectiveCamera.aspect = w / h;
      this.perspectiveCamera.updateProjectionMatrix?.();
    }
  }

  private updateCameraTransform(): void {
    const x =
      this.target[0] +
      Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance;
    const y = this.target[1] + Math.sin(this.pitch) * this.distance;
    const z =
      this.target[2] +
      Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance;
    this.activeCamera.position.set(x, y, z);
    this.activeCamera.lookAt?.(this.target[0], this.target[1], this.target[2]);
  }

  sync(alpha = 1.0): void {
    if (this.disposed || !this.runner) return;
    const world = this.runner.getWorld();
    if (!world) return;

    const t = Math.max(0, Math.min(1, alpha));
    const useInterp = t < 0.999;

    if (this.mode !== "debug") {
      for (const batch of this.instancedBatches) {
        for (let i = 0; i < batch.bodyIds.length; i++) {
          const b = world.getBodyById(batch.bodyIds[i]);
          if (!b) continue;
          if (useInterp) {
            this.scratchPos.set(
              b.prevX + (b.x - b.prevX) * t,
              b.prevY + (b.y - b.prevY) * t,
              b.prevZ + (b.z - b.prevZ) * t,
            );
            this.scratchPrevQuat.set(b.prevQx, b.prevQy, b.prevQz, b.prevQw);
            this.scratchNextQuat.set(b.qx, b.qy, b.qz, b.qw);
            if (this.scratchQuat.slerpQuaternions) {
              this.scratchQuat.slerpQuaternions(
                this.scratchPrevQuat,
                this.scratchNextQuat,
                t,
              );
            } else {
              this.scratchQuat.set(b.qx, b.qy, b.qz, b.qw);
            }
          } else {
            this.scratchPos.set(b.x, b.y, b.z);
            this.scratchQuat.set(b.qx, b.qy, b.qz, b.qw);
          }
          const s = batch.scales[i];
          this.scratchScale.set(s[0], s[1], s[2]);
          this.scratchMat.compose?.(
            this.scratchPos,
            this.scratchQuat,
            this.scratchScale,
          );
          batch.mesh.setMatrixAt(i, this.scratchMat);
        }
        if (batch.mesh.instanceMatrix) {
          batch.mesh.instanceMatrix.needsUpdate = true;
        }
        batch.mesh.computeBoundingSphere?.();
      }

      for (const entry of this.individualEntries) {
        const b = world.getBodyById(entry.bodyId);
        if (!b) continue;
        if (useInterp) {
          entry.mesh.position.set(
            b.prevX + (b.x - b.prevX) * t,
            b.prevY + (b.y - b.prevY) * t,
            b.prevZ + (b.z - b.prevZ) * t,
          );
          this.scratchPrevQuat.set(b.prevQx, b.prevQy, b.prevQz, b.prevQw);
          this.scratchNextQuat.set(b.qx, b.qy, b.qz, b.qw);
          if (this.scratchQuat.slerpQuaternions) {
            this.scratchQuat.slerpQuaternions(
              this.scratchPrevQuat,
              this.scratchNextQuat,
              t,
            );
            entry.mesh.quaternion.set(
              this.scratchQuat.x,
              this.scratchQuat.y,
              this.scratchQuat.z,
              this.scratchQuat.w,
            );
          } else {
            entry.mesh.quaternion.set(b.qx, b.qy, b.qz, b.qw);
          }
        } else {
          entry.mesh.position.set(b.x, b.y, b.z);
          entry.mesh.quaternion.set(b.qx, b.qy, b.qz, b.qw);
        }
      }
    } else if (this.debugRenderer) {
      this.debugRenderer.sync(t);
    }

    if (this.overlays.bodyAxes) {
      this.syncBodyAxes(world);
    }
  }

  private syncBodyAxes(world: World): void {
    const T = this.THREE;
    const AttrCtor = T.Float32BufferAttribute ?? T.BufferAttribute;
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }

    const bodyList: Array<{
      x: number;
      y: number;
      z: number;
      qx: number;
      qy: number;
      qz: number;
      qw: number;
    }> = [];
    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.FIXED_OBJECT) return;
      bodyList.push({
        x: b.x,
        y: b.y,
        z: b.z,
        qx: b.qx,
        qy: b.qy,
        qz: b.qz,
        qw: b.qw,
      });
    });

    const axisLen = 0.55;
    const positions = new Float32Array(bodyList.length * 18);
    for (let i = 0; i < bodyList.length; i++) {
      const b = bodyList[i];
      const base = i * 18;
      // Rotate local basis vectors (1,0,0), (0,1,0), (0,0,1) by quaternion
      const { qx, qy, qz, qw } = b;
      const xx = qx * qx,
        yy = qy * qy,
        zz = qz * qz;
      const xy = qx * qy,
        xz = qx * qz,
        yz = qy * qz;
      const wx = qw * qx,
        wy = qw * qy,
        wz = qw * qz;

      const axX = (1 - 2 * (yy + zz)) * axisLen;
      const axY = 2 * (xy + wz) * axisLen;
      const axZ = 2 * (xz - wy) * axisLen;

      const ayX = 2 * (xy - wz) * axisLen;
      const ayY = (1 - 2 * (xx + zz)) * axisLen;
      const ayZ = 2 * (yz + wx) * axisLen;

      const azX = 2 * (xz + wy) * axisLen;
      const azY = 2 * (yz - wx) * axisLen;
      const azZ = (1 - 2 * (xx + yy)) * axisLen;

      positions[base + 0] = b.x;
      positions[base + 1] = b.y;
      positions[base + 2] = b.z;
      positions[base + 3] = b.x + axX;
      positions[base + 4] = b.y + axY;
      positions[base + 5] = b.z + axZ;

      positions[base + 6] = b.x;
      positions[base + 7] = b.y;
      positions[base + 8] = b.z;
      positions[base + 9] = b.x + ayX;
      positions[base + 10] = b.y + ayY;
      positions[base + 11] = b.z + ayZ;

      positions[base + 12] = b.x;
      positions[base + 13] = b.y;
      positions[base + 14] = b.z;
      positions[base + 15] = b.x + azX;
      positions[base + 16] = b.y + azY;
      positions[base + 17] = b.z + azZ;
    }

    if (!this.axisLines) {
      const geom = this.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xff5416 }),
      );
      this.axisLines = new T.LineSegments(geom, mat);
      this.overlayGroup.add(this.axisLines);
    } else {
      const attr = this.axisLines.geometry?.attributes?.position;
      if (attr && attr.array && attr.array.length === positions.length) {
        attr.array.set?.(positions);
        attr.needsUpdate = true;
      } else {
        this.axisLines.geometry.setAttribute(
          "position",
          new AttrCtor(positions, 3),
        );
      }
      this.axisLines.geometry.computeBoundingSphere?.();
    }
  }

  render(alpha = 1.0): number {
    if (this.disposed) return 0;
    const t0 = nowMs();
    this.updateCameraProjection();
    this.updateCameraTransform();
    this.sync(alpha);
    this.renderer.render(this.scene, this.activeCamera);
    if (this.canvas && !this.canvas.classList.contains("ready")) {
      this.canvas.classList.add("ready");
    }
    return Math.max(0, nowMs() - t0);
  }

  pickBody(clientX: number, clientY: number): PickResult | null {
    if (!this.canvas || !this.THREE.Raycaster) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ray = new this.THREE.Raycaster();
    ray.setFromCamera(
      {
        x: (2 * (clientX - rect.left)) / rect.width - 1,
        y: 1 - (2 * (clientY - rect.top)) / rect.height,
      },
      this.activeCamera,
    );

    const hits = ray.intersectObjects(this.pickableObjects, false);
    const hit = hits[0];
    if (!hit) return null;

    let bodyId: number | undefined;
    const userData = hit.object?.userData as
      | { bodyId?: number; instancedBodyIds?: number[] }
      | undefined;

    if (
      userData?.instancedBodyIds &&
      hit.instanceId !== undefined &&
      hit.instanceId >= 0
    ) {
      bodyId = userData.instancedBodyIds[hit.instanceId];
    } else if (userData?.bodyId !== undefined) {
      bodyId = userData.bodyId;
    }

    if (bodyId === undefined) return null;
    return {
      bodyId,
      point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      direction: {
        x: ray.ray.direction.x,
        y: ray.ray.direction.y,
        z: ray.ray.direction.z,
      },
    };
  }

  getTrackedResourceCounts(): TrackedResourceCounts {
    return {
      geometries: this.sharedGeometries.size + this.sceneGeometries.size,
      materials: this.sharedMaterials.size + this.sceneMaterials.size,
      textures: this.sharedTextures.size + this.sceneTextures.size,
      listeners: this.listeners.length,
      observers: this.observers.size,
    };
  }

  private clearSceneObjects(): void {
    for (const batch of this.instancedBatches) {
      this.litGroup.remove(batch.mesh);
      batch.mesh.dispose?.();
    }
    this.instancedBatches = [];

    for (const entry of this.individualEntries) {
      this.litGroup.remove(entry.mesh);
    }
    this.individualEntries = [];
    this.pickableObjects = [];

    if (this.axisLines) {
      this.overlayGroup.remove(this.axisLines);
      this.axisLines = null;
    }

    for (const g of this.sceneGeometries) g.dispose?.();
    this.sceneGeometries.clear();
    for (const m of this.sceneMaterials) m.dispose?.();
    this.sceneMaterials.clear();
    for (const t of this.sceneTextures) t.dispose?.();
    this.sceneTextures.clear();

    if (this.debugRenderer) {
      this.debugRenderer.dispose();
      this.debugRenderer = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.clearSceneObjects();

    for (const obs of this.observers) {
      obs.disconnect();
    }
    this.observers.clear();

    for (const { target, type, handler } of this.listeners) {
      target.removeEventListener(type, handler);
    }
    this.listeners.length = 0;

    if (this.gridHelper) {
      this.interactiveGroup.remove(this.gridHelper);
      this.gridHelper.dispose?.();
      this.gridHelper = null;
    }

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose?.();
      this.envRenderTarget = null;
    }
    if (this.scene) {
      this.scene.environment = null;
    }

    for (const g of this.sharedGeometries) g.dispose?.();
    this.sharedGeometries.clear();
    for (const m of this.sharedMaterials) m.dispose?.();
    this.sharedMaterials.clear();
    for (const t of this.sharedTextures) t.dispose?.();
    this.sharedTextures.clear();

    this.paletteMaterials = [];
    this.runner = null;

    if (this.ownsRenderer) {
      this.renderer.dispose?.();
    }
  }
}
