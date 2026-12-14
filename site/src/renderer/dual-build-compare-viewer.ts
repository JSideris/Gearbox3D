import * as THREE from "three";
import type {
  ComparisonStepRecord,
  SceneRenderDescriptor,
  SerializedBodyVisual,
  SerializedFixtureShape,
} from "../compare/types.js";
import type { BodyStateSnapshot } from "../runner/scenario-runner.js";
import type { CameraPreset } from "../scenarios/types.js";
import type { TrackedResourceCounts } from "./types.js";

export type CompareViewMode = "split" | "ghost";

interface OrbitState {
  target: [number, number, number];
  radius: number;
  yaw: number;
  pitch: number;
  fov: number;
}

interface BuiltPane {
  kind: "baseline" | "candidate" | "ghost";
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  statusEl: HTMLElement;
  metricsEl: HTMLElement;
  primaryGroups: Map<number, THREE.Object3D>;
  ghostGroups?: Map<number, THREE.Object3D>;
}

const PALETTE_HEX = [0xff5416, 0x2563eb, 0x10b981, 0xf59e0b, 0x8b5cf6, 0x0891b2];
const STATIC_COLOR_HEX = 0x64748b;
const GHOST_BASELINE_HEX = 0x0284c7;

function orbitFromCameraPreset(preset: CameraPreset): OrbitState {
  const [px, py, pz] = preset.position;
  const [tx, ty, tz] = preset.target;
  const dx = px - tx;
  const dy = py - ty;
  const dz = pz - tz;
  const radius = Math.max(1.5, Math.hypot(dx, dy, dz));
  const pitch = Math.asin(Math.max(-0.98, Math.min(0.98, dy / radius)));
  const yaw = Math.atan2(dx, dz);
  return {
    target: [tx, ty, tz],
    radius,
    yaw,
    pitch,
    fov: preset.fov ?? 45,
  };
}

export class DualBuildCompareViewer {
  private readonly container: HTMLElement;
  private viewMode: CompareViewMode = "split";
  private descriptor: SceneRenderDescriptor | null = null;
  private lastRecord: ComparisonStepRecord | null = null;
  private baselineLabel = "Baseline";
  private candidateLabel = "Candidate";
  private panes: BuiltPane[] = [];

  private orbit: OrbitState = {
    target: [0, 2, 0],
    radius: 12,
    yaw: 0.45,
    pitch: 0.35,
    fov: 45,
  };

  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly textures = new Set<THREE.Texture>();
  private readonly listenerCleanups: Array<() => void> = [];
  private readonly observers = new Set<ResizeObserver>();

  constructor(container: HTMLElement) {
    this.container = container;
  }

  private trackGeometry<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.add(g);
    return g;
  }

  private trackMaterial<T extends THREE.Material>(m: T): T {
    this.materials.add(m);
    return m;
  }

  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.listenerCleanups.push(() => {
      target.removeEventListener(type, handler, options);
    });
  }

  getViewMode(): CompareViewMode {
    return this.viewMode;
  }

  setLabels(baselineLabel: string, candidateLabel: string): void {
    this.baselineLabel = baselineLabel;
    this.candidateLabel = candidateLabel;
  }

  setScene(
    descriptor: SceneRenderDescriptor | null,
    initialRecord: ComparisonStepRecord | null,
    preserveOrbit = false,
  ): void {
    this.descriptor = descriptor;
    this.lastRecord = initialRecord;
    if (descriptor && !preserveOrbit) {
      this.orbit = orbitFromCameraPreset(descriptor.camera);
    }
    this.rebuildPanes();
    if (initialRecord) {
      this.updateStep(initialRecord);
    }
  }

  setViewMode(mode: CompareViewMode): void {
    if (this.viewMode === mode && this.panes.length > 0) return;
    this.viewMode = mode;
    if (this.descriptor) {
      this.rebuildPanes();
      if (this.lastRecord) {
        this.updateStep(this.lastRecord);
      }
    }
  }

  setCameraPreset(preset: CameraPreset): void {
    this.orbit = orbitFromCameraPreset(preset);
    this.applyOrbitToAllPanes();
    this.renderAllPanes();
  }

  showUnavailable(message: string): void {
    this.clearPanes();
    this.descriptor = null;
    this.lastRecord = null;
    const card = document.createElement("div");
    card.className = "cmp-unavailable-stage";
    card.textContent = message;
    this.container.appendChild(card);
  }

  private createFixtureMesh(
    f: SerializedFixtureShape,
    material: THREE.Material,
  ): THREE.Mesh | null {
    let geom: THREE.BufferGeometry;
    switch (f.shape) {
      case "box": {
        const [w, h, d] = f.size ?? [1, 1, 1];
        geom = this.trackGeometry(new THREE.BoxGeometry(w, h, d));
        break;
      }
      case "sphere": {
        const r = f.radius ?? 0.5;
        geom = this.trackGeometry(new THREE.SphereGeometry(r, 16, 12));
        break;
      }
      case "capsule": {
        const r = f.radius ?? 0.35;
        const hh = f.halfHeight ?? 0.4;
        geom = this.trackGeometry(new THREE.CapsuleGeometry(r, hh * 2, 6, 12));
        break;
      }
      case "cylinder": {
        const r = f.radius ?? 0.4;
        const hh = f.halfHeight ?? 0.5;
        geom = this.trackGeometry(
          new THREE.CylinderGeometry(r, r, hh * 2, 16),
        );
        break;
      }
      case "plane": {
        geom = this.trackGeometry(new THREE.PlaneGeometry(80, 80));
        const mesh = new THREE.Mesh(geom, material);
        mesh.rotation.x = -Math.PI / 2;
        return mesh;
      }
      case "hull":
      case "mesh":
      case "heightfield": {
        if (!f.vertices || f.vertices.length < 9) {
          geom = this.trackGeometry(new THREE.BoxGeometry(0.8, 0.8, 0.8));
        } else {
          geom = this.trackGeometry(new THREE.BufferGeometry());
          geom.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(f.vertices, 3),
          );
          if (f.indices && f.indices.length >= 3) {
            geom.setIndex(f.indices);
          }
          geom.computeVertexNormals();
        }
        break;
      }
      default:
        geom = this.trackGeometry(new THREE.BoxGeometry(0.6, 0.6, 0.6));
        break;
    }
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.set(f.localPos[0], f.localPos[1], f.localPos[2]);
    mesh.quaternion.set(
      f.localQuat[0],
      f.localQuat[1],
      f.localQuat[2],
      f.localQuat[3],
    );
    return mesh;
  }

  private populateSceneBodies(
    scene: THREE.Scene,
    bodies: SerializedBodyVisual[],
    ghostStyle: boolean,
  ): Map<number, THREE.Object3D> {
    const groups = new Map<number, THREE.Object3D>();
    const ghostMat = ghostStyle
      ? this.trackMaterial(
          new THREE.MeshBasicMaterial({
            color: GHOST_BASELINE_HEX,
            wireframe: true,
            transparent: true,
            opacity: 0.42,
            depthWrite: false,
          }),
        )
      : null;

    const planeMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.9,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
      }),
    );

    for (const body of bodies) {
      if (body.hiddenInShowcase && body.fixtures.every((f) => f.shape === "plane")) {
        // Still render faint plane for spatial grounding on non-ghost layer
        if (!ghostStyle) {
          const pMesh = this.createFixtureMesh(body.fixtures[0], planeMat);
          if (pMesh) scene.add(pMesh);
        }
        continue;
      }
      if (body.hiddenInShowcase) continue;
      // In ghost mode, only ghost dynamic bodies (static environment is identical)
      if (ghostStyle && !body.isDynamic) continue;

      const colorHex =
        body.colorHex ??
        (body.isDynamic
          ? PALETTE_HEX[Math.abs(body.colorIndex) % PALETTE_HEX.length]
          : STATIC_COLOR_HEX);

      const hasDoubleSided = body.fixtures.some(
        (f) => f.shape === "mesh" || f.shape === "heightfield",
      );
      const bodyMat =
        ghostMat ??
        this.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: colorHex,
            roughness: body.isDynamic ? 0.42 : 0.78,
            metalness: body.isDynamic ? 0.08 : 0.04,
            side: hasDoubleSided ? THREE.DoubleSide : THREE.FrontSide,
          }),
        );

      const group = new THREE.Group();
      for (const f of body.fixtures) {
        if (f.shape === "plane") continue;
        const m = this.createFixtureMesh(f, bodyMat);
        if (m) group.add(m);
      }
      scene.add(group);
      groups.set(body.id, group);
    }

    return groups;
  }

  private createStageScene(descriptor: SceneRenderDescriptor): THREE.Scene {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f5f7);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.92);
    hemi.position.set(0, 30, 0);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(16, 28, 18);
    scene.add(dir);

    const amb = new THREE.AmbientLight(0xffffff, 0.25);
    scene.add(amb);

    const grid = new THREE.GridHelper(60, 30, 0x94a3b8, 0xdbe2ea);
    this.trackGeometry(grid.geometry);
    if (Array.isArray(grid.material)) {
      for (const m of grid.material) this.trackMaterial(m);
    } else {
      this.trackMaterial(grid.material);
    }
    scene.add(grid);

    if (descriptor.water) {
      const waterGeo = this.trackGeometry(new THREE.PlaneGeometry(80, 80));
      const waterMat = this.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x0ea5e9,
          transparent: true,
          opacity: 0.28,
          roughness: 0.2,
          side: THREE.DoubleSide,
        }),
      );
      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.rotation.x = -Math.PI / 2;
      waterMesh.position.y = descriptor.water.surfaceY;
      scene.add(waterMesh);
    }

    return scene;
  }

  private buildPaneCard(
    kind: BuiltPane["kind"],
    title: string,
    badgeText: string,
    descriptor: SceneRenderDescriptor,
  ): BuiltPane {
    const card = document.createElement("article");
    card.className = "cmp-view-card";
    card.setAttribute("data-view-pane", kind);

    const head = document.createElement("div");
    head.className = "cmp-view-card-head";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = badgeText;
    head.append(strong, badge);
    card.appendChild(head);

    const canvasWrap = document.createElement("div");
    canvasWrap.className = "cmp-canvas-wrap";
    const canvas = document.createElement("canvas");
    canvas.className = "cmp-canvas ready";
    canvasWrap.appendChild(canvas);
    card.appendChild(canvasWrap);

    const foot = document.createElement("div");
    foot.className = "cmp-view-card-foot";
    const statusEl = document.createElement("span");
    statusEl.className = "mono";
    statusEl.textContent = "Step 0";
    const metricsEl = document.createElement("span");
    metricsEl.className = "mono mono-dim";
    metricsEl.textContent = "Ready";
    foot.append(statusEl, metricsEl);
    card.appendChild(foot);

    this.container.appendChild(card);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const width = Math.max(180, canvasWrap.clientWidth || 300);
    const height = Math.max(180, canvasWrap.clientHeight || 260);
    renderer.setSize(width, height, false);

    const camera = new THREE.PerspectiveCamera(
      this.orbit.fov,
      width / height,
      0.1,
      800,
    );

    const scene = this.createStageScene(descriptor);
    const primaryGroups = this.populateSceneBodies(
      scene,
      descriptor.bodies,
      false,
    );
    const ghostGroups =
      kind === "ghost"
        ? this.populateSceneBodies(scene, descriptor.bodies, true)
        : undefined;

    const pane: BuiltPane = {
      kind,
      renderer,
      scene,
      camera,
      canvas,
      statusEl,
      metricsEl,
      primaryGroups,
      ghostGroups,
    };

    this.attachSyncedCameraControls(canvas);
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        const w = Math.max(180, canvasWrap.clientWidth || 320);
        const h = Math.max(180, canvasWrap.clientHeight || 260);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      });
      ro.observe(canvasWrap);
      this.observers.add(ro);
    }

    return pane;
  }

  private rebuildPanes(): void {
    this.clearPanes();
    const desc = this.descriptor;
    if (!desc) return;

    this.container.setAttribute("data-view-mode", this.viewMode);

    if (this.viewMode === "split") {
      this.panes.push(
        this.buildPaneCard("baseline", `Baseline · ${this.baselineLabel}`, "BASELINE", desc),
        this.buildPaneCard("candidate", `Candidate · ${this.candidateLabel}`, "CANDIDATE", desc),
      );
    } else {
      this.panes.push(
        this.buildPaneCard(
          "ghost",
          `Ghost Overlay · Solid Candidate vs. Wireframe Baseline`,
          "GHOST OVERLAY",
          desc,
        ),
      );
    }

    this.applyOrbitToAllPanes();
    this.renderAllPanes();
  }

  private attachSyncedCameraControls(canvas: HTMLCanvasElement): void {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    this.addListener(canvas, "pointerdown", (ev: Event) => {
      const pe = ev as PointerEvent;
      dragging = true;
      lastX = pe.clientX;
      lastY = pe.clientY;
      canvas.setPointerCapture?.(pe.pointerId);
    });
    this.addListener(canvas, "pointermove", (ev: Event) => {
      if (!dragging) return;
      const pe = ev as PointerEvent;
      const dx = pe.clientX - lastX;
      const dy = pe.clientY - lastY;
      lastX = pe.clientX;
      lastY = pe.clientY;
      this.orbit.yaw -= dx * 0.008;
      this.orbit.pitch = Math.max(
        -1.45,
        Math.min(1.45, this.orbit.pitch + dy * 0.008),
      );
      this.applyOrbitToAllPanes();
      this.renderAllPanes();
    });
    const endDrag = () => {
      dragging = false;
    };
    this.addListener(canvas, "pointerup", endDrag);
    this.addListener(canvas, "pointercancel", endDrag);
    this.addListener(
      canvas,
      "wheel",
      (ev: Event) => {
        const we = ev as WheelEvent;
        we.preventDefault();
        const factor = we.deltaY > 0 ? 1.1 : 0.9;
        this.orbit.radius = Math.max(
          1.5,
          Math.min(300, this.orbit.radius * factor),
        );
        this.applyOrbitToAllPanes();
        this.renderAllPanes();
      },
      { passive: false },
    );
  }

  private applyOrbitToAllPanes(): void {
    const [tx, ty, tz] = this.orbit.target;
    const cp = Math.cos(this.orbit.pitch);
    const px = tx + this.orbit.radius * cp * Math.sin(this.orbit.yaw);
    const py = ty + this.orbit.radius * Math.sin(this.orbit.pitch);
    const pz = tz + this.orbit.radius * cp * Math.cos(this.orbit.yaw);

    for (const pane of this.panes) {
      pane.camera.fov = this.orbit.fov;
      pane.camera.position.set(px, py, pz);
      pane.camera.lookAt(tx, ty, tz);
      pane.camera.updateProjectionMatrix();
    }
  }

  private applyBodiesToMap(
    map: Map<number, THREE.Object3D>,
    bodies: BodyStateSnapshot[],
  ): void {
    for (const b of bodies) {
      const id = b.id ?? b.internalId;
      const obj = map.get(id);
      if (!obj) continue;
      obj.position.set(b.x, b.y, b.z);
      obj.quaternion.set(b.qx, b.qy, b.qz, b.qw);
    }
  }

  updateStep(record: ComparisonStepRecord): void {
    this.lastRecord = record;
    for (const pane of this.panes) {
      if (pane.kind === "baseline") {
        this.applyBodiesToMap(pane.primaryGroups, record.baseline.bodies);
        pane.statusEl.textContent = `Step ${record.baseline.step} · t=${record.baseline.simTimeSec.toFixed(2)}s · ${record.baseline.allInvariantsPassed ? "PASS" : "FAIL"}`;
        pane.metricsEl.textContent = `step ${record.baseline.physicsStepMs.toFixed(2)} ms`;
      } else if (pane.kind === "candidate") {
        this.applyBodiesToMap(pane.primaryGroups, record.candidate.bodies);
        pane.statusEl.textContent = `Step ${record.candidate.step} · t=${record.candidate.simTimeSec.toFixed(2)}s · ${record.candidate.allInvariantsPassed ? "PASS" : "FAIL"}`;
        pane.metricsEl.textContent = `Δpos max ${record.diff.maxPositionDiffM.toExponential(2)} m`;
      } else {
        this.applyBodiesToMap(pane.primaryGroups, record.candidate.bodies);
        if (pane.ghostGroups) {
          this.applyBodiesToMap(pane.ghostGroups, record.baseline.bodies);
        }
        pane.statusEl.textContent = `Tick ${record.step} · t=${record.simTimeSec.toFixed(2)}s · max Δpos ${record.diff.maxPositionDiffM.toExponential(2)} m`;
        pane.metricsEl.textContent = `RMS ${record.diff.rmsPositionDiffM.toExponential(2)} m · Δrot ${record.diff.maxOrientationDiffDeg.toFixed(2)}°`;
      }
      pane.renderer.render(pane.scene, pane.camera);
    }
  }

  private renderAllPanes(): void {
    for (const pane of this.panes) {
      pane.renderer.render(pane.scene, pane.camera);
    }
  }

  private clearPanes(): void {
    for (const cleanup of this.listenerCleanups) cleanup();
    this.listenerCleanups.length = 0;

    for (const obs of this.observers) obs.disconnect();
    this.observers.clear();

    for (const pane of this.panes) {
      pane.renderer.dispose();
    }
    this.panes = [];

    for (const g of this.geometries) g.dispose();
    this.geometries.clear();

    for (const m of this.materials) m.dispose();
    this.materials.clear();

    for (const t of this.textures) t.dispose();
    this.textures.clear();

    this.container.innerHTML = "";
  }

  getResourceCounts(): TrackedResourceCounts {
    return {
      geometries: this.geometries.size,
      materials: this.materials.size,
      textures: this.textures.size,
      listeners: this.listenerCleanups.length,
      observers: this.observers.size,
    };
  }

  dispose(): void {
    this.clearPanes();
    this.descriptor = null;
    this.lastRecord = null;
  }
}
