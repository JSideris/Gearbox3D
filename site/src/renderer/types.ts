import type { ThreeLike } from "../../../typescript/src/DebugRenderer.js";

export type RenderMode = "showcase" | "interactive" | "debug";

export type InteractionMode =
  | "orbit"
  | "drag"
  | "impulse"
  | "torque"
  | "spawn";

export interface TrackedResourceCounts {
  geometries: number;
  materials: number;
  textures: number;
  listeners: number;
  observers: number;
}

export interface GpuResourceCounts {
  geometries: number;
  materials: number;
  textures: number;
}

export interface DomResourceCounts {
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
  sleepingState?: boolean;
  queryHits?: boolean;
  selectionHighlight?: boolean;
  contacts?: boolean;
  islands?: boolean;
  bvhBounds?: boolean;
  inertiaAxes?: boolean;
  submergedVolumes?: boolean;
  aerodynamics?: boolean;
}

export interface QueryVisuals {
  segments?: Array<
    [[number, number, number], [number, number, number]]
  >;
  points?: Array<[number, number, number]>;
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
  interactionMode?: InteractionMode;
  onDragStart?: (hit: PickResult) => boolean | void;
  onDragMove?: (worldPoint: { x: number; y: number; z: number }) => void;
  onDragEnd?: () => void;
  onCanvasClickPoint?: (
    worldPoint: { x: number; y: number; z: number },
    hit: PickResult | null,
  ) => void;
}
