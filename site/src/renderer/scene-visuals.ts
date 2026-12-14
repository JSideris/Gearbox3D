import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { World } from "../../../typescript/src/world.js";
import type { VisualHint } from "../scenarios/types.js";
import type { ViewportThreeModule } from "./types.js";
import type { ViewportStage } from "./viewport-stage.js";

interface InstancedBatch {
  mesh: any;
  bodyIds: number[];
  scales: Array<[number, number, number]>;
}

interface IndividualEntry {
  mesh: any;
  bodyId: number;
}

export class ViewportSceneVisuals {
  private readonly THREE: ViewportThreeModule;
  private readonly stage: ViewportStage;

  private instancedBatches: InstancedBatch[] = [];
  private individualEntries: IndividualEntry[] = [];
  private pickableObjects: any[] = [];
  private axisLines: any | null = null;

  // Preallocated hot-loop scratch objects (zero per-frame heap allocations)
  private readonly scratchPos: any;
  private readonly scratchQuat: any;
  private readonly scratchPrevQuat: any;
  private readonly scratchNextQuat: any;
  private readonly scratchScale: any;
  private readonly scratchMat: any;

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.THREE = THREE;
    this.stage = stage;

    this.scratchPos = new THREE.Vector3(0, 0, 0);
    this.scratchQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchPrevQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchNextQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchScale = new THREE.Vector3(1, 1, 1);
    this.scratchMat = new THREE.Matrix4();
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
      });
      this.pickableObjects.push(mesh);
    }
  }

  private createIndividualMesh(hint: VisualHint): void {
    const T = this.THREE;
    let geom: any;
    let scale: [number, number, number] = [1, 1, 1];

    switch (hint.shape) {
      case "sphere": {
        geom = this.stage.sharedSphereGeometry;
        const d = (hint.radius ?? 0.5) * 2;
        scale = [d, d, d];
        break;
      }
      case "box":
        geom = this.stage.sharedCubeGeometry;
        scale = hint.size ?? [1, 1, 1];
        break;
      case "cylinder":
        geom = this.stage.trackSceneGeometry(
          new T.CylinderGeometry(
            hint.radius ?? 0.5,
            hint.radius ?? 0.5,
            (hint.halfHeight ?? 0.5) * 2,
            24,
          ),
        );
        break;
      case "capsule":
        geom = this.stage.trackSceneGeometry(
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
        geom = this.stage.sharedCubeGeometry;
        scale = hint.size ?? [1, 1, 1];
        break;
    }

    const mat = this.stage.resolveMaterial(hint.colorHex, hint.colorIndex ?? 0);
    const mesh = new T.Mesh(geom, mat);
    mesh.scale?.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { bodyId: hint.bodyId };
    this.stage.litGroup.add(mesh);
    this.individualEntries.push({ mesh, bodyId: hint.bodyId });
    this.pickableObjects.push(mesh);
  }

  syncLit(world: World, alpha: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    const useInterp = t < 0.999;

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
  }

  syncBodyAxes(world: World): void {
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
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xff5416 }),
      );
      this.axisLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.axisLines);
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

    if (this.axisLines) {
      this.stage.overlayGroup.remove(this.axisLines);
      this.axisLines = null;
    }
  }
}
