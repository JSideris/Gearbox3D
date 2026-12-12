import type { Vec3Like } from "./types.js";

export interface FlatWater {
  surfacePoint: Vec3Like;
  normal?: Vec3Like;
  density?: number;
  drag?: boolean;
  velocity?: Vec3Like;
}

export interface BuoyancyOptions {
  linearDrag?: number;
  angularDrag?: number;
}

export interface Submersion {
  volume: number;
  fraction: number;
  center: Vec3Like | null;
}
