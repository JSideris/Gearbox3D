import type {
  GpuResourceCounts,
  RenderMode,
  ViewportOverlays,
  ViewportRendererOptions,
  ViewportThreeModule,
} from "./types.js";

const PALETTE_HEX = [0xff4b06, 0x252832, 0xe2e4e7];
const SLEEPING_TINT_HEX = 0x7b8ea3;

export interface ViewportStageOptions {
  THREE: ViewportThreeModule;
  canvas: HTMLCanvasElement | null;
  renderer?: any;
  RoundedBoxGeometry?: ViewportRendererOptions["RoundedBoxGeometry"];
  RoomEnvironment?: ViewportRendererOptions["RoomEnvironment"];
}

export class ViewportStage {
  private readonly THREE: ViewportThreeModule;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly renderer: any;
  private readonly ownsRenderer: boolean;
  private readonly RoundedBoxGeometry?: ViewportRendererOptions["RoundedBoxGeometry"];
  private readonly RoomEnvironment?: ViewportRendererOptions["RoomEnvironment"];

  readonly scene: any;
  readonly litGroup: any;
  readonly interactiveGroup: any;
  readonly debugRoot: any;
  readonly overlayGroup: any;

  sharedCubeGeometry: any;
  sharedSphereGeometry: any;
  sleepingMaterial: any;
  private paletteMaterials: any[] = [];
  private gridHelper: any | null = null;
  private envRenderTarget: any | null = null;

  private readonly sharedGeometries = new Set<any>();
  private readonly sharedMaterials = new Set<any>();
  private readonly sharedTextures = new Set<any>();
  private readonly sceneGeometries = new Set<any>();
  private readonly sceneMaterials = new Set<any>();
  private readonly sceneTextures = new Set<any>();

  constructor(options: ViewportStageOptions) {
    this.THREE = options.THREE;
    this.canvas = options.canvas;
    this.RoundedBoxGeometry = options.RoundedBoxGeometry;
    this.RoomEnvironment = options.RoomEnvironment;

    const T = this.THREE;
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

    this.initSharedEnvironmentAndAssets();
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

  trackSceneGeometry<G>(geom: G): G {
    this.sceneGeometries.add(geom);
    return geom;
  }

  trackSceneMaterial<M>(mat: M): M {
    this.sceneMaterials.add(mat);
    return mat;
  }

  trackSceneTexture<Tex>(tex: Tex): Tex {
    this.sceneTextures.add(tex);
    return tex;
  }

  private initSharedEnvironmentAndAssets(): void {
    const T = this.THREE;

    // PMREM environment (showcase polish)
    if (
      T.PMREMGenerator &&
      this.RoomEnvironment &&
      this.ownsRenderer &&
      this.canvas
    ) {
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
          left: -12,
          right: 12,
          bottom: -12,
          top: 12,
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
    this.sleepingMaterial = this.trackSharedMaterial(
      new T.MeshStandardMaterial({
        color: SLEEPING_TINT_HEX,
        roughness: 0.55,
        metalness: 0.08,
      }),
    );
  }

  resolveMaterial(
    colorHex?: number,
    colorIndex = 0,
    extra?: { flatShading?: boolean; doubleSide?: boolean; wireframe?: boolean; transparent?: boolean; opacity?: number },
  ): any {
    const needsCustom =
      colorHex !== undefined ||
      Boolean(extra?.flatShading) ||
      Boolean(extra?.doubleSide) ||
      Boolean(extra?.wireframe) ||
      Boolean(extra?.transparent);

    if (needsCustom) {
      const len = this.paletteMaterials.length || PALETTE_HEX.length;
      const baseColor =
        colorHex ??
        PALETTE_HEX[((colorIndex % len) + len) % len];
      const params: Record<string, unknown> = {
        color: baseColor,
        roughness: extra?.flatShading ? 0.52 : 0.29,
        metalness: extra?.flatShading ? 0.08 : 0.12,
      };
      if (extra?.flatShading) params.flatShading = true;
      if (extra?.doubleSide && this.THREE.DoubleSide !== undefined) {
        params.side = this.THREE.DoubleSide;
      }
      if (extra?.wireframe) params.wireframe = true;
      if (extra?.transparent) {
        params.transparent = true;
        params.opacity = extra.opacity ?? 0.35;
      }
      return this.trackSceneMaterial(
        new this.THREE.MeshStandardMaterial(params),
      );
    }
    const len = this.paletteMaterials.length;
    return this.paletteMaterials[((colorIndex % len) + len) % len];
  }

  applyModeVisibility(
    mode: RenderMode,
    overlays: Required<ViewportOverlays>,
  ): void {
    const isDebug = mode === "debug";
    const isInteractive = mode === "interactive";
    this.litGroup.visible = !isDebug;
    this.interactiveGroup.visible = isInteractive && overlays.grid;
    this.debugRoot.visible = isDebug;
    this.overlayGroup.visible = true;
  }

  setSize(width: number, height: number): void {
    this.renderer.setSize?.(width, height, false);
  }

  renderScene(camera: any): void {
    this.renderer.render(this.scene, camera);
  }

  disposeSceneResources(): void {
    for (const g of this.sceneGeometries) g.dispose?.();
    this.sceneGeometries.clear();
    for (const m of this.sceneMaterials) m.dispose?.();
    this.sceneMaterials.clear();
    for (const t of this.sceneTextures) t.dispose?.();
    this.sceneTextures.clear();
  }

  getGpuResourceCounts(): GpuResourceCounts {
    return {
      geometries: this.sharedGeometries.size + this.sceneGeometries.size,
      materials: this.sharedMaterials.size + this.sceneMaterials.size,
      textures: this.sharedTextures.size + this.sceneTextures.size,
    };
  }

  dispose(): void {
    this.disposeSceneResources();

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
    this.sleepingMaterial = null;

    if (this.ownsRenderer) {
      this.renderer.dispose?.();
    }
  }
}
