import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gearbox from "../dist/js/gearbox.js";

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

	// 1. Create bodies with different 3D shapes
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

	// 2. Step simulation and verify zero-copy SIMD integration
	box.applyImpulse(8, 0, 0);
	box.applyTorque(0, 10, 0);
	for (let i = 0; i < 60; i++) world.step();

	assert.ok(Math.abs(sphere.vy - -10) < 1e-3, `Expected sphere.vy ~ -10, got ${sphere.vy}`);
	assert.ok(sphere.y < 5.1 && sphere.y > 4.8, `Expected sphere.y ~ 4.92, got ${sphere.y}`);
	assert.ok(Math.abs(box.vx - 2) < 1e-3, `Expected box.vx ~ 2, got ${box.vx}`);
	assert.ok(box.wy > 0, `Expected positive box.wy, got ${box.wy}`);
	assert.equal(floor.y, 0);

	// 3. Test fluid / joint / spatial query APIs
	world.setWater({ surfacePoint: { x: 0, y: 0, z: 0 }, density: 1000 });
	sphere.setBuoyancy(true);
	world.setAir({ density: 1.225, velocity: { x: 1, y: 0, z: 0 } });
	box.setAerodynamics({ cd: 1.05 });
	const spring = world.createSpringJoint(sphere, box, { frequencyHz: 4, dampingRatio: 0.7 });
	assert.equal(spring.frequencyHz, 4);

	const aabbHits = world.queryAABB(-1, 3, -1, 1, 7, 1);
	assert.ok(aabbHits.some((b) => b.id === 10), "Expected sphere in 3D AABB query");

	// 4. Test swap-and-pop removal & slot index synchronization
	world.removeBody(sphere);
	assert.equal(world.getBodyCount(), 2);
	assert.equal(world.getBodyById(10), undefined);
	assert.equal(world.getBodyById(20)?.id, 20);
	assert.ok(Math.abs(box.vx - 2) < 1e-3, "Surviving body SoA data must remain intact after swap-and-pop");

	// 5. Test ID defragmentation
	world.defragmentInternalIds();
	assert.equal(box.internalId, 1);

	// 6. Test Phase 3 & 4 WASM/TS bindings: ShapePool, Hinge/Slider limits & motors, AirGrid/DragSurfaces/LiftingSurfaces
	const hullHandle = world.createConvexHullShape([
		-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
		-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
	]);
	assert.ok(hullHandle >= 0, "Expected valid convex hull handle");
	const hullBody = world.createBody({
		id: 40,
		x: -4,
		y: 5,
		z: 0,
		shape: gearbox.shapes.CONVEX_HULL,
		shapeHandle: hullHandle,
		density: 1.0,
	});
	const meshHandle = world.createTriangleMeshShape(
		[-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5],
		[0, 2, 1, 0, 3, 2],
	);
	assert.ok(meshHandle >= 0, "Expected valid triangle mesh handle");
	const hfHandle = world.createHeightfieldShape(2, 2, 2.0, 2.0, [0, 0, 0, 0]);
	assert.ok(hfHandle >= 0, "Expected valid heightfield handle");
	world.releaseShape(meshHandle);
	world.releaseShape(hfHandle);

	const hinge = world.createHingeJoint(floor, hullBody, {
		worldAnchor: { x: -4, y: 5, z: 0 },
		worldAxis: { x: 0, y: 0, z: 1 },
		enableLimit: true,
		lowerAngle: -0.5,
		upperAngle: 0.5,
		enableMotor: true,
		motorSpeed: 2.0,
		maxMotorTorque: 50.0,
	});
	assert.equal(typeof hinge.getJointAngle(), "number");

	const slider = world.createSliderJoint(floor, box, {
		worldAxis: { x: 1, y: 0, z: 0 },
		enableLimit: true,
		lowerTranslation: -2.0,
		upperTranslation: 2.0,
		enableMotor: true,
		motorSpeed: 1.0,
		maxMotorForce: 20.0,
	});
	assert.equal(typeof slider.getJointTranslation(), "number");

	// Verify worldAxis transforms into rotated body-local space for HingeJoint & SliderJoint
	const s45 = Math.SQRT1_2; // +90 deg around Z: local +X -> world +Y
	const rotBody = world.createBody({
		id: 50,
		x: 2,
		y: 5,
		z: 0,
		qx: 0,
		qy: 0,
		qz: s45,
		qw: s45,
		shape: gearbox.shapes.BOX,
		width: 1,
		height: 1,
		depth: 1,
		density: 1.0,
	});
	const rotHinge = world.createHingeJoint(rotBody, floor, {
		worldAnchor: { x: 2, y: 5, z: 0 },
		worldAxis: { x: 0, y: 1, z: 0 },
	});
	assert.ok(Math.abs(rotHinge.axisA.x - 1) < 1e-4 && Math.abs(rotHinge.axisA.y) < 1e-4, `Expected hinge local axisA ~(1,0,0), got (${rotHinge.axisA.x}, ${rotHinge.axisA.y}, ${rotHinge.axisA.z})`);
	assert.ok(Math.abs(rotHinge.axisB.y - 1) < 1e-4 && Math.abs(rotHinge.axisB.x) < 1e-4, `Expected hinge local axisB ~(0,1,0), got (${rotHinge.axisB.x}, ${rotHinge.axisB.y}, ${rotHinge.axisB.z})`);

	const rotSlider = world.createSliderJoint(rotBody, box, {
		worldAxis: { x: 0, y: 1, z: 0 },
	});
	assert.ok(Math.abs(rotSlider.axisA.x - 1) < 1e-4 && Math.abs(rotSlider.axisA.y) < 1e-4, `Expected slider local axisA ~(1,0,0), got (${rotSlider.axisA.x}, ${rotSlider.axisA.y}, ${rotSlider.axisA.z})`);

	// Verify GearJoint registers all connected bodies and cleans up when a referenced joint is removed
	const gear = world.createGearJoint(rotHinge, rotSlider, { id: 99, ratio: 1.0 });
	assert.equal(gear.getConnectedBodies().length, 3); // rotBody, floor, box
	world.removeJoint(rotHinge.internalId);
	assert.equal(world.getJointById(99), undefined);
	world.removeJoint(rotSlider.internalId);
	world.removeBody(rotBody);

	const gridOk = world.setAirGrid({
		nx: 2,
		ny: 2,
		nz: 2,
		origin: { x: -5, y: 0, z: -5 },
		spacing: 5.0,
		samples: new Float32Array(2 * 2 * 2 * 4).fill(1.0),
	});
	assert.equal(gridOk, true);
	hullBody.setDragSurfaces(1.1, [
		{ localCenter: { x: 0, y: 0, z: 0 }, localNormal: { x: 1, y: 0, z: 0 }, area: 1.0 },
	]);
	hullBody.setLiftingSurfaces([
		{
			localCenter: { x: 0, y: 0, z: 0 },
			localChordAxis: { x: 1, y: 0, z: 0 },
			localNormalAxis: { x: 0, y: 1, z: 0 },
			area: 2.0,
			polar: [
				{ alpha: -0.2, cl: -1.0, cd: 0.05 },
				{ alpha: 0.0, cl: 0.0, cd: 0.02 },
				{ alpha: 0.2, cl: 1.0, cd: 0.05 },
			],
		},
	]);
	world.step();

	// 7. Clear & destroy
	world.clear();
	assert.equal(world.getBodyCount(), 0);
	world.destroy();

	console.log("Gearbox3D WASM smoke test PASSED!");
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
