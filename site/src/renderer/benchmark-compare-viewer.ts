import * as THREE from "three";
import { ADAPTER_DESCRIPTORS, loadAdapter } from "../adapters/registry.js";
import type {
  AdapterBodyPose,
  AdapterWorld,
  AdapterWorldConfig,
  EngineId,
} from "../adapters/types.js";
import type {
  BenchmarkProfile,
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../benchmarks/types.js";
import { createSeededRng } from "../scenarios/prng.js";
import type { CameraPreset } from "../scenarios/types.js";
import type { TrackedResourceCounts } from "./types.js";

export interface CompareStartOptions {
  workload: BenchmarkWorkloadDefinition;
  engines: EngineId[];
  profile: BenchmarkProfile;
  seed: number;
}

export interface CompareStepResult {
  step: number;
  perEngineSteps: Record<string, number>;
  poses: Record<string, Record<number, AdapterBodyPose | null>>;
}

interface InstancedGroup {
  mesh: THREE.InstancedMesh;
  entries: Array<{ id: number; scale: [number, number, number] }>;
}

interface ViewportPane {
  engineId: EngineId;
  engineName: string;
  world: AdapterWorld;
  state: WorkloadState;
  stepCount: number;
  cardEl: HTMLElement;
  canvas: HTMLCanvasElement;
  statusEl: HTMLElement;
  metricsEl: HTMLElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  instancedGroups: InstancedGroup[];
  singleMeshes: Map<number, THREE.Mesh>;
  springLines: THREE.LineSegments | null;
  springPositions: Float32Array | null;
}

interface OrbitState {
  target: [number, number, number];
  radius: number;
  yaw: number;
  pitch: number;
  fov: number;
}

function orbitFromCameraPreset(preset: CameraPreset): OrbitState {
  const [px, py, pz] = preset.position;
  const [tx, ty, tz] = preset.target;
  const dx = px - tx;
  const dy = py - ty;
  const dz = pz - tz;
  const radius = Math.max(2, Math.hypot(dx, dy, dz));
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

function buildWorldConfigForCompare(
  workload: BenchmarkWorkloadDefinition,
  profile: BenchmarkProfile,
): AdapterWorldConfig {
  if (profile === "defaults") {
    return {
      gravity: workload.matchedWorkloadConfig.gravity ?? [0, -9.81, 0],
      dt: workload.dt,
      useEngineDefaults: true,
    };
  }
  return {
    ...workload.matchedWorkloadConfig,
    dt: workload.dt,
    useEngineDefaults: false,
  };
}

export class BenchmarkCompareViewer {
  private readonly container: HTMLElement;
  private panes: ViewportPane[] = [];
  private activeWorkload: BenchmarkWorkloadDefinition | null = null;
  private activeProfile: BenchmarkProfile = "matched-workload";
  private activeSeed = 1;
  private activeEngines: EngineId[] = [];
  private step = 0;
  private playing = false;
  private rafId: number | null = null;
  private orbit: OrbitState = {
    target: [0, 2, 0],
    radius: 14,
    yaw: 0.4,
    pitch: 0.35,
    fov: 45,
  };

  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly textures = new Set<THREE.Texture>();
  private readonly listenerCleanups: Array<() => void> = [];
  private readonly observers = new Set<ResizeObserver>();

  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchMat = new THREE.Matrix4();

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

  async start(opts: CompareStartOptions): Promise<{
    engines: EngineId[];
    step: number;
  }> {
    this.clearPanes();
    this.activeWorkload = opts.workload;
    this.activeProfile = opts.profile;
    this.activeSeed = opts.seed;
    this.activeEngines = [...opts.engines];
    this.step = 0;
    this.orbit = orbitFromCameraPreset(opts.workload.camera);

    const worldConfig = buildWorldConfigForCompare(opts.workload, opts.profile);
    this.container.innerHTML = "";
    this.container.setAttribute(
      "data-pane-count",
      String(Math.max(1, opts.engines.length)),
    );

    const startedEngines: EngineId[] = [];

    for (const engineId of opts.engines) {
      const desc = ADAPTER_DESCRIPTORS[engineId];
      const adapter = await loadAdapter(engineId);
      const initRes = await adapter.init({ mode: "auto" });

      const capCheck = adapter.supports(opts.workload.requiredCapabilities);
      if (!capCheck.ok) {
        const card = document.createElement("article");
        card.className = "compare-card compare-card-unsupported";
        card.innerHTML = `
          <div class="compare-card-head">
            <strong>${desc.name}</strong>
            <span class="badge badge-warn">UNSUPPORTED</span>
          </div>
          <div class="compare-unsupported-body">
            <p>${capCheck.unsupported.map((u) => `${u.capability}: ${u.reason}`).join("; ")}</p>
          </div>
        `;
        this.container.appendChild(card);
        continue;
      }

      const world = adapter.createWorld(worldConfig);
      const state = opts.workload.setup(world, {
        seed: opts.seed,
        rng: createSeededRng(opts.seed),
        dt: opts.workload.dt,
        profile: opts.profile,
        engineId,
      });

      const cardEl = document.createElement("article");
      cardEl.className = "compare-card";
      cardEl.setAttribute("data-engine", engineId);

      const headEl = document.createElement("div");
      headEl.className = "compare-card-head";
      headEl.innerHTML = `
        <strong>${desc.name} <span class="mono-dim">v${adapter.version}</span></strong>
        <span class="badge">${initRes.actualMode.toUpperCase()}</span>
      `;
      cardEl.appendChild(headEl);

      const canvasWrap = document.createElement("div");
      canvasWrap.className = "compare-canvas-wrap";
      const canvas = document.createElement("canvas");
      canvas.className = "compare-canvas ready";
      canvasWrap.appendChild(canvas);
      cardEl.appendChild(canvasWrap);

      const footEl = document.createElement("div");
      footEl.className = "compare-card-foot";
      const statusEl = document.createElement("div");
      statusEl.className = "compare-status mono";
      const metricsEl = document.createElement("div");
      metricsEl.className = "compare-metrics mono";
      footEl.appendChild(statusEl);
      footEl.appendChild(metricsEl);
      cardEl.appendChild(footEl);
      this.container.appendChild(cardEl);

      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xf4f5f7);

      const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.9);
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

      const width = Math.max(240, canvasWrap.clientWidth || 360);
      const height = Math.max(200, canvasWrap.clientHeight || 280);
      renderer.setSize(width, height, false);
      const camera = new THREE.PerspectiveCamera(
        this.orbit.fov,
        width / height,
        0.1,
        800,
      );

      const { instancedGroups, singleMeshes, springLines, springPositions } =
        this.buildSceneObjects(scene, state);

      const pane: ViewportPane = {
        engineId,
        engineName: desc.name,
        world,
        state,
        stepCount: 0,
        cardEl,
        canvas,
        statusEl,
        metricsEl,
        renderer,
        scene,
        camera,
        instancedGroups,
        singleMeshes,
        springLines,
        springPositions,
      };
      this.panes.push(pane);
      startedEngines.push(engineId);

      this.attachSyncedCameraControls(canvas);
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
          const w = Math.max(160, canvasWrap.clientWidth || 320);
          const h = Math.max(160, canvasWrap.clientHeight || 240);
          renderer.setSize(w, h, false);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          this.renderPane(pane);
        });
        ro.observe(canvasWrap);
        this.observers.add(ro);
      }
    }

    this.applyOrbitToAllPanes();
    this.syncAllPanesVisuals();
    return { engines: startedEngines, step: this.step };
  }

  private buildSceneObjects(
    scene: THREE.Scene,
    state: WorkloadState,
  ): {
    instancedGroups: InstancedGroup[];
    singleMeshes: Map<number, THREE.Mesh>;
    springLines: THREE.LineSegments | null;
    springPositions: Float32Array | null;
  } {
    const instancedGroups: InstancedGroup[] = [];
    const singleMeshes = new Map<number, THREE.Mesh>();

    const boxes: VisualBodyDescriptor[] = [];
    const spheres: VisualBodyDescriptor[] = [];
    const others: VisualBodyDescriptor[] = [];

    for (const v of state.visuals) {
      if (v.shape === "box") boxes.push(v);
      else if (v.shape === "sphere") spheres.push(v);
      else others.push(v);
    }

    // Instanced boxes
    if (boxes.length > 0) {
      const geo = this.trackGeometry(new THREE.BoxGeometry(1, 1, 1));
      const mat = this.trackMaterial(
        new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.08 }),
      );
      const mesh = new THREE.InstancedMesh(geo, mat, boxes.length);
      const color = new THREE.Color();
      const entries: InstancedGroup["entries"] = [];
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        color.setHex(b.colorHex);
        mesh.setColorAt(i, color);
        entries.push({ id: b.id, scale: b.size ?? [1, 1, 1] });
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      instancedGroups.push({ mesh, entries });
    }

    // Instanced spheres
    if (spheres.length > 0) {
      const geo = this.trackGeometry(new THREE.SphereGeometry(1, 14, 10));
      const mat = this.trackMaterial(
        new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.1 }),
      );
      const mesh = new THREE.InstancedMesh(geo, mat, spheres.length);
      const color = new THREE.Color();
      const entries: InstancedGroup["entries"] = [];
      for (let i = 0; i < spheres.length; i++) {
        const s = spheres[i];
        const r = s.radius ?? 0.5;
        color.setHex(s.colorHex);
        mesh.setColorAt(i, color);
        entries.push({ id: s.id, scale: [r, r, r] });
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      instancedGroups.push({ mesh, entries });
    }

    // Individual non-instanced descriptors (plane, capsule, cylinder, triangle-mesh)
    for (const v of others) {
      let geo: THREE.BufferGeometry;
      let mat: THREE.Material;
      if (v.shape === "plane") {
        geo = this.trackGeometry(new THREE.PlaneGeometry(80, 80));
        mat = this.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: v.colorHex,
            roughness: 0.9,
            transparent: true,
            opacity: 0.2,
            side: THREE.DoubleSide,
          }),
        );
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        scene.add(mesh);
        // Planes stay anchored at y=0 (world pose handled if dynamic)
        continue;
      } else if (v.shape === "capsule") {
        geo = this.trackGeometry(
          new THREE.CapsuleGeometry(v.radius ?? 0.3, (v.halfHeight ?? 0.4) * 2, 6, 12),
        );
        mat = this.trackMaterial(
          new THREE.MeshStandardMaterial({ color: v.colorHex, roughness: 0.45 }),
        );
      } else if (v.shape === "cylinder") {
        geo = this.trackGeometry(
          new THREE.CylinderGeometry(
            v.radius ?? 0.4,
            v.radius ?? 0.4,
            (v.halfHeight ?? 0.5) * 2,
            14,
          ),
        );
        mat = this.trackMaterial(
          new THREE.MeshStandardMaterial({ color: v.colorHex, roughness: 0.45 }),
        );
      } else {
        // triangle-mesh
        geo = this.trackGeometry(new THREE.BufferGeometry());
        geo.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(v.vertices ?? [], 3),
        );
        if (v.indices && v.indices.length > 0) {
          geo.setIndex(v.indices);
        }
        geo.computeVertexNormals();
        mat = this.trackMaterial(
          new THREE.MeshStandardMaterial({
            color: v.colorHex,
            roughness: 0.75,
            wireframe: false,
            side: THREE.DoubleSide,
          }),
        );
      }
      const mesh = new THREE.Mesh(geo, mat);
      scene.add(mesh);
      singleMeshes.set(v.id, mesh);
    }

    let springLines: THREE.LineSegments | null = null;
    let springPositions: Float32Array | null = null;
    if (state.springs && state.springs.length > 0) {
      springPositions = new Float32Array(state.springs.length * 6);
      const geo = this.trackGeometry(new THREE.BufferGeometry());
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(springPositions, 3),
      );
      const mat = this.trackMaterial(
        new THREE.LineBasicMaterial({ color: 0x475569 }),
      );
      springLines = new THREE.LineSegments(geo, mat);
      scene.add(springLines);
    }

    return { instancedGroups, singleMeshes, springLines, springPositions };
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
        this.orbit.radius = Math.max(2, Math.min(300, this.orbit.radius * factor));
        this.applyOrbitToAllPanes();
        this.renderAllPanes();
      },
      { passive: false },
    );
  }

  setCameraPreset(preset: CameraPreset): void {
    this.orbit = orbitFromCameraPreset(preset);
    this.applyOrbitToAllPanes();
    this.renderAllPanes();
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

  stepMany(steps: number): CompareStepResult {
    const workload = this.activeWorkload;
    if (!workload) {
      return { step: this.step, perEngineSteps: {}, poses: {} };
    }
    const count = Math.max(0, Math.trunc(steps));
    for (let i = 0; i < count; i++) {
      this.step++;
      for (const pane of this.panes) {
        if (workload.runStep) {
          workload.runStep(pane.world, pane.state, this.step);
        } else {
          pane.world.step();
        }
        workload.sampleStep?.(pane.world, pane.state, this.step);
        pane.stepCount = this.step;
      }
    }
    this.syncAllPanesVisuals();
    return this.getSnapshot();
  }

  getSnapshot(): CompareStepResult {
    const perEngineSteps: Record<string, number> = {};
    const poses: Record<string, Record<number, AdapterBodyPose | null>> = {};
    for (const pane of this.panes) {
      perEngineSteps[pane.engineId] = pane.stepCount;
      const sampleIds = pane.state.dynamicBodyIds.slice(0, 8);
      const map: Record<number, AdapterBodyPose | null> = {};
      for (const id of sampleIds) {
        map[id] = pane.world.getBodyPose(id);
      }
      poses[pane.engineId] = map;
    }
    return { step: this.step, perEngineSteps, poses };
  }

  play(): void {
    if (this.playing || this.panes.length === 0) return;
    this.playing = true;
    const tick = () => {
      if (!this.playing) return;
      this.stepMany(1);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  pause(): void {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  async reset(): Promise<void> {
    this.pause();
    if (!this.activeWorkload) return;
    await this.start({
      workload: this.activeWorkload,
      engines: this.activeEngines,
      profile: this.activeProfile,
      seed: this.activeSeed,
    });
  }

  private syncAllPanesVisuals(): void {
    const workload = this.activeWorkload;
    for (const pane of this.panes) {
      for (const group of pane.instancedGroups) {
        for (let i = 0; i < group.entries.length; i++) {
          const entry = group.entries[i];
          const pose = pane.world.getBodyPose(entry.id);
          if (!pose) continue;
          this.scratchPos.set(pose.x, pose.y, pose.z);
          this.scratchQuat.set(pose.qx, pose.qy, pose.qz, pose.qw);
          this.scratchScale.set(entry.scale[0], entry.scale[1], entry.scale[2]);
          this.scratchMat.compose(
            this.scratchPos,
            this.scratchQuat,
            this.scratchScale,
          );
          group.mesh.setMatrixAt(i, this.scratchMat);
        }
        group.mesh.instanceMatrix.needsUpdate = true;
      }

      for (const [id, mesh] of pane.singleMeshes.entries()) {
        const pose = pane.world.getBodyPose(id);
        if (!pose) continue;
        mesh.position.set(pose.x, pose.y, pose.z);
        mesh.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
      }

      if (pane.springLines && pane.springPositions && pane.state.springs) {
        const arr = pane.springPositions;
        for (let i = 0; i < pane.state.springs.length; i++) {
          const sp = pane.state.springs[i];
          const pa = pane.world.getBodyPose(sp.bodyAId);
          const pb = pane.world.getBodyPose(sp.bodyBId);
          if (!pa || !pb) continue;
          const off = i * 6;
          arr[off] = pa.x;
          arr[off + 1] = pa.y;
          arr[off + 2] = pa.z;
          arr[off + 3] = pb.x;
          arr[off + 4] = pb.y;
          arr[off + 5] = pb.z;
        }
        const posAttr = pane.springLines.geometry.attributes.position;
        if (posAttr) posAttr.needsUpdate = true;
      }

      const active = pane.world.getActiveBodyCount();
      const sleeping = pane.world.getSleepingBodyCount();
      pane.statusEl.textContent = `Step ${pane.stepCount} · Active ${active} · Sleeping ${sleeping}`;

      if (workload) {
        const meas = workload.measure(pane.world, pane.state, pane.stepCount);
        const topEntries = Object.entries(meas)
          .filter(([k]) => !k.startsWith("active") && !k.startsWith("sleeping"))
          .slice(0, 3)
          .map(([k, v]) => `${k}: ${Number.isFinite(v) ? v.toFixed(3) : "NaN"}`)
          .join(" | ");
        pane.metricsEl.textContent = topEntries || "Ready";
      }

      this.renderPane(pane);
    }
  }

  private renderPane(pane: ViewportPane): void {
    pane.renderer.render(pane.scene, pane.camera);
  }

  private renderAllPanes(): void {
    for (const pane of this.panes) {
      this.renderPane(pane);
    }
  }

  private clearPanes(): void {
    this.pause();

    for (const cleanup of this.listenerCleanups) cleanup();
    this.listenerCleanups.length = 0;

    for (const obs of this.observers) obs.disconnect();
    this.observers.clear();

    for (const pane of this.panes) {
      for (const group of pane.instancedGroups) {
        group.mesh.dispose();
      }
      pane.world.destroy();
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
    this.activeWorkload = null;
  }
}
