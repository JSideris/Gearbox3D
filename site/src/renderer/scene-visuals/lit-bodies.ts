import type { Body } from "../../../../typescript/src/Body.js";
import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { World } from "../../../../typescript/src/world.js";
import type { RewindFrame } from "../../runner/rewind-buffer.js";
import type { VisualHint } from "../../scenarios/types.js";
import type { ViewportThreeModule } from "../types.js";
import type { ViewportStage } from "../viewport-stage.js";
import {
  createFixtureGeometryAndScale,
  normalizeQuat,
} from "./fixture-geometry.js";

export const ISLAND_PALETTE_HEX = [
  0xff4b06, 0x0ea5e9, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899, 0x14b8a6,
  0x84cc16, 0xf97316, 0x6366f1, 0xe11d48, 0x06b6d4,
];

interface InstancedBatch {
  mesh: any;
  bodyIds: number[];
  scales: Array<[number, number, number]>;
  hasTintApplied: boolean;
}

interface ColorableMeshRef {
  mesh: any;
  baseMaterial: any;
  activeTintKey: string;
}

interface IndividualEntry {
  mesh: any;
  bodyId: number;
  isDynamic: boolean;
  colorables: ColorableMeshRef[];
}

export class LitBodyVisuals {
  private readonly THREE: ViewportThreeModule;
  private readonly stage: ViewportStage;

  private instancedBatches: InstancedBatch[] = [];
  private individualEntries: IndividualEntry[] = [];
  private pickableObjects: any[] = [];
  private islandMaterials = new Map<number, any>();

  // Preallocated hot-loop scratch objects (zero per-frame heap allocations)
  private readonly scratchPos: any;
  private readonly scratchQuat: any;
  private readonly scratchPrevQuat: any;
  private readonly scratchNextQuat: any;
  private readonly scratchScale: any;
  private readonly scratchMat: any;
  private readonly scratchColorAwake: any | null;
  private readonly scratchColorSleep: any | null;
  private readonly scratchColorIsland: any | null;
  private readonly scratchRewindMap = new Map<number, number>();

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.THREE = THREE;
    this.stage = stage;

    this.scratchPos = new THREE.Vector3(0, 0, 0);
    this.scratchQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchPrevQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchNextQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchScale = new THREE.Vector3(1, 1, 1);
    this.scratchMat = new THREE.Matrix4();
    this.scratchColorAwake = THREE.Color ? new THREE.Color(0xffffff) : null;
    this.scratchColorSleep = THREE.Color ? new THREE.Color(0x889cb3) : null;
    this.scratchColorIsland = THREE.Color ? new THREE.Color(0xffffff) : null;
  }

  build(world: World, hints: ReadonlyMap<number, VisualHint>): void {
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
        body.fixtures.length === 1 &&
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
        this.createBodyVisual(world, body, hint);
      }
    }

    // Fallback visuals for bodies without explicit visual hints
    world.iterateBodies((b) => {
      const id = b.id;
      if (id === undefined || seenBodyIds.has(id)) return;
      if (b.fixtures.length === 0) return;
      if (b.fixtures.length === 1 && b.fixtures[0].shape === SHAPES.PLANE) {
        return;
      }
      this.createBodyVisual(world, b, {
        bodyId: id,
        shape: b.fixtures.length > 1 ? "compound" : "box",
        colorIndex: id % 3,
      });
    });

    // Materialize InstancedMeshes for batched groups
    for (const g of groups.values()) {
      const geom =
        g.shape === "sphere"
          ? this.stage.sharedSphereGeometry
          : this.stage.sharedCubeGeometry;
      const mat = this.stage.resolveMaterial(g.colorHex, g.colorIndex);
      const mesh = new T.InstancedMesh!(geom, mat, g.bodyIds.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { instancedBodyIds: g.bodyIds };
      this.stage.litGroup.add(mesh);
      this.instancedBatches.push({
        mesh,
        bodyIds: g.bodyIds,
        scales: g.scales,
        hasTintApplied: false,
      });
      this.pickableObjects.push(mesh);
    }
  }

  private createBodyVisual(world: World, body: Body, hint: VisualHint): void {
    const T = this.THREE;
    const isDynamic = body.type === BODY_TYPES.DYNAMIC_OBJECT;
    const isCompound = body.fixtures.length > 1 || hint.shape === "compound";

    if (isCompound && body.fixtures.length > 0) {
      const group = new T.Group();
      group.userData = { bodyId: hint.bodyId };
      const colorables: ColorableMeshRef[] = [];

      body.fixtures.forEach((f, idx) => {
        if (f.shape === SHAPES.PLANE) return;
        const { geom, scale, flatShading, doubleSide } =
          createFixtureGeometryAndScale(this.THREE, this.stage, world, f);
        const childColorIdx = ((hint.colorIndex ?? 0) + idx) % 3;
        const mat = this.stage.resolveMaterial(
          idx === 0 ? hint.colorHex : undefined,
          childColorIdx,
          {
            flatShading,
            doubleSide,
            transparent: f.isSensor,
            opacity: f.isSensor ? 0.35 : 1.0,
            wireframe: f.isSensor,
          },
        );
        const child = new T.Mesh(geom, mat);
        child.scale?.set(scale[0], scale[1], scale[2]);
        child.position.set(f.localX, f.localY, f.localZ);
        const [lqx, lqy, lqz, lqw] = normalizeQuat(
          f.localQx,
          f.localQy,
          f.localQz,
          f.localQw,
        );
        child.quaternion.set(lqx, lqy, lqz, lqw);
        child.castShadow = !f.isSensor;
        child.receiveShadow = true;
        child.userData = { bodyId: hint.bodyId };
        group.add(child);
        this.pickableObjects.push(child);
        colorables.push({ mesh: child, baseMaterial: mat, activeTintKey: "base" });
      });

      this.stage.litGroup.add(group);
      this.individualEntries.push({
        mesh: group,
        bodyId: hint.bodyId,
        isDynamic,
        colorables,
      });
      return;
    }

    // Single-fixture body
    const f0 = body.fixtures[0];
    let geom: any;
    let scale: [number, number, number] = [1, 1, 1];
    let flatShading = false;
    let doubleSide = false;

    if (
      f0 &&
      (f0.shape === SHAPES.CONVEX_HULL ||
        f0.shape === SHAPES.TRIANGLE_MESH ||
        f0.shape === SHAPES.HEIGHTFIELD ||
        hint.shape === "hull" ||
        hint.shape === "mesh" ||
        hint.shape === "heightfield")
    ) {
      const built = createFixtureGeometryAndScale(
        this.THREE,
        this.stage,
        world,
        f0,
      );
      geom = built.geom;
      scale = built.scale;
      flatShading = built.flatShading;
      doubleSide = built.doubleSide;
    } else if (f0 && hint.shape === "box" && !hint.size) {
      const built = createFixtureGeometryAndScale(
        this.THREE,
        this.stage,
        world,
        f0,
      );
      geom = built.geom;
      scale = built.scale;
    } else {
      switch (hint.shape) {
        case "sphere": {
          geom = this.stage.sharedSphereGeometry;
          const d = (hint.radius ?? f0?.radius ?? 0.5) * 2;
          scale = [d, d, d];
          break;
        }
        case "box":
          geom = this.stage.sharedCubeGeometry;
          scale = hint.size ?? [
            (f0?.hx ?? 0.5) * 2,
            (f0?.hy ?? 0.5) * 2,
            (f0?.hz ?? 0.5) * 2,
          ];
          break;
        case "cylinder":
          geom = this.stage.trackSceneGeometry(
            new T.CylinderGeometry(
              hint.radius ?? f0?.radius ?? 0.5,
              hint.radius ?? f0?.radius ?? 0.5,
              (hint.halfHeight ?? f0?.halfHeight ?? 0.5) * 2,
              24,
            ),
          );
          break;
        case "capsule": {
          const r = hint.radius ?? f0?.radius ?? 0.5;
          const hh = hint.halfHeight ?? f0?.halfHeight ?? 0.5;
          geom = this.stage.trackSceneGeometry(
            T.CapsuleGeometry
              ? new T.CapsuleGeometry(r, hh * 2, 8, 16)
              : new T.CylinderGeometry(r, r, (hh + r) * 2, 16),
          );
          break;
        }
        default:
          if (f0) {
            const built = createFixtureGeometryAndScale(
              this.THREE,
              this.stage,
              world,
              f0,
            );
            geom = built.geom;
            scale = built.scale;
            flatShading = built.flatShading;
            doubleSide = built.doubleSide;
          } else {
            geom = this.stage.sharedCubeGeometry;
            scale = hint.size ?? [1, 1, 1];
          }
          break;
      }
    }

    const isSensor = Boolean(f0?.isSensor);
    const mat = this.stage.resolveMaterial(hint.colorHex, hint.colorIndex ?? 0, {
      flatShading,
      doubleSide,
      transparent: isSensor,
      opacity: isSensor ? 0.35 : 1.0,
      wireframe: isSensor,
    });
    const mesh = new T.Mesh(geom, mat);
    mesh.scale?.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = !isSensor && body.type !== BODY_TYPES.FIXED_OBJECT;
    mesh.receiveShadow = true;
    mesh.userData = { bodyId: hint.bodyId };
    this.stage.litGroup.add(mesh);
    this.individualEntries.push({
      mesh,
      bodyId: hint.bodyId,
      isDynamic,
      colorables: [{ mesh, baseMaterial: mat, activeTintKey: "base" }],
    });
    this.pickableObjects.push(mesh);
  }

  private getIslandMaterial(hex: number): any {
    let mat = this.islandMaterials.get(hex);
    if (!mat) {
      mat = this.stage.trackSceneMaterial(
        new this.THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.35,
          metalness: 0.1,
        }),
      );
      this.islandMaterials.set(hex, mat);
    }
    return mat;
  }

  /**
   * Synchronizes all lit meshes with the physics world using preallocated
   * scratch math objects (zero per-frame heap allocations).
   */
  sync(
    world: World,
    alpha: number,
    sleepTintEnabled = false,
    islandColors?: ReadonlyMap<number, number> | null,
  ): void {
    const t = Math.max(0, Math.min(1, alpha));
    const useInterp = t < 0.999;
    const sleepMat = this.stage.sleepingMaterial;
    const hasIslandColors = Boolean(islandColors && islandColors.size > 0);
    const anyTintEnabled = sleepTintEnabled || hasIslandColors;

    for (let bi = 0; bi < this.instancedBatches.length; bi++) {
      const batch = this.instancedBatches[bi];
      let anyColorChange = false;
      for (let i = 0; i < batch.bodyIds.length; i++) {
        const bodyId = batch.bodyIds[i];
        const b = world.getBodyById(bodyId);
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

        if (
          batch.mesh.setColorAt &&
          this.scratchColorAwake &&
          this.scratchColorSleep
        ) {
          if (anyTintEnabled) {
            const islHex = hasIslandColors ? islandColors!.get(bodyId) : undefined;
            if (islHex !== undefined && this.scratchColorIsland) {
              this.scratchColorIsland.setHex(islHex);
              batch.mesh.setColorAt(i, this.scratchColorIsland);
            } else if (
              sleepTintEnabled &&
              b.type === BODY_TYPES.DYNAMIC_OBJECT &&
              b.isSleeping
            ) {
              batch.mesh.setColorAt(i, this.scratchColorSleep);
            } else {
              batch.mesh.setColorAt(i, this.scratchColorAwake);
            }
            anyColorChange = true;
            batch.hasTintApplied = true;
          } else if (batch.hasTintApplied) {
            batch.mesh.setColorAt(i, this.scratchColorAwake);
            anyColorChange = true;
          }
        }
      }
      if (!anyTintEnabled && batch.hasTintApplied) {
        batch.hasTintApplied = false;
      }
      if (batch.mesh.instanceMatrix) {
        batch.mesh.instanceMatrix.needsUpdate = true;
      }
      if (anyColorChange && batch.mesh.instanceColor) {
        batch.mesh.instanceColor.needsUpdate = true;
      }
      batch.mesh.computeBoundingSphere?.();
    }

    for (let ei = 0; ei < this.individualEntries.length; ei++) {
      const entry = this.individualEntries[ei];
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

      if (entry.isDynamic) {
        const islHex = hasIslandColors ? islandColors!.get(entry.bodyId) : undefined;
        let nextKey = "base";
        let nextMat: any | null = null;
        if (islHex !== undefined) {
          nextKey = `island:${islHex}`;
          nextMat = this.getIslandMaterial(islHex);
        } else if (sleepTintEnabled && b.isSleeping && sleepMat) {
          nextKey = "sleep";
          nextMat = sleepMat;
        }
        for (let ci = 0; ci < entry.colorables.length; ci++) {
          const ref = entry.colorables[ci];
          if (ref.activeTintKey !== nextKey) {
            ref.mesh.material = nextMat ?? ref.baseMaterial;
            ref.activeTintKey = nextKey;
          }
        }
      }
    }
  }

  /**
   * Positions lit meshes directly from a historical RewindFrame without touching live WASM state.
   */
  syncFromRewindFrame(
    frame: RewindFrame,
    sleepTintEnabled = false,
    islandColors?: ReadonlyMap<number, number> | null,
  ): void {
    this.scratchRewindMap.clear();
    for (let i = 0; i < frame.bodyIds.length; i++) {
      this.scratchRewindMap.set(frame.bodyIds[i], i);
    }

    const poses = frame.poses;
    const sleepFlags = frame.sleepingFlags;
    const sleepMat = this.stage.sleepingMaterial;
    const hasIslandColors = Boolean(islandColors && islandColors.size > 0);
    const anyTintEnabled = sleepTintEnabled || hasIslandColors;

    for (let bi = 0; bi < this.instancedBatches.length; bi++) {
      const batch = this.instancedBatches[bi];
      let anyColorChange = false;
      for (let i = 0; i < batch.bodyIds.length; i++) {
        const bodyId = batch.bodyIds[i];
        const idx = this.scratchRewindMap.get(bodyId);
        if (idx === undefined) continue;
        const base = idx * 7;
        this.scratchPos.set(poses[base + 0], poses[base + 1], poses[base + 2]);
        this.scratchQuat.set(
          poses[base + 3],
          poses[base + 4],
          poses[base + 5],
          poses[base + 6],
        );
        const s = batch.scales[i];
        this.scratchScale.set(s[0], s[1], s[2]);
        this.scratchMat.compose?.(
          this.scratchPos,
          this.scratchQuat,
          this.scratchScale,
        );
        batch.mesh.setMatrixAt(i, this.scratchMat);

        if (
          batch.mesh.setColorAt &&
          this.scratchColorAwake &&
          this.scratchColorSleep
        ) {
          if (anyTintEnabled) {
            const islHex = hasIslandColors ? islandColors!.get(bodyId) : undefined;
            if (islHex !== undefined && this.scratchColorIsland) {
              this.scratchColorIsland.setHex(islHex);
              batch.mesh.setColorAt(i, this.scratchColorIsland);
            } else if (sleepTintEnabled && sleepFlags[idx] !== 0) {
              batch.mesh.setColorAt(i, this.scratchColorSleep);
            } else {
              batch.mesh.setColorAt(i, this.scratchColorAwake);
            }
            anyColorChange = true;
            batch.hasTintApplied = true;
          } else if (batch.hasTintApplied) {
            batch.mesh.setColorAt(i, this.scratchColorAwake);
            anyColorChange = true;
          }
        }
      }
      if (!anyTintEnabled && batch.hasTintApplied) {
        batch.hasTintApplied = false;
      }
      if (batch.mesh.instanceMatrix) {
        batch.mesh.instanceMatrix.needsUpdate = true;
      }
      if (anyColorChange && batch.mesh.instanceColor) {
        batch.mesh.instanceColor.needsUpdate = true;
      }
      batch.mesh.computeBoundingSphere?.();
    }

    for (let ei = 0; ei < this.individualEntries.length; ei++) {
      const entry = this.individualEntries[ei];
      const idx = this.scratchRewindMap.get(entry.bodyId);
      if (idx === undefined) continue;
      const base = idx * 7;
      entry.mesh.position.set(
        poses[base + 0],
        poses[base + 1],
        poses[base + 2],
      );
      entry.mesh.quaternion.set(
        poses[base + 3],
        poses[base + 4],
        poses[base + 5],
        poses[base + 6],
      );

      if (entry.isDynamic) {
        const islHex = hasIslandColors ? islandColors!.get(entry.bodyId) : undefined;
        let nextKey = "base";
        let nextMat: any | null = null;
        if (islHex !== undefined) {
          nextKey = `island:${islHex}`;
          nextMat = this.getIslandMaterial(islHex);
        } else if (sleepTintEnabled && sleepFlags[idx] !== 0 && sleepMat) {
          nextKey = "sleep";
          nextMat = sleepMat;
        }
        for (let ci = 0; ci < entry.colorables.length; ci++) {
          const ref = entry.colorables[ci];
          if (ref.activeTintKey !== nextKey) {
            ref.mesh.material = nextMat ?? ref.baseMaterial;
            ref.activeTintKey = nextKey;
          }
        }
      }
    }
  }

  getPickableObjects(): readonly any[] {
    return this.pickableObjects;
  }

  clear(): void {
    for (const batch of this.instancedBatches) {
      this.stage.litGroup.remove(batch.mesh);
      batch.mesh.dispose?.();
    }
    this.instancedBatches = [];

    for (const entry of this.individualEntries) {
      this.stage.litGroup.remove(entry.mesh);
    }
    this.individualEntries = [];
    this.pickableObjects = [];
    this.islandMaterials.clear();
  }
}
