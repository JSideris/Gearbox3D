import type {
  DiagnosticAeroVector,
  DiagnosticBuoyancyEntry,
  DiagnosticBvhNode,
  DiagnosticContactPoint,
  DiagnosticInertiaAxes,
} from "../../../../typescript/src/types.js";
import type { DiagnosticSnapshot } from "../../runner/rewind-buffer.js";
import type { ViewportOverlays, ViewportThreeModule } from "../types.js";
import type { ViewportStage } from "../viewport-stage.js";

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function pushCrosshair(
  out: number[],
  x: number,
  y: number,
  z: number,
  r: number,
): void {
  out.push(x - r, y, z, x + r, y, z);
  out.push(x, y - r, z, x, y + r, z);
  out.push(x, y, z - r, x, y, z + r);
}

function pushAabbEdges(
  out: number[],
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): void {
  // Bottom rectangle
  out.push(minX, minY, minZ, maxX, minY, minZ);
  out.push(maxX, minY, minZ, maxX, minY, maxZ);
  out.push(maxX, minY, maxZ, minX, minY, maxZ);
  out.push(minX, minY, maxZ, minX, minY, minZ);
  // Top rectangle
  out.push(minX, maxY, minZ, maxX, maxY, minZ);
  out.push(maxX, maxY, minZ, maxX, maxY, maxZ);
  out.push(maxX, maxY, maxZ, minX, maxY, maxZ);
  out.push(minX, maxY, maxZ, minX, maxY, minZ);
  // Vertical pillars
  out.push(minX, minY, minZ, minX, maxY, minZ);
  out.push(maxX, minY, minZ, maxX, maxY, minZ);
  out.push(maxX, minY, maxZ, maxX, maxY, maxZ);
  out.push(minX, minY, maxZ, minX, maxY, maxZ);
}

export class DiagnosticOverlayVisuals {
  private readonly THREE: ViewportThreeModule;
  private readonly stage: ViewportStage;

  // Contacts
  private contactNormalLines: any | null = null;
  private contactPenLines: any | null = null;
  private contactImpulseLines: any | null = null;

  // BVH
  private bvhLeafLines: any | null = null;
  private bvhInternalLines: any | null = null;

  // Inertia principal axes (distinct X/Y/Z colors)
  private inertiaXLines: any | null = null;
  private inertiaYLines: any | null = null;
  private inertiaZLines: any | null = null;

  // Buoyancy
  private buoyancyCobLines: any | null = null;
  private buoyancyForceLines: any | null = null;

  // Aerodynamics
  private aeroLiftLines: any | null = null;
  private aeroDragLines: any | null = null;
  private aeroWindLines: any | null = null;

  // Per-instance scratch arrays (never module-scoped)
  private readonly scratchA: number[] = [];
  private readonly scratchB: number[] = [];
  private readonly scratchC: number[] = [];

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.THREE = THREE;
    this.stage = stage;
  }

  private getAttrCtor(): (new (array: ArrayLike<number>, itemSize: number) => any) | null {
    return (
      this.THREE.Float32BufferAttribute ?? this.THREE.BufferAttribute ?? null
    );
  }

  private updateLineSet(
    current: any | null,
    floats: number[],
    colorHex: number,
  ): any | null {
    if (floats.length === 0) {
      if (current) current.visible = false;
      return current;
    }
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return current;
    }
    const arr = new Float32Array(floats);
    if (!current) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(arr, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: colorHex }),
      );
      const lines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(lines);
      lines.visible = true;
      return lines;
    }
    const attr = current.geometry?.attributes?.position;
    if (attr && attr.array && attr.array.length === arr.length) {
      attr.array.set?.(arr);
      attr.needsUpdate = true;
    } else {
      current.geometry.setAttribute("position", new AttrCtor(arr, 3));
    }
    current.geometry.computeBoundingSphere?.();
    current.visible = true;
    return current;
  }

  sync(
    snapshot: DiagnosticSnapshot | null,
    overlays: Required<ViewportOverlays>,
  ): void {
    this.syncContacts(snapshot?.contacts ?? null, Boolean(overlays.contacts));
    this.syncBvhBounds(snapshot?.bvhNodes ?? null, Boolean(overlays.bvhBounds));
    this.syncInertiaAxes(
      snapshot?.inertiaAxes ?? null,
      Boolean(overlays.inertiaAxes),
    );
    this.syncBuoyancy(
      snapshot?.buoyancy ?? null,
      Boolean(overlays.submergedVolumes),
    );
    this.syncAerodynamics(
      snapshot?.aerodynamics ?? null,
      Boolean(overlays.aerodynamics),
    );
  }

  syncContacts(
    contacts: DiagnosticContactPoint[] | null,
    visible: boolean,
  ): void {
    if (!visible || !contacts || contacts.length === 0) {
      if (this.contactNormalLines) this.contactNormalLines.visible = false;
      if (this.contactPenLines) this.contactPenLines.visible = false;
      if (this.contactImpulseLines) this.contactImpulseLines.visible = false;
      return;
    }

    const normArr = this.scratchA;
    const penArr = this.scratchB;
    const impArr = this.scratchC;
    normArr.length = 0;
    penArr.length = 0;
    impArr.length = 0;

    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      const px = c.point.x;
      const py = c.point.y;
      const pz = c.point.z;
      const nx = c.normal.x;
      const ny = c.normal.y;
      const nz = c.normal.z;

      // Crosshair + unit normal vector (scaled 0.35 m)
      pushCrosshair(normArr, px, py, pz, 0.08);
      normArr.push(px, py, pz, px + nx * 0.35, py + ny * 0.35, pz + nz * 0.35);

      // Penetration segment
      if (c.depth > 1e-4) {
        const d = Math.min(c.depth, 1.5);
        penArr.push(px, py, pz, px - nx * d, py - ny * d, pz - nz * d);
      }

      // Normal impulse vector
      if (c.normalImpulse > 1e-4) {
        const impLen = clamp(Math.log1p(c.normalImpulse) * 0.35, 0.08, 1.6);
        impArr.push(
          px,
          py,
          pz,
          px + nx * impLen,
          py + ny * impLen,
          pz + nz * impLen,
        );
      }
    }

    this.contactNormalLines = this.updateLineSet(
      this.contactNormalLines,
      normArr,
      0xff5416,
    );
    this.contactPenLines = this.updateLineSet(
      this.contactPenLines,
      penArr,
      0xdc2626,
    );
    this.contactImpulseLines = this.updateLineSet(
      this.contactImpulseLines,
      impArr,
      0xeab308,
    );
  }

  syncBvhBounds(nodes: DiagnosticBvhNode[] | null, visible: boolean): void {
    if (!visible || !nodes || nodes.length === 0) {
      if (this.bvhLeafLines) this.bvhLeafLines.visible = false;
      if (this.bvhInternalLines) this.bvhInternalLines.visible = false;
      return;
    }

    const leafArr = this.scratchA;
    const intArr = this.scratchB;
    leafArr.length = 0;
    intArr.length = 0;

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      // Skip gigantic infinite plane boxes so viewport remains legible
      const sx = n.max.x - n.min.x;
      const sy = n.max.y - n.min.y;
      const sz = n.max.z - n.min.z;
      if (!Number.isFinite(sx + sy + sz) || sx > 500 || sy > 500 || sz > 500) {
        continue;
      }
      const target = n.isLeaf ? leafArr : intArr;
      pushAabbEdges(target, n.min.x, n.min.y, n.min.z, n.max.x, n.max.y, n.max.z);
    }

    this.bvhLeafLines = this.updateLineSet(this.bvhLeafLines, leafArr, 0x0ea5e9);
    this.bvhInternalLines = this.updateLineSet(
      this.bvhInternalLines,
      intArr,
      0x94a3b8,
    );
  }

  syncInertiaAxes(
    axes: DiagnosticInertiaAxes[] | null,
    visible: boolean,
  ): void {
    if (!visible || !axes || axes.length === 0) {
      if (this.inertiaXLines) this.inertiaXLines.visible = false;
      if (this.inertiaYLines) this.inertiaYLines.visible = false;
      if (this.inertiaZLines) this.inertiaZLines.visible = false;
      return;
    }

    const xArr = this.scratchA;
    const yArr = this.scratchB;
    const zArr = this.scratchC;
    xArr.length = 0;
    yArr.length = 0;
    zArr.length = 0;

    for (let i = 0; i < axes.length; i++) {
      const a = axes[i];
      const invMass = a.mass > 1e-6 ? 1 / a.mass : 0;
      const lx = clamp(0.4 * Math.sqrt(Math.max(0, a.moments[0] * invMass)), 0.2, 2.5);
      const ly = clamp(0.4 * Math.sqrt(Math.max(0, a.moments[1] * invMass)), 0.2, 2.5);
      const lz = clamp(0.4 * Math.sqrt(Math.max(0, a.moments[2] * invMass)), 0.2, 2.5);
      const { x: cx, y: cy, z: cz } = a.center;

      xArr.push(
        cx - a.axisX.x * lx,
        cy - a.axisX.y * lx,
        cz - a.axisX.z * lx,
        cx + a.axisX.x * lx,
        cy + a.axisX.y * lx,
        cz + a.axisX.z * lx,
      );
      yArr.push(
        cx - a.axisY.x * ly,
        cy - a.axisY.y * ly,
        cz - a.axisY.z * ly,
        cx + a.axisY.x * ly,
        cy + a.axisY.y * ly,
        cz + a.axisY.z * ly,
      );
      zArr.push(
        cx - a.axisZ.x * lz,
        cy - a.axisZ.y * lz,
        cz - a.axisZ.z * lz,
        cx + a.axisZ.x * lz,
        cy + a.axisZ.y * lz,
        cz + a.axisZ.z * lz,
      );
    }

    this.inertiaXLines = this.updateLineSet(this.inertiaXLines, xArr, 0xef4444);
    this.inertiaYLines = this.updateLineSet(this.inertiaYLines, yArr, 0x22c55e);
    this.inertiaZLines = this.updateLineSet(this.inertiaZLines, zArr, 0x3b82f6);
  }

  syncBuoyancy(
    entries: DiagnosticBuoyancyEntry[] | null,
    visible: boolean,
  ): void {
    if (!visible || !entries || entries.length === 0) {
      if (this.buoyancyCobLines) this.buoyancyCobLines.visible = false;
      if (this.buoyancyForceLines) this.buoyancyForceLines.visible = false;
      return;
    }

    const cobArr = this.scratchA;
    const forceArr = this.scratchB;
    cobArr.length = 0;
    forceArr.length = 0;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.volume <= 1e-6) continue;
      const { x, y, z } = e.cob;
      pushCrosshair(cobArr, x, y, z, 0.22);

      const fMag = Math.hypot(
        e.buoyantForce.x,
        e.buoyantForce.y,
        e.buoyantForce.z,
      );
      if (fMag > 1e-4) {
        const len = clamp(Math.log1p(fMag) * 0.25, 0.2, 2.5);
        const s = len / fMag;
        forceArr.push(
          x,
          y,
          z,
          x + e.buoyantForce.x * s,
          y + e.buoyantForce.y * s,
          z + e.buoyantForce.z * s,
        );
      }
    }

    this.buoyancyCobLines = this.updateLineSet(
      this.buoyancyCobLines,
      cobArr,
      0x0288d1,
    );
    this.buoyancyForceLines = this.updateLineSet(
      this.buoyancyForceLines,
      forceArr,
      0x38bdf8,
    );
  }

  syncAerodynamics(
    vectors: DiagnosticAeroVector[] | null,
    visible: boolean,
  ): void {
    if (!visible || !vectors || vectors.length === 0) {
      if (this.aeroLiftLines) this.aeroLiftLines.visible = false;
      if (this.aeroDragLines) this.aeroDragLines.visible = false;
      if (this.aeroWindLines) this.aeroWindLines.visible = false;
      return;
    }

    const liftArr = this.scratchA;
    const dragArr = this.scratchB;
    const windArr = this.scratchC;
    liftArr.length = 0;
    dragArr.length = 0;
    windArr.length = 0;

    for (let i = 0; i < vectors.length; i++) {
      const v = vectors[i];
      const { x, y, z } = v.worldPos;
      pushCrosshair(liftArr, x, y, z, 0.1);

      const liftMag = Math.hypot(v.liftForce.x, v.liftForce.y, v.liftForce.z);
      if (liftMag > 1e-4) {
        const len = clamp(Math.log1p(liftMag) * 0.35, 0.15, 2.2);
        const s = len / liftMag;
        liftArr.push(
          x,
          y,
          z,
          x + v.liftForce.x * s,
          y + v.liftForce.y * s,
          z + v.liftForce.z * s,
        );
      }

      const dragMag = Math.hypot(v.dragForce.x, v.dragForce.y, v.dragForce.z);
      if (dragMag > 1e-4) {
        const len = clamp(Math.log1p(dragMag) * 0.35, 0.15, 2.2);
        const s = len / dragMag;
        dragArr.push(
          x,
          y,
          z,
          x + v.dragForce.x * s,
          y + v.dragForce.y * s,
          z + v.dragForce.z * s,
        );
      }

      const windMag = Math.hypot(
        v.relVelocity.x,
        v.relVelocity.y,
        v.relVelocity.z,
      );
      if (windMag > 1e-3) {
        const len = clamp(Math.log1p(windMag) * 0.25, 0.15, 1.5);
        const s = len / windMag;
        windArr.push(
          x,
          y,
          z,
          x - v.relVelocity.x * s,
          y - v.relVelocity.y * s,
          z - v.relVelocity.z * s,
        );
      }
    }

    this.aeroLiftLines = this.updateLineSet(this.aeroLiftLines, liftArr, 0x10b981);
    this.aeroDragLines = this.updateLineSet(this.aeroDragLines, dragArr, 0xef4444);
    this.aeroWindLines = this.updateLineSet(this.aeroWindLines, windArr, 0x06b6d4);
  }

  clear(): void {
    const refs = [
      this.contactNormalLines,
      this.contactPenLines,
      this.contactImpulseLines,
      this.bvhLeafLines,
      this.bvhInternalLines,
      this.inertiaXLines,
      this.inertiaYLines,
      this.inertiaZLines,
      this.buoyancyCobLines,
      this.buoyancyForceLines,
      this.aeroLiftLines,
      this.aeroDragLines,
      this.aeroWindLines,
    ];
    for (const obj of refs) {
      if (obj) this.stage.overlayGroup.remove(obj);
    }
    this.contactNormalLines = null;
    this.contactPenLines = null;
    this.contactImpulseLines = null;
    this.bvhLeafLines = null;
    this.bvhInternalLines = null;
    this.inertiaXLines = null;
    this.inertiaYLines = null;
    this.inertiaZLines = null;
    this.buoyancyCobLines = null;
    this.buoyancyForceLines = null;
    this.aeroLiftLines = null;
    this.aeroDragLines = null;
    this.aeroWindLines = null;
  }
}
