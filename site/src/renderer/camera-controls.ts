import type { CameraPreset } from "../scenarios/types.js";
import type {
  DomResourceCounts,
  InteractionMode,
  PickResult,
  ViewportThreeModule,
} from "./types.js";

const MIN_PITCH = 0.05;
const MAX_PITCH = 1.45;
const MIN_DISTANCE = 2.0;
const MAX_DISTANCE = 80.0;
const MIN_ORTHO_HEIGHT = 2.5;
const MAX_ORTHO_HEIGHT = 40.0;
const DRAG_SENSITIVITY = 0.009;
const TAP_PICK_THRESHOLD_PX = 5;
const KEY_ORBIT_STEP = 0.12;

interface ListenerEntry {
  target: EventTarget;
  type: string;
  handler: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
}

export interface ViewportCameraControlsOptions {
  THREE: ViewportThreeModule;
  canvas: HTMLCanvasElement | null;
  enablePointerControls?: boolean;
  interactionMode?: InteractionMode;
  onResize?: (width: number, height: number) => void;
  getPickableObjects: () => readonly any[];
  onPickBody?: (hit: PickResult) => void;
  onDragStart?: (hit: PickResult) => boolean | void;
  onDragMove?: (worldPoint: { x: number; y: number; z: number }) => void;
  onDragEnd?: () => void;
  onCanvasClickPoint?: (
    worldPoint: { x: number; y: number; z: number },
    hit: PickResult | null,
  ) => void;
  onVisibilityChange?: (visible: boolean) => void;
  onCameraDirty?: () => void;
}

export class ViewportCameraControls {
  private readonly THREE: ViewportThreeModule;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly onResize?: (width: number, height: number) => void;
  private readonly getPickableObjects: () => readonly any[];
  private readonly onPickBody?: (hit: PickResult) => void;
  private readonly onDragStart?: (hit: PickResult) => boolean | void;
  private readonly onDragMove?: (worldPoint: { x: number; y: number; z: number }) => void;
  private readonly onDragEnd?: () => void;
  private readonly onCanvasClickPoint?: (
    worldPoint: { x: number; y: number; z: number },
    hit: PickResult | null,
  ) => void;
  private readonly onVisibilityChange?: (visible: boolean) => void;
  private readonly onCameraDirty?: () => void;

  private readonly perspectiveCamera: any;
  private readonly orthoCamera: any;
  private activeCamera: any;
  private interactionMode: InteractionMode = "orbit";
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
  private visible = true;

  private readonly listeners: ListenerEntry[] = [];
  private readonly observers = new Set<{ disconnect(): void }>();

  constructor(options: ViewportCameraControlsOptions) {
    this.THREE = options.THREE;
    this.canvas = options.canvas;
    this.interactionMode = options.interactionMode ?? "orbit";
    this.onResize = options.onResize;
    this.getPickableObjects = options.getPickableObjects;
    this.onPickBody = options.onPickBody;
    this.onDragStart = options.onDragStart;
    this.onDragMove = options.onDragMove;
    this.onDragEnd = options.onDragEnd;
    this.onCanvasClickPoint = options.onCanvasClickPoint;
    this.onVisibilityChange = options.onVisibilityChange;
    this.onCameraDirty = options.onCameraDirty;

    const T = this.THREE;
    this.perspectiveCamera = new T.PerspectiveCamera(45, 4 / 3, 0.1, 200);
    this.orthoCamera = new T.OrthographicCamera(-4, 4, 4, -4, 0.1, 100);
    this.activeCamera = this.perspectiveCamera;

    if (this.canvas && options.enablePointerControls !== false) {
      this.attachDomControls(this.canvas);
    }
  }

  setInteractionMode(mode: InteractionMode): void {
    this.interactionMode = mode;
  }

  getInteractionMode(): InteractionMode {
    return this.interactionMode;
  }

  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.listeners.push({ target, type, handler, options });
  }

  private intersectPointerWithPlane(
    clientX: number,
    clientY: number,
    planePoint: [number, number, number],
    planeNormal: [number, number, number],
  ): { x: number; y: number; z: number } | null {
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

    const o = ray.ray?.origin;
    const d = ray.ray?.direction;
    if (!o || !d) return null;

    const denom =
      d.x * planeNormal[0] + d.y * planeNormal[1] + d.z * planeNormal[2];
    if (Math.abs(denom) < 1e-6) return null;

    const t =
      ((planePoint[0] - o.x) * planeNormal[0] +
        (planePoint[1] - o.y) * planeNormal[1] +
        (planePoint[2] - o.z) * planeNormal[2]) /
      denom;
    if (t < 0 || !Number.isFinite(t)) return null;

    return {
      x: o.x + d.x * t,
      y: o.y + d.y * t,
      z: o.z + d.z * t,
    };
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

    let orbitDrag: { x: number; y: number; yaw: number; pitch: number } | null =
      null;
    let bodyDrag: {
      planePoint: [number, number, number];
      planeNormal: [number, number, number];
    } | null = null;

    this.addListener(canvas, "pointerdown", (ev) => {
      const e = ev as PointerEvent;
      canvas.setPointerCapture?.(e.pointerId);

      if (this.interactionMode === "drag" && this.onDragStart) {
        const hit = this.pickBody(e.clientX, e.clientY);
        if (hit) {
          const accepted = this.onDragStart(hit);
          if (accepted !== false) {
            // Camera-facing plane through the hit point
            const camPos = this.activeCamera.position;
            const nx = camPos.x - this.target[0];
            const ny = camPos.y - this.target[1];
            const nz = camPos.z - this.target[2];
            const len = Math.hypot(nx, ny, nz) || 1;
            bodyDrag = {
              planePoint: [hit.point.x, hit.point.y, hit.point.z],
              planeNormal: [nx / len, ny / len, nz / len],
            };
            orbitDrag = null;
            return;
          }
        }
      }

      orbitDrag = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch };
    });

    this.addListener(canvas, "pointermove", (ev) => {
      const e = ev as PointerEvent;
      if (bodyDrag) {
        const pt = this.intersectPointerWithPlane(
          e.clientX,
          e.clientY,
          bodyDrag.planePoint,
          bodyDrag.planeNormal,
        );
        if (pt) {
          this.onDragMove?.(pt);
          this.onCameraDirty?.();
        }
        return;
      }

      if (!orbitDrag) return;
      this.yaw = orbitDrag.yaw - (e.clientX - orbitDrag.x) * DRAG_SENSITIVITY;
      this.pitch = Math.max(
        MIN_PITCH,
        Math.min(
          MAX_PITCH,
          orbitDrag.pitch + (e.clientY - orbitDrag.y) * DRAG_SENSITIVITY,
        ),
      );
      this.updateTransform();
      this.onCameraDirty?.();
    });

    this.addListener(canvas, "pointercancel", () => {
      if (bodyDrag) {
        bodyDrag = null;
        this.onDragEnd?.();
      }
      orbitDrag = null;
    });

    this.addListener(canvas, "pointerup", (ev) => {
      const e = ev as PointerEvent;
      if (bodyDrag) {
        bodyDrag = null;
        this.onDragEnd?.();
        return;
      }
      if (!orbitDrag) return;
      const dist = Math.hypot(e.clientX - orbitDrag.x, e.clientY - orbitDrag.y);
      orbitDrag = null;
      if (dist > TAP_PICK_THRESHOLD_PX) return;

      const hit = this.pickBody(e.clientX, e.clientY);
      if (
        (this.interactionMode === "spawn" ||
          this.interactionMode === "impulse" ||
          this.interactionMode === "torque") &&
        this.onCanvasClickPoint
      ) {
        const worldPoint =
          hit?.point ??
          this.intersectPointerWithPlane(
            e.clientX,
            e.clientY,
            [this.target[0], Math.max(0.5, this.target[1]), this.target[2]],
            [0, 1, 0],
          ) ?? {
            x: this.target[0],
            y: Math.max(1.5, this.target[1]),
            z: this.target[2],
          };
        this.onCanvasClickPoint(worldPoint, hit);
        return;
      }

      if (hit) this.onPickBody?.(hit);
    });

    this.addListener(
      canvas,
      "wheel",
      (ev) => {
        const e = ev as WheelEvent;
        e.preventDefault();
        const factor = Math.exp(e.deltaY * 0.0012);
        if (this.activeCamera === this.orthoCamera) {
          this.orthoHeight = Math.max(
            MIN_ORTHO_HEIGHT,
            Math.min(MAX_ORTHO_HEIGHT, this.orthoHeight * factor),
          );
          this.updateProjection();
        } else {
          this.distance = Math.max(
            MIN_DISTANCE,
            Math.min(MAX_DISTANCE, this.distance * factor),
          );
          this.updateTransform();
        }
        this.onCameraDirty?.();
      },
      { passive: false },
    );

    this.addListener(canvas, "keydown", (ev) => {
      const e = ev as KeyboardEvent;
      switch (e.key) {
        case "ArrowLeft":
          this.yaw -= KEY_ORBIT_STEP;
          break;
        case "ArrowRight":
          this.yaw += KEY_ORBIT_STEP;
          break;
        case "ArrowUp":
          this.pitch = Math.min(MAX_PITCH, this.pitch + KEY_ORBIT_STEP);
          break;
        case "ArrowDown":
          this.pitch = Math.max(MIN_PITCH, this.pitch - KEY_ORBIT_STEP);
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
      this.updateTransform();
      this.onCameraDirty?.();
    });
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width || 800));
    const h = Math.max(1, Math.round(height || 600));
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.onResize?.(w, h);
    this.updateProjection();
  }

  setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = { ...preset };
    this.target = [...preset.target];
    const dx = preset.position[0] - preset.target[0];
    const dy = preset.position[1] - preset.target[1];
    const dz = preset.position[2] - preset.target[2];
    const dist = Math.hypot(dx, dy, dz) || 12;
    this.distance = Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, dist));
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, Math.asin(Math.max(-1, Math.min(1, dy / dist)))),
    );
    this.yaw = Math.atan2(dx, dz);
    this.orthoHeight = preset.orthoHeight ?? 8.6;

    if (preset.projection === "orthographic") {
      this.activeCamera = this.orthoCamera;
    } else {
      this.perspectiveCamera.fov = preset.fov ?? 45;
      this.activeCamera = this.perspectiveCamera;
    }
    this.updateProjection();
    this.updateTransform();
  }

  setTarget(x: number, y: number, z: number): void {
    this.target[0] = x;
    this.target[1] = y;
    this.target[2] = z;
    this.updateTransform();
  }

  setOrthoHeight(height: number): void {
    this.orthoHeight = Math.max(
      MIN_ORTHO_HEIGHT,
      Math.min(MAX_ORTHO_HEIGHT, height),
    );
    this.updateProjection();
  }

  setOrbit(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch));
    this.updateTransform();
  }

  updateProjection(): void {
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

  updateTransform(): void {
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

  isVisible(): boolean {
    return this.visible;
  }

  getActiveCamera(): any {
    return this.activeCamera;
  }

  pickBody(
    clientX: number,
    clientY: number,
    pickableObjects?: readonly any[],
  ): PickResult | null {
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

    const targets = pickableObjects ?? this.getPickableObjects();
    const hits = ray.intersectObjects(targets, false);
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

  getDomResourceCounts(): DomResourceCounts {
    return {
      listeners: this.listeners.length,
      observers: this.observers.size,
    };
  }

  dispose(): void {
    for (const obs of this.observers) {
      obs.disconnect();
    }
    this.observers.clear();

    for (const { target, type, handler, options } of this.listeners) {
      target.removeEventListener(type, handler, options);
    }
    this.listeners.length = 0;
  }
}
