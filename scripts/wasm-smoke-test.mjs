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

	// 5. Test ID defragmentation & clear/destroy
	world.defragmentInternalIds();
	assert.equal(box.internalId, 1);
	world.clear();
	assert.equal(world.getBodyCount(), 0);
	world.destroy();

	console.log("Gearbox3D WASM smoke test PASSED!");
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
