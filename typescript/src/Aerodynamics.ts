import type { Vec3Like } from "./types.js";

export interface UniformAir {
  velocity?: Vec3Like;
  density?: number;
  speedOfSound?: number;
}

export interface AirGridOptions {
  nx: number;
  ny: number;
  nz: number;
  origin?: Vec3Like;
  spacing?: number;
  samples: number[] | Float32Array;
  speedOfSound?: number;
}

export interface DragSurface3D {
  localCenter: Vec3Like;
  localNormal: Vec3Like;
  area: number;
}

export interface PolarPoint3D {
  alpha: number;
  cl: number;
  cd: number;
  /** Intrinsic moment coefficient about chord × normal. */
  cm?: number;
}

export interface FlapPolar3D {
  deflection: number;
  polar: PolarPoint3D[];
}

export interface SurfaceDeflection {
  id: number;
  angle: number;
}

export interface LiftingSurface3D {
  /** Stable within one body. Defaults to the list index. */
  id?: number;
  /** Body-local hinge. Defaults to the center and neutral span. */
  hingeOrigin?: Vec3Like;
  hingeAxis?: Vec3Like;
  chordLength?: number;
  deflection?: number;
  /** Optional fixed-geometry flap model, ordered by increasing deflection. */
  flapPolars?: FlapPolar3D[];
  localCenter: Vec3Like;
  localChordAxis: Vec3Like;
  localNormalAxis: Vec3Like;
  area: number;
  polar: PolarPoint3D[];
}

export interface AerodynamicsOptions {
  cd?: number;
  referenceArea?: number;
  shear?: number;
}

export function finite(v: number): number {
  if (!Number.isFinite(v))
    throw new RangeError(`Expected finite number, received ${v}`);
  return v;
}

export function uniformAirProperties(air: UniformAir): {
  density: number;
  speedOfSound: number;
} {
  const density = air.density ?? 1.225;
  const speedOfSound = air.speedOfSound ?? 343;
  if (!Number.isFinite(density) || density < 0)
    throw new RangeError("Air density must be finite and >= 0");
  if (!Number.isFinite(speedOfSound) || speedOfSound <= 0)
    throw new RangeError("Speed of sound must be finite and > 0");
  return { density, speedOfSound };
}
