import type { Vec3Like } from "./types.js";

export interface UniformAir {
	velocity?: Vec3Like;
	density?: number;
	speedOfSound?: number;
}

export interface AerodynamicsOptions {
	cd?: number;
	referenceArea?: number;
	shear?: number;
}

export function finite(v: number): number {
	if (!Number.isFinite(v)) throw new RangeError(`Expected finite number, received ${v}`);
	return v;
}

export function uniformAirProperties(air: UniformAir): { density: number; speedOfSound: number } {
	const density = air.density ?? 1.225;
	const speedOfSound = air.speedOfSound ?? 343;
	if (!Number.isFinite(density) || density < 0) throw new RangeError("Air density must be finite and >= 0");
	if (!Number.isFinite(speedOfSound) || speedOfSound <= 0)
		throw new RangeError("Speed of sound must be finite and > 0");
	return { density, speedOfSound };
}
