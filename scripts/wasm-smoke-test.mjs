import { testImpactReplay } from "./impact-replay-test.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox, {
	Gearbox3DDebugRenderer,
	BODY_INV_IX_OFFSET,
	BODY_INV_IY_OFFSET,
	BODY_INV_IZ_OFFSET,
} from "../dist/js/gearbox.js";

function computeTotalEnergy(world, g = 9.81) {
	let total = 0;
	const floats = world.bodyFloats;
	world.iterateBodies((b) => {
		if (b.type !== gearbox.bodyTypes.DYNAMIC_OBJECT || b.mass <= 0) return;
		const m = b.mass;
		const keLin = 0.5 * m * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
		const pe = m * g * b.y;
		const wLocal = b.worldDirectionToLocal({ x: b.wx, y: b.wy, z: b.wz });
		const invIx = floats.get(b.index, BODY_INV_IX_OFFSET);
		const invIy = floats.get(b.index, BODY_INV_IY_OFFSET);
		const invIz = floats.get(b.index, BODY_INV_IZ_OFFSET);
		const Ix = invIx > 1e-8 ? 1 / invIx : 0;
		const Iy = invIy > 1e-8 ? 1 / invIy : 0;
		const Iz = invIz > 1e-8 ? 1 / invIz : 0;
		const keRot = 0.5 * (Ix * wLocal.x * wLocal.x + Iy * wLocal.y * wLocal.y + Iz * wLocal.z * wLocal.z);
		total += keLin + keRot + pe;
	});
	return total;
}

function createMockThree() {
	class Vec3 {
		x = 0;
		y = 0;
		z = 0;
		set(x, y, z) {
			this.x = x;
			this.y = y;
			this.z = z;
		}
	}
	class Quat {
		x = 0;
		y = 0;
		z = 0;
		w = 1;
		set(x, y, z, w) {
			this.x = x;
			this.y = y;
			this.z = z;
			this.w = w;
		}
	}
	class Object3D {
		name = "";
		children = [];
		position = new Vec3();
		rotation = new Vec3();
		quaternion = new Quat();
		add(c) {
			this.children.push(c);
		}
		remove(c) {
			const i = this.children.indexOf(c);
			if (i !== -1) this.children.splice(i, 1);
		}
	}
	class Group extends Object3D {
		type = "Group";
	}
	class Mesh extends Object3D {
		type = "Mesh";
		constructor(geometry, material) {
			super();
			this.geometry = geometry;
			this.material = material;
		}
	}
	class LineSegments extends Object3D {
		type = "LineSegments";
		constructor(geometry, material) {
			super();
			this.geometry = geometry;
			this.material = material;
		}
	}
	class BufferAttribute {
		constructor(array, itemSize) {
			this.array = array instanceof Float32Array ? array : new Float32Array(array);
			this.itemSize = itemSize;
			this.needsUpdate = false;
		}
	}
	class BufferGeometry {
		type = "BufferGeometry";
		attributes = {};
		index = null;
		normalsComputed = false;
		setAttribute(name, attr) {
			this.attributes[name] = attr;
		}
		setIndex(idx) {
			this.index = idx;
		}
		computeVertexNormals() {
			this.normalsComputed = true;
		}
		computeBoundingSphere() {}
		dispose() {}
	}
	const makeGeom = (type) =>
		class {
			type = type;
			constructor(...args) {
				this.args = args;
			}
			dispose() {}
		};
	const makeMat = (type) =>
		class {
			type = type;
			constructor(params = {}) {
				this.params = params;
				this.color = {
					hex: params.color ?? 0xffffff,
					setHex(h) {
						this.hex = h;
					},
				};
			}
			dispose() {}
		};
	return {
		scene: new Group(),
		THREE: {
			Group,
			Mesh,
			LineSegments,
			BufferGeometry,
			Float32BufferAttribute: BufferAttribute,
			BoxGeometry: makeGeom("BoxGeometry"),
			SphereGeometry: makeGeom("SphereGeometry"),
			CylinderGeometry: makeGeom("CylinderGeometry"),
			CapsuleGeometry: makeGeom("CapsuleGeometry"),
			PlaneGeometry: makeGeom("PlaneGeometry"),
			MeshStandardMaterial: makeMat("MeshStandardMaterial"),
			LineBasicMaterial: makeMat("LineBasicMaterial"),
			DoubleSide: 2,
		},
	};
}

async function run() {
	const binary = readFileSync(new URL("../dist/wasm/gearbox3d-module-st.wasm", import.meta.url));
	await gearbox.init({
		mode: "st",
		instantiateWasm(imports, done) {
			WebAssembly.instantiate(binary, imports).then(({ instance }) => done(instance));
			return {};
		},
	});
	assert.equal(gearbox.isInitialized, true);
	assert.equal(gearbox.mode, "st");

	const world = gearbox.createWorld();
	world.setTimeStep(1 / 60);
	world.setGravity(0, -10, 0);

	// 1. Core body creation & SIMD integration
	const sphere = world.createBody({
		id: 10,
		x: 0,
		y: 10,
		z: 0,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1.0,
	});
	const box = world.createBody({
		id: 20,
		x: 5,
		y: 10,
		z: -2,
		shape: gearbox.shapes.BOX,
		width: 2,
		height: 2,
		depth: 2,
		mass: 4.0,
	});
	const floor = world.createBody({
		id: 30,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		y: 0,
		shape: gearbox.shapes.PLANE,
		nx: 0,
		ny: 1,
		nz: 0,
	});

	assert.equal(world.getBodyCount(), 3);
	assert.equal(world.getFixtureCount(), 3);
	assert.ok(sphere.mass > 0);
	assert.equal(box.mass, 4.0);
	assert.equal(floor.mass, 0.0);

	box.applyImpulse(8, 0, 0);
	box.applyTorque(0, 10, 0);
	for (let i = 0; i < 60; i++) world.step();

	assert.ok(Math.abs(sphere.vy - -10) < 1e-3, `Expected sphere.vy ~ -10, got ${sphere.vy}`);
	assert.ok(sphere.y < 5.1 && sphere.y > 4.8, `Expected sphere.y ~ 4.92, got ${sphere.y}`);
	assert.ok(Math.abs(box.vx - 2) < 1e-3, `Expected box.vx ~ 2, got ${box.vx}`);
	assert.ok(box.wy > 0, `Expected positive box.wy, got ${box.wy}`);
	assert.equal(floor.y, 0);

	// 2. Swap-and-pop removal & ID defragmentation
	const aabbHits = world.queryAABB(-1, 3, -1, 1, 7, 1);
	assert.ok(aabbHits.some((b) => b.id === 10), "Expected sphere in 3D AABB query");
	world.removeBody(sphere);
	assert.equal(world.getBodyCount(), 2);
	assert.equal(world.getBodyById(10), undefined);
	assert.ok(Math.abs(box.vx - 2) < 1e-3, "Surviving body SoA data must remain intact after swap-and-pop");
	world.defragmentInternalIds();
	assert.equal(box.internalId, 1);

	// 3. Phase A: Concave TriangleMesh L-corner collision
	world.clear();
	world.setTimeStep(1 / 60);
	world.setGravity(0, -9.81, 0);
	// Floor y=0 (x in [-4, 0], z in [-4, 4]) + vertical wall x=0 (y in [0, 4], z in [-4, 4])
	const cornerVerts = [
		-4, 0, -4, 0, 0, -4, 0, 0, 4, -4, 0, 4,
		0, 4, -4, 0, 4, 4,
	];
	const cornerIdx = [
		0, 2, 1, 0, 3, 2, // floor (+Y normal)
		1, 2, 5, 1, 5, 4, // wall (-X normal)
	];
	const cornerHandle = world.createTriangleMeshShape(cornerVerts, cornerIdx);
	assert.ok(cornerHandle >= 0);
	assert.equal(world.getShapeDescriptor(cornerHandle)?.kind, "triangleMesh");
	world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.TRIANGLE_MESH,
		shapeHandle: cornerHandle,
		sFriction: 0.2,
		kFriction: 0.15,
		restitution: 0.1,
	});
	const cornerBall = world.createBody({
		id: 2,
		x: -1.8,
		y: 0.55,
		z: 0,
		vx: 3.5,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1.0,
		restitution: 0.1,
	});
	for (let i = 0; i < 90; i++) world.step();
	assert.ok(cornerBall.x <= -0.42, `Ball should be stopped by concave corner wall, got x=${cornerBall.x}`);
	assert.ok(cornerBall.y >= 0.42 && cornerBall.y < 1.2, `Ball should stay on floor at corner, got y=${cornerBall.y}`);

	// 4. Phase A: Heightfield terrain collision
	world.clear();
	world.setGravity(0, -9.81, 0);
	// 5x5 heightfield at y = 1.0 everywhere
	const hfHeights = new Float32Array(25).fill(1.0);
	const hfHandle = world.createHeightfieldShape(5, 5, 2.0, 2.0, hfHeights);
	assert.ok(hfHandle >= 0);
	assert.equal(world.getShapeDescriptor(hfHandle)?.kind, "heightfield");
	world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.HEIGHTFIELD,
		shapeHandle: hfHandle,
		restitution: 0.0,
	});
	const hfSphere = world.createBody({
		id: 2,
		x: 0.3,
		y: 3.0,
		z: -0.4,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1.0,
		restitution: 0.0,
	});
	for (let i = 0; i < 120; i++) world.step();
	assert.ok(
		Math.abs(hfSphere.y - 1.5) < 0.08,
		`Expected sphere settled on y=1 heightfield at y~1.5, got ${hfSphere.y}`,
	);

	// 5. Phase A + D: Indexless ConvexHull (octahedron) raycast & buoyancy
	world.clear();
	world.setGravity(0, -9.81, 0);
	const octaVerts = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
	const octaHandle = world.createConvexHullShape(octaVerts);
	assert.ok(octaHandle >= 0);
	assert.equal(world.getShapeDescriptor(octaHandle)?.kind, "convexHull");
	const octaBody = world.createBody({
		id: 10,
		x: 0,
		y: 0,
		z: 0,
		shape: gearbox.shapes.CONVEX_HULL,
		shapeHandle: octaHandle,
		density: 300,
		canSleep: false,
	});
	// Raycast along -X toward octahedron at origin -> hits near x=1
	const rayHit = world.raycast(5, 0, 0, -5, 0, 0);
	assert.ok(rayHit !== null, "Expected raycast to hit indexless convex hull");
	assert.equal(rayHit.body.id, 10);
	assert.ok(Math.abs(rayHit.x - 1.0) < 0.05, `Expected hit x~1.0, got ${rayHit.x}`);
	assert.ok(rayHit.nx > 0.3, `Expected outward +X normal component, got nx=${rayHit.nx}`);

	// Submerge in water y=2.0 -> full octahedron volume = 4/3 ~ 1.333, buoys upward
	world.setWater({ surfacePoint: { x: 0, y: 2.0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, density: 1000, drag: true });
	assert.equal(world.waterPlane?.surfacePoint.y, 2.0);
	octaBody.setBuoyancy({ linearDrag: 1.0, angularDrag: 1.0 });
	const subOcta = octaBody.submersion;
	assert.ok(subOcta.fraction > 0.95, `Expected fully submerged octahedron fraction ~1, got ${subOcta.fraction}`);
	assert.ok(Math.abs(subOcta.volume - 4 / 3) < 0.15, `Expected octahedron volume ~1.333, got ${subOcta.volume}`);
	for (let i = 0; i < 45; i++) world.step();
	assert.ok(octaBody.y > 0.5, `Expected buoyant octahedron to rise, got y=${octaBody.y}`);

	// 6. Phase A: POINT collision against floor plane
	world.clear();
	world.setGravity(0, -9.81, 0);
	world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.PLANE,
		nx: 0,
		ny: 1,
		nz: 0,
		restitution: 0.0,
	});
	const ptBody = world.createBody({
		id: 2,
		x: 0,
		y: 1.5,
		z: 0,
		shape: gearbox.shapes.POINT,
		mass: 1.0,
		restitution: 0.0,
	});
	for (let i = 0; i < 90; i++) world.step();
	assert.ok(ptBody.y >= -0.05 && ptBody.y <= 0.1, `Expected POINT to settle on plane y=0, got y=${ptBody.y}`);

	// 7. Phase B: 7-box stack stability
	world.clear();
	world.setGravity(0, -9.81, 0);
	world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.PLANE,
		nx: 0,
		ny: 1,
		nz: 0,
		sFriction: 0.7,
		kFriction: 0.6,
		restitution: 0.0,
	});
	const stackBoxes = [];
	for (let i = 0; i < 7; i++) {
		stackBoxes.push(
			world.createBody({
				id: 10 + i,
				x: 0,
				y: 0.5 + i * 1.002,
				z: 0,
				shape: gearbox.shapes.BOX,
				width: 1,
				height: 1,
				depth: 1,
				density: 1.0,
				restitution: 0.0,
				sFriction: 0.7,
				kFriction: 0.6,
			}),
		);
	}
	for (let i = 0; i < 120; i++) world.step();
	const topBox = stackBoxes[6];
	assert.ok(
		topBox.y > 6.2 && Math.abs(topBox.x) < 0.25 && Math.abs(topBox.z) < 0.25,
		`7-box stack should stay upright, top=(${topBox.x.toFixed(3)}, ${topBox.y.toFixed(3)}, ${topBox.z.toFixed(3)})`,
	);

	// 8. Phase B: Tilted-box KRB energy conservation
	world.clear();
	world.setGravity(0, -9.81, 0);
	world.setHasKrb(true);
	world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.PLANE,
		nx: 0,
		ny: 1,
		nz: 0,
		restitution: 1.0,
		sFriction: 0.0,
		kFriction: 0.0,
	});
	const tiltAngle = 0.45;
	world.createBody({
		id: 2,
		x: 0,
		y: 4.0,
		z: 0,
		qx: Math.sin(tiltAngle * 0.5),
		qy: 0,
		qz: 0,
		qw: Math.cos(tiltAngle * 0.5),
		shape: gearbox.shapes.BOX,
		width: 1.2,
		height: 0.8,
		depth: 0.9,
		density: 1.0,
		restitution: 1.0,
		sFriction: 0.0,
		kFriction: 0.0,
		canSleep: false,
	});
	const e0 = computeTotalEnergy(world, 9.81);
	let maxE = e0;
	for (let i = 0; i < 180; i++) {
		world.step();
		const e = computeTotalEnergy(world, 9.81);
		if (e > maxE) maxE = e;
	}
	assert.ok(
		maxE <= e0 * 1.03,
		`KRB must prevent fake energy gain on tilted box bounce: E0=${e0.toFixed(3)}, maxE=${maxE.toFixed(3)}`,
	);

	// 9. Phase C: Multi-turn HingeJoint + GearJoint
	world.clear();
	world.setGravity(0, 0, 0);
	const gBase = world.createBody({
		id: 1,
		type: gearbox.bodyTypes.FIXED_OBJECT,
		shape: gearbox.shapes.SPHERE,
		radius: 0.2,
	});
	const rotor1 = world.createBody({
		id: 2,
		x: 0,
		y: 0,
		z: 0,
		shape: gearbox.shapes.BOX,
		width: 1,
		height: 0.3,
		depth: 0.3,
		density: 1.0,
		canSleep: false,
	});
	const rotor2 = world.createBody({
		id: 3,
		x: 3,
		y: 0,
		z: 0,
		shape: gearbox.shapes.BOX,
		width: 1,
		height: 0.3,
		depth: 0.3,
		density: 1.0,
		canSleep: false,
	});
	const hinge1 = world.createHingeJoint(gBase, rotor1, {
		worldAnchor: { x: 0, y: 0, z: 0 },
		worldAxis: { x: 0, y: 0, z: 1 },
		enableMotor: true,
		motorSpeed: 6.0,
		maxMotorTorque: 50.0,
	});
	const hinge2 = world.createHingeJoint(gBase, rotor2, {
		worldAnchor: { x: 3, y: 0, z: 0 },
		worldAxis: { x: 0, y: 0, z: 1 },
	});
	const gearRatio = 2.0;
	world.createGearJoint(hinge1, hinge2, { id: 99, ratio: gearRatio });
	for (let i = 0; i < 180; i++) world.step(); // 3.0s -> > 2*pi rad unwrapped
	const a1 = hinge1.getJointAngle();
	const a2 = hinge2.getJointAngle();
	assert.ok(Math.abs(a1) > Math.PI * 2, `Expected multi-turn unwrapped hinge angle > 2pi, got ${a1}`);
	assert.ok(
		Math.abs(a1 + gearRatio * a2) < 0.25,
		`Expected GearJoint constraint a1 + 2*a2 ~ 0, got a1=${a1}, a2=${a2}`,
	);

	// 10. Phase D: Horizontal Cylinder exact buoyancy centroid (~ -4R/(3*pi)) & inertia-aware angular drag
	world.clear();
	world.setGravity(0, 0, 0);
	world.setWater({ surfacePoint: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, density: 1000, drag: true });
	const R = 1.0;
	const s45 = Math.SQRT1_2;
	const hCyl = world.createBody({
		id: 1,
		x: 0,
		y: 0,
		z: 0,
		qx: 0,
		qy: 0,
		qz: s45,
		qw: s45, // rotate +Y cylinder axis onto horizontal X axis
		shape: gearbox.shapes.CYLINDER,
		radius: R,
		halfHeight: 1.5,
		density: 500,
		canSleep: false,
	});
	hCyl.setBuoyancy({ linearDrag: 0, angularDrag: 2.0 });
	const cylSub = hCyl.submersion;
	const expectedCy = -(4 * R) / (3 * Math.PI);
	assert.ok(Math.abs(cylSub.fraction - 0.5) < 0.02, `Expected half-submerged cylinder fraction ~0.5, got ${cylSub.fraction}`);
	assert.ok(
		cylSub.center !== null && Math.abs(cylSub.center.y - expectedCy) < 0.03,
		`Expected horizontal cylinder buoyancy centroid y ~ ${expectedCy.toFixed(4)}, got ${cylSub.center?.y}`,
	);

	// Inertia-aware angular drag: two fully submerged boxes of different sizes with same angularDrag decay identically
	world.setWater({ surfacePoint: { x: 0, y: 10, z: 0 }, normal: { x: 0, y: 1, z: 0 }, density: 1000, drag: true });
	const smallSpin = world.createBody({
		id: 2,
		x: -4,
		y: 0,
		z: 0,
		wy: 5.0,
		shape: gearbox.shapes.BOX,
		width: 0.5,
		height: 0.5,
		depth: 0.5,
		density: 1000,
		canSleep: false,
	});
	const bigSpin = world.createBody({
		id: 3,
		x: 4,
		y: 0,
		z: 0,
		wy: 5.0,
		shape: gearbox.shapes.BOX,
		width: 2.0,
		height: 2.0,
		depth: 2.0,
		density: 1000,
		canSleep: false,
	});
	smallSpin.setBuoyancy({ linearDrag: 0, angularDrag: 3.0 });
	bigSpin.setBuoyancy({ linearDrag: 0, angularDrag: 3.0 });
	for (let i = 0; i < 30; i++) world.step();
	assert.ok(smallSpin.wy > 0 && smallSpin.wy < 3.0, `Expected smooth angular decay, got smallSpin.wy=${smallSpin.wy}`);
	assert.ok(
		Math.abs(smallSpin.wy - bigSpin.wy) < 0.05,
		`Inertia-aware angular drag should decay independent of body size: small=${smallSpin.wy}, big=${bigSpin.wy}`,
	);

	// 11. Phase D: Spatially varying AirGrid3D
	world.clear();
	world.setGravity(0, 0, 0);
	// 2x2x2 grid covering x in [-5, 5], y in [-5, 5], z in [-5, 5] (spacing = 10)
	// ix=0 -> wind +12 m/s X, ix=1 -> wind -12 m/s X
	const samples = new Float32Array(2 * 2 * 2 * 4);
	for (let iz = 0; iz < 2; iz++) {
		for (let iy = 0; iy < 2; iy++) {
			for (let ix = 0; ix < 2; ix++) {
				const base = (iz * 4 + iy * 2 + ix) * 4;
				samples[base + 0] = ix === 0 ? 12.0 : -12.0;
				samples[base + 1] = 0.0;
				samples[base + 2] = 0.0;
				samples[base + 3] = 1.225;
			}
		}
	}
	assert.equal(
		world.setAirGrid({ nx: 2, ny: 2, nz: 2, origin: { x: -5, y: -5, z: -5 }, spacing: 10.0, samples }),
		true,
	);
	const leftBall = world.createBody({
		id: 1,
		x: -4.5,
		y: 0,
		z: 0,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1.0,
		canSleep: false,
	});
	const rightBall = world.createBody({
		id: 2,
		x: 4.5,
		y: 0,
		z: 0,
		shape: gearbox.shapes.SPHERE,
		radius: 0.5,
		density: 1.0,
		canSleep: false,
	});
	leftBall.setAerodynamics({ cd: 1.0 });
	rightBall.setAerodynamics({ cd: 1.0 });
	for (let i = 0; i < 30; i++) world.step();
	assert.ok(leftBall.vx > 0.5, `Expected leftBall blown +X by AirGrid3D, got vx=${leftBall.vx}`);
	assert.ok(rightBall.vx < -0.5, `Expected rightBall blown -X by AirGrid3D, got vx=${rightBall.vx}`);

	// 12. Zero-copy batched spatial query: queryRadiusBatch
	const batchRes = world.queryRadiusBatch([
		{ x: leftBall.x, y: leftBall.y, z: leftBall.z, radius: 1.0 },
		{ x: rightBall.x, y: rightBall.y, z: rightBall.z, radius: 1.0, exclude: rightBall },
		{ x: rightBall.x, y: rightBall.y, z: rightBall.z, radius: 1.0 },
	]);
	assert.equal(batchRes.length, 3);
	assert.ok(batchRes[0].some((b) => b.id === 1), "Expected batch query 0 to hit leftBall");
	assert.equal(batchRes[1].length, 0, "Expected batch query 1 with exclude to return 0 hits");
	assert.ok(batchRes[2].some((b) => b.id === 2), "Expected batch query 2 to hit rightBall");

	// 13. Phase E: Gearbox3DDebugRenderer driven by live WASM World
	world.clear();
	world.setGravity(0, -9.81, 0);
	const { THREE, scene } = createMockThree();
	const debug = new Gearbox3DDebugRenderer(THREE, scene, world);

	const liveMeshH = world.createTriangleMeshShape([-2, 0, -2, 2, 0, -2, 2, 0, 2], [0, 2, 1]);
	const liveHfH = world.createHeightfieldShape(2, 2, 2, 2, [0, 0.5, 0.5, 1]);
	const liveHullH = world.createConvexHullShape(octaVerts);

	const bMesh = world.createBody({ id: 1, type: gearbox.bodyTypes.FIXED_OBJECT, shape: gearbox.shapes.TRIANGLE_MESH, shapeHandle: liveMeshH });
	const bHf = world.createBody({ id: 2, type: gearbox.bodyTypes.FIXED_OBJECT, y: -2, shape: gearbox.shapes.HEIGHTFIELD, shapeHandle: liveHfH });
	const bHull = world.createBody({ id: 3, x: 0, y: 4, z: 0, wy: 4.0, shape: gearbox.shapes.CONVEX_HULL, shapeHandle: liveHullH, density: 1.0, canSleep: false });
	world.createDistanceJoint(bMesh, bHull, { id: 77, anchorA: { x: 0, y: 0, z: 0 }, anchorB: { x: 0, y: 0, z: 0 } });
	world.setWater({ surfacePoint: { x: 0, y: 1.5, z: 0 }, normal: { x: 0, y: 1, z: 0 }, density: 1000 });

	world.step();
	debug.sync(0.5);

	const root = scene.children[0];
	const bodyGroups = root.children.filter((c) => c.type === "Group");
	assert.equal(bodyGroups.length, 3, "Expected 3 body groups in debug renderer");
	for (const g of bodyGroups) {
		assert.equal(g.children[0].geometry.type, "BufferGeometry", "Expected real BufferGeometry for pooled shape");
		assert.equal(g.children[0].geometry.normalsComputed, true, "Expected computeVertexNormals called");
	}
	const waterOverlay = root.children.find((c) => c.name === "Gearbox3DWaterPlane");
	assert.ok(waterOverlay, "Expected water plane overlay from live WASM world.setWater");
	assert.equal(waterOverlay.position.y, 1.5);

	const jointOverlay = root.children.find((c) => c.name === "Gearbox3DJointLines");
	assert.ok(jointOverlay, "Expected joint line overlay from live WASM world joint");
	assert.equal(jointOverlay.geometry.attributes.position.array.length, 6);

	// Verify interpolated hull group quaternion is unit-length
	const hullGroup = bodyGroups[2];
	const qNorm = Math.hypot(
		hullGroup.quaternion.x,
		hullGroup.quaternion.y,
		hullGroup.quaternion.z,
		hullGroup.quaternion.w,
	);
	assert.ok(Math.abs(qNorm - 1.0) < 1e-4, `Expected unit interpolated quaternion, got norm=${qNorm}`);

	debug.dispose();

	// 14. Opt-in read-only engine diagnostics & bit-exact parity (disabled vs enabled)
	{
		const runStack = (enableDiag) => {
			const w = gearbox.createWorld();
			w.setTimeStep(1 / 60);
			w.setGravity(0, -9.81, 0);
			if (enableDiag) w.setDiagnosticsEnabled(true);
			assert.equal(w.getDiagnosticsEnabled(), enableDiag);

			w.createBody({
				id: 1,
				type: gearbox.bodyTypes.FIXED_OBJECT,
				shape: gearbox.shapes.PLANE,
				nx: 0,
				ny: 1,
				nz: 0,
				sFriction: 0.7,
				kFriction: 0.6,
			});
			const boxes = [];
			for (let i = 0; i < 5; i++) {
				boxes.push(
					w.createBody({
						id: 10 + i,
						x: 0,
						y: 0.5 + i * 1.002,
						z: 0,
						shape: gearbox.shapes.BOX,
						width: 1,
						height: 1,
						depth: 1,
						density: 1.0,
						sFriction: 0.7,
						kFriction: 0.6,
						canSleep: false,
					}),
				);
			}
			for (let s = 0; s < 45; s++) w.step();

			const contacts = w.getDiagnosticContacts();
			const islands = w.getDiagnosticIslands();
			const bvh = w.getDiagnosticBvhNodes();
			const inertia = w.getDiagnosticInertiaAxes();

			if (!enableDiag) {
				assert.equal(contacts.length, 0, "Disabled diagnostics must return 0 contacts");
				assert.equal(islands.length, 0, "Disabled diagnostics must return 0 islands");
				assert.equal(bvh.length, 0, "Disabled diagnostics must return 0 BVH nodes");
				assert.equal(inertia.length, 0, "Disabled diagnostics must return 0 inertia records");
			} else {
				assert.ok(contacts.length > 0, "Enabled diagnostics must report contacts");
				assert.equal(islands.length, 6, "Expected 6 island entries (floor + 5 boxes)");
				assert.ok(bvh.length >= 6, "Expected BVH nodes >= fixture count");
				assert.equal(inertia.length, 5, "Expected 5 dynamic inertia records");
			}

			const snapshot = boxes.map((b) => [b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz]);
			w.destroy();
			return snapshot;
		};

		const offSnap = runStack(false);
		const onSnap = runStack(true);
		assert.deepEqual(onSnap, offSnap, "Opt-in diagnostics must be bit-identical to disabled run");
	}

	world.clear();
	assert.equal(world.getBodyCount(), 0);
	assert.equal(world.waterPlane, null);
	assert.equal(world.getShapeDescriptor(liveMeshH), undefined);
	world.destroy();

	testImpactReplay(gearbox);
	await import("./snapshot-smoke.mjs");
	console.log("Gearbox3D WASM smoke test including impact replay PASSED!");
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
