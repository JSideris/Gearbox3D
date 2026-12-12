import {
	BODY_TYPES,
	HAS_PHYSICAL_COLLISION,
	IS_SLEEPING,
	SHAPES,
} from "./constants.js";
import type { World } from "./world.js";
import type { Body } from "./Body.js";
import type { Fixture } from "./Fixture.js";

/**
 * Minimal structural subset of Three.js (compatible with both WebGLRenderer and WebGPURenderer)
 * so Gearbox3D stays zero-dependency while providing first-class Three.js debug rendering.
 */
export interface ThreeLike {
	Group: new () => any;
	Mesh: new (geometry: any, material: any) => any;
	BoxGeometry: new (w: number, h: number, d: number) => any;
	SphereGeometry: new (r: number, wSegs?: number, hSegs?: number) => any;
	CylinderGeometry: new (rt: number, rb: number, h: number, segs?: number) => any;
	CapsuleGeometry?: new (r: number, len: number, capSegs?: number, radSegs?: number) => any;
	PlaneGeometry: new (w: number, h: number) => any;
	MeshStandardMaterial: new (params?: Record<string, unknown>) => any;
}

export interface DebugRendererOptions {
	wireframe?: boolean;
	colors?: {
		dynamic?: number;
		sleeping?: number;
		fixed?: number;
		kinematic?: number;
		colliding?: number;
		sensor?: number;
	};
}

interface BodyVisual {
	group: any;
	meshes: Map<number, { mesh: any; material: any; isSensor: boolean }>;
}

/**
 * Three.js / WebGPU debug renderer helper for Gearbox3D.
 * Reads zero-copy SoA transforms (with optional render interpolation) and syncs Three.js meshes.
 */
export class Gearbox3DDebugRenderer {
	private THREE: ThreeLike;
	private root: any;
	private scene: any;
	private world: World;
	private wireframe: boolean;
	private colors: Required<NonNullable<DebugRendererOptions["colors"]>>;
	private visuals = new Map<number, BodyVisual>();

	constructor(THREE: ThreeLike, scene: any, world: World, options: DebugRendererOptions = {}) {
		this.THREE = THREE;
		this.scene = scene;
		this.world = world;
		this.wireframe = options.wireframe ?? false;
		this.colors = {
			dynamic: options.colors?.dynamic ?? 0x4fc3f7,
			sleeping: options.colors?.sleeping ?? 0x78909c,
			fixed: options.colors?.fixed ?? 0x546e7a,
			kinematic: options.colors?.kinematic ?? 0xffb74d,
			colliding: options.colors?.colliding ?? 0xff7043,
			sensor: options.colors?.sensor ?? 0x81c784,
		};
		this.root = new THREE.Group();
		this.root.name = "Gearbox3DDebugRoot";
		this.scene.add(this.root);
	}

	private createFixtureGeometry(fixture: Fixture): any {
		const T = this.THREE;
		switch (fixture.shape) {
			case SHAPES.SPHERE:
				return new T.SphereGeometry(fixture.radius, 20, 14);
			case SHAPES.BOX:
				return new T.BoxGeometry(fixture.hx * 2, fixture.hy * 2, fixture.hz * 2);
			case SHAPES.CYLINDER:
				return new T.CylinderGeometry(fixture.radius, fixture.radius, fixture.halfHeight * 2, 20);
			case SHAPES.CAPSULE:
				if (T.CapsuleGeometry) {
					return new T.CapsuleGeometry(fixture.radius, fixture.halfHeight * 2, 8, 16);
				}
				return new T.CylinderGeometry(fixture.radius, fixture.radius, (fixture.halfHeight + fixture.radius) * 2, 16);
			case SHAPES.PLANE:
				return new T.PlaneGeometry(40, 40);
			default:
				return new T.BoxGeometry(0.5, 0.5, 0.5);
		}
	}

	private pickColor(body: Body, isSensor: boolean): number {
		if (isSensor) return this.colors.sensor;
		if (body.type === BODY_TYPES.FIXED_OBJECT) return this.colors.fixed;
		if (body.type === BODY_TYPES.KINEMATIC_OBJECT) return this.colors.kinematic;
		if ((body.flags & IS_SLEEPING) !== 0) return this.colors.sleeping;
		if ((body.flags & HAS_PHYSICAL_COLLISION) !== 0) return this.colors.colliding;
		return this.colors.dynamic;
	}

	private ensureBodyVisual(body: Body): BodyVisual {
		let vis = this.visuals.get(body.internalId);
		if (!vis) {
			const group = new this.THREE.Group();
			this.root.add(group);
			vis = { group, meshes: new Map() };
			this.visuals.set(body.internalId, vis);
		}

		for (const fixture of body.fixtures) {
			if (vis.meshes.has(fixture.internalId)) continue;
			const geom = this.createFixtureGeometry(fixture);
			const mat = new this.THREE.MeshStandardMaterial({
				color: this.pickColor(body, fixture.isSensor),
				wireframe: this.wireframe || fixture.isSensor,
				transparent: fixture.isSensor,
				opacity: fixture.isSensor ? 0.35 : 1.0,
				roughness: 0.55,
				metalness: 0.1,
			});
			const mesh = new this.THREE.Mesh(geom, mat);
			if (fixture.shape === SHAPES.PLANE) {
				mesh.rotation.x = -Math.PI / 2;
			}
			mesh.position.set(fixture.localX, fixture.localY, fixture.localZ);
			vis.group.add(mesh);
			vis.meshes.set(fixture.internalId, { mesh, material: mat, isSensor: fixture.isSensor });
		}
		return vis;
	}

	/**
	 * Synchronizes all Three.js meshes with the current Gearbox3D SoA heap.
	 * Pass `alpha` in [0, 1] for smooth fixed-timestep render interpolation.
	 */
	sync(alpha = 1.0): void {
		const liveIds = new Set<number>();
		for (const key of Object.keys(this.world.bodiesByInternalId)) {
			const body = this.world.bodiesByInternalId[Number(key)];
			if (!body) continue;
			liveIds.add(body.internalId);
			const vis = this.ensureBodyVisual(body);

			if (alpha >= 0.999) {
				vis.group.position.set(body.x, body.y, body.z);
				vis.group.quaternion.set(body.qx, body.qy, body.qz, body.qw);
			} else {
				const t = Math.max(0, Math.min(1, alpha));
				const px = body.prevX + (body.x - body.prevX) * t;
				const py = body.prevY + (body.y - body.prevY) * t;
				const pz = body.prevZ + (body.z - body.prevZ) * t;
				vis.group.position.set(px, py, pz);
				vis.group.quaternion.set(body.qx, body.qy, body.qz, body.qw);
			}

			for (const entry of vis.meshes.values()) {
				const targetColor = this.pickColor(body, entry.isSensor);
				if (entry.material.color?.setHex) {
					entry.material.color.setHex(targetColor);
				}
			}
		}

		// Remove visuals for destroyed bodies
		for (const [id, vis] of this.visuals.entries()) {
			if (!liveIds.has(id)) {
				this.root.remove(vis.group);
				for (const entry of vis.meshes.values()) {
					entry.mesh.geometry?.dispose?.();
					entry.material?.dispose?.();
				}
				this.visuals.delete(id);
			}
		}
	}

	dispose(): void {
		for (const vis of this.visuals.values()) {
			this.root.remove(vis.group);
			for (const entry of vis.meshes.values()) {
				entry.mesh.geometry?.dispose?.();
				entry.material?.dispose?.();
			}
		}
		this.visuals.clear();
		this.scene.remove(this.root);
	}
}
