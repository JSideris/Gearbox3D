import type { Body } from "../../../../typescript/src/Body.js";
import { BODY_TYPES } from "../../../../typescript/src/constants.js";
import type { World } from "../../../../typescript/src/world.js";
import type { DragLineState } from "../../runner/action-dispatcher.js";
import { resolveBodyByStableId } from "../../runner/body-inspector.js";
import type { QueryVisuals, ViewportThreeModule } from "../types.js";
import type { ViewportStage } from "../viewport-stage.js";

const UNIT_BOX_EDGES = new Float32Array([
  -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5,
  0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5,
  -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5,
  0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5,
  -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5,
  0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5,
]);

function quatFromZToNormal(
  nx: number,
  ny: number,
  nz: number,
): [number, number, number, number] {
  const len = Math.hypot(nx, ny, nz);
  let ux = 0;
  let uy = 1;
  let uz = 0;
  if (len > 1e-6) {
    ux = nx / len;
    uy = ny / len;
    uz = nz / len;
  }
  if (uz > 0.999999) return [0, 0, 0, 1];
  if (uz < -0.999999) return [1, 0, 0, 0];
  const qw = 1 + uz;
  const qLen = Math.hypot(-uy, ux, 0, qw);
  if (qLen < 1e-6) return [0, 0, 0, 1];
  const inv = 1 / qLen;
  return [-uy * inv, ux * inv, 0, qw * inv];
}

export class OverlayVisuals {
  private readonly THREE: ViewportThreeModule;
  private readonly stage: ViewportStage;

  private axisLines: any | null = null;
  private waterMesh: any | null = null;
  private jointLines: any | null = null;
  private selectionLines: any | null = null;
  private dragLines: any | null = null;
  private dragPositions = new Float32Array(6);
  private queryLines: any | null = null;

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.THREE = THREE;
    this.stage = stage;
  }

  private getAttrCtor(): (new (array: ArrayLike<number>, itemSize: number) => any) | null {
    return (
      this.THREE.Float32BufferAttribute ?? this.THREE.BufferAttribute ?? null
    );
  }

  syncBodyAxes(world: World, visible: boolean): void {
    if (!visible) {
      if (this.axisLines) this.axisLines.visible = false;
      return;
    }
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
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
    this.axisLines.visible = true;
  }

  syncWater(world: World, visible: boolean): void {
    const water = visible ? world.waterPlane : null;
    if (!water) {
      if (this.waterMesh) this.waterMesh.visible = false;
      return;
    }
    if (!this.waterMesh) {
      const T = this.THREE;
      const geom = this.stage.trackSceneGeometry(new T.PlaneGeometry(60, 60));
      const matParams: Record<string, unknown> = {
        color: 0x0288d1,
        transparent: true,
        opacity: 0.3,
        roughness: 0.18,
        metalness: 0.08,
        depthWrite: false,
      };
      if (T.DoubleSide !== undefined) matParams.side = T.DoubleSide;
      const mat = this.stage.trackSceneMaterial(
        new T.MeshStandardMaterial(matParams),
      );
      this.waterMesh = new T.Mesh(geom, mat);
      this.waterMesh.name = "GearboxLitWaterPlane";
      this.stage.overlayGroup.add(this.waterMesh);
    }
    const n = water.normal ?? { x: 0, y: 1, z: 0 };
    const q = quatFromZToNormal(n.x, n.y, n.z);
    this.waterMesh.position.set(
      water.surfacePoint.x,
      water.surfacePoint.y,
      water.surfacePoint.z,
    );
    this.waterMesh.quaternion.set(q[0], q[1], q[2], q[3]);
    this.waterMesh.visible = true;
  }

  syncJoints(world: World, visible: boolean): void {
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (
      !visible ||
      !T.BufferGeometry ||
      !AttrCtor ||
      !T.LineSegments ||
      !T.LineBasicMaterial
    ) {
      if (this.jointLines) this.jointLines.visible = false;
      return;
    }

    const anchored: Array<{
      bodyA: Body;
      bodyB: Body;
      anchorA: { x: number; y: number; z: number };
      anchorB: { x: number; y: number; z: number };
    }> = [];
    for (const key of Object.keys(world.jointsByInternalId)) {
      const j = world.jointsByInternalId[Number(key)] as any;
      if (j && j.anchorA && j.anchorB && j.bodyA && j.bodyB) {
        anchored.push(j);
      }
    }

    if (anchored.length === 0) {
      if (this.jointLines) this.jointLines.visible = false;
      return;
    }

    const positions = new Float32Array(anchored.length * 6);
    for (let i = 0; i < anchored.length; i++) {
      const j = anchored[i];
      const wa = j.bodyA.localToWorld(j.anchorA);
      const wb = j.bodyB.localToWorld(j.anchorB);
      const base = i * 6;
      positions[base + 0] = wa.x;
      positions[base + 1] = wa.y;
      positions[base + 2] = wa.z;
      positions[base + 3] = wb.x;
      positions[base + 4] = wb.y;
      positions[base + 5] = wb.z;
    }

    if (!this.jointLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xf59e0b }),
      );
      this.jointLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.jointLines);
    } else {
      const attr = this.jointLines.geometry?.attributes?.position;
      if (attr && attr.array && attr.array.length === positions.length) {
        attr.array.set?.(positions);
        attr.needsUpdate = true;
      } else {
        this.jointLines.geometry.setAttribute(
          "position",
          new AttrCtor(positions, 3),
        );
      }
      this.jointLines.geometry.computeBoundingSphere?.();
    }
    this.jointLines.visible = true;
  }

  syncSelectionHighlight(
    world: World,
    selectedBodyId: number | null,
    visible: boolean,
  ): void {
    if (!visible || selectedBodyId === null) {
      if (this.selectionLines) this.selectionLines.visible = false;
      return;
    }
    const body = resolveBodyByStableId(world, selectedBodyId);
    if (!body || body.fixtures.length === 0) {
      if (this.selectionLines) this.selectionLines.visible = false;
      return;
    }

    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }

    if (!this.selectionLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(UNIT_BOX_EDGES, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xff5416 }),
      );
      this.selectionLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.selectionLines);
    }

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < body.fixtures.length; i++) {
      const aabb = body.fixtures[i].aabb;
      if (aabb.minX < minX) minX = aabb.minX;
      if (aabb.minY < minY) minY = aabb.minY;
      if (aabb.minZ < minZ) minZ = aabb.minZ;
      if (aabb.maxX > maxX) maxX = aabb.maxX;
      if (aabb.maxY > maxY) maxY = aabb.maxY;
      if (aabb.maxZ > maxZ) maxZ = aabb.maxZ;
    }
    if (!Number.isFinite(minX)) {
      this.selectionLines.visible = false;
      return;
    }
    const pad = 0.06;
    const sx = Math.max(0.15, Math.min(25, maxX - minX + pad));
    const sy = Math.max(0.15, Math.min(25, maxY - minY + pad));
    const sz = Math.max(0.15, Math.min(25, maxZ - minZ + pad));
    this.selectionLines.position.set(
      (minX + maxX) * 0.5,
      (minY + maxY) * 0.5,
      (minZ + maxZ) * 0.5,
    );
    this.selectionLines.scale.set(sx, sy, sz);
    this.selectionLines.visible = true;
  }

  syncDragLine(dragLine: DragLineState | null): void {
    if (!dragLine) {
      if (this.dragLines) this.dragLines.visible = false;
      return;
    }
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }
    this.dragPositions[0] = dragLine.from[0];
    this.dragPositions[1] = dragLine.from[1];
    this.dragPositions[2] = dragLine.from[2];
    this.dragPositions[3] = dragLine.to[0];
    this.dragPositions[4] = dragLine.to[1];
    this.dragPositions[5] = dragLine.to[2];

    if (!this.dragLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(this.dragPositions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0x10b981 }),
      );
      this.dragLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.dragLines);
    } else {
      const attr = this.dragLines.geometry?.attributes?.position;
      if (attr?.array) {
        attr.array.set?.(this.dragPositions);
        attr.needsUpdate = true;
      }
      this.dragLines.geometry.computeBoundingSphere?.();
    }
    this.dragLines.visible = true;
  }

  syncQueryVisuals(visuals: QueryVisuals | null, visible: boolean): void {
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (
      !visible ||
      !visuals ||
      !T.BufferGeometry ||
      !AttrCtor ||
      !T.LineSegments ||
      !T.LineBasicMaterial
    ) {
      if (this.queryLines) this.queryLines.visible = false;
      return;
    }
    const segs = visuals.segments ?? [];
    const pts = visuals.points ?? [];
    if (segs.length === 0 && pts.length === 0) {
      if (this.queryLines) this.queryLines.visible = false;
      return;
    }

    const floats: number[] = [];
    for (const [a, b] of segs) {
      floats.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    const r = 0.16;
    for (const [x, y, z] of pts) {
      floats.push(x - r, y, z, x + r, y, z);
      floats.push(x, y - r, z, x, y + r, z);
      floats.push(x, y, z - r, x, y, z + r);
    }
    const positions = new Float32Array(floats);

    if (!this.queryLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0x06b6d4 }),
      );
      this.queryLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.queryLines);
    } else {
      this.queryLines.geometry.setAttribute(
        "position",
        new AttrCtor(positions, 3),
      );
      this.queryLines.geometry.computeBoundingSphere?.();
    }
    this.queryLines.visible = true;
  }

  clear(): void {
    if (this.axisLines) {
      this.stage.overlayGroup.remove(this.axisLines);
      this.axisLines = null;
    }
    if (this.waterMesh) {
      this.stage.overlayGroup.remove(this.waterMesh);
      this.waterMesh = null;
    }
    if (this.jointLines) {
      this.stage.overlayGroup.remove(this.jointLines);
      this.jointLines = null;
    }
    if (this.selectionLines) {
      this.stage.overlayGroup.remove(this.selectionLines);
      this.selectionLines = null;
    }
    if (this.dragLines) {
      this.stage.overlayGroup.remove(this.dragLines);
      this.dragLines = null;
    }
    if (this.queryLines) {
      this.stage.overlayGroup.remove(this.queryLines);
      this.queryLines = null;
    }
  }
}
