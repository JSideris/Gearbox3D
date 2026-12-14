import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  Gearbox3DAdapter,
  SCENARIO_REGISTRY,
  ScenarioRunner,
  TelemetryRecorder,
  UnsupportedCapabilityError,
  ViewportRenderer,
  createSeededRng,
  getScenario,
  listScenarios,
  loadNodeEngine,
  resolveScenarioConfig,
} from "../../dist/site-node/headless.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const sandboxDir = path.join(repoRoot, ".decomposer/sandbox/phase1-tests");

function createMockThree() {
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
  }
  class Quat {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x;
      this.y = y;
      this.z = z;
      this.w = w;
    }
    set(x, y, z, w) {
      this.x = x;
      this.y = y;
      this.z = z;
      this.w = w;
      return this;
    }
    slerpQuaternions(qa, qb, t) {
      this.x = qa.x + (qb.x - qa.x) * t;
      this.y = qa.y + (qb.y - qa.y) * t;
      this.z = qa.z + (qb.z - qa.z) * t;
      this.w = qa.w + (qb.w - qa.w) * t;
      return this;
    }
  }
  class Mat4 {
    elements = new Array(16).fill(0);
    compose(pos, quat, scale) {
      this.last = { pos: { ...pos }, quat: { ...quat }, scale: { ...scale } };
      return this;
    }
  }
  class Object3D {
    name = "";
    visible = true;
    children = [];
    position = new Vec3();
    rotation = new Vec3();
    quaternion = new Quat();
    scale = new Vec3(1, 1, 1);
    castShadow = false;
    receiveShadow = false;
    userData = {};
    add(...objs) {
      this.children.push(...objs);
      return this;
    }
    remove(...objs) {
      for (const obj of objs) {
        const i = this.children.indexOf(obj);
        if (i !== -1) this.children.splice(i, 1);
      }
      return this;
    }
    lookAt() {}
  }
  class Scene extends Object3D {
    environment = null;
    environmentIntensity = 1;
  }
  class Group extends Object3D {
    type = "Group";
  }
  class PerspectiveCamera extends Object3D {
    constructor(fov = 45, aspect = 1, near = 0.1, far = 100) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
    }
    updateProjectionMatrix() {}
  }
  class OrthographicCamera extends Object3D {
    constructor(left = -1, right = 1, top = 1, bottom = -1, near = 0.1, far = 100) {
      super();
      this.left = left;
      this.right = right;
      this.top = top;
      this.bottom = bottom;
      this.near = near;
      this.far = far;
    }
    updateProjectionMatrix() {}
  }
  class DirectionalLight extends Object3D {
    shadow = {
      camera: new OrthographicCamera(),
      mapSize: { set() {} },
      normalBias: 0,
    };
  }
  class HemisphereLight extends Object3D {}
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
    disposed = false;
    setAttribute(name, attr) {
      this.attributes[name] = attr;
    }
    setIndex(idx) {
      this.index = idx;
    }
    computeVertexNormals() {}
    computeBoundingSphere() {}
    dispose() {
      this.disposed = true;
    }
  }
  const makeGeom = (type) =>
    class extends BufferGeometry {
      type = type;
      constructor(...args) {
        super();
        this.args = args;
      }
    };
  const makeMat = (type) =>
    class {
      type = type;
      disposed = false;
      constructor(params = {}) {
        this.params = params;
        this.color = {
          hex: params.color ?? 0xffffff,
          setHex(h) {
            this.hex = h;
          },
        };
      }
      dispose() {
        this.disposed = true;
      }
    };
  class Mesh extends Object3D {
    type = "Mesh";
    constructor(geometry, material) {
      super();
      this.geometry = geometry;
      this.material = material;
    }
  }
  class InstancedMesh extends Mesh {
    type = "InstancedMesh";
    instanceMatrix = { needsUpdate: false };
    matrices = [];
    disposed = false;
    constructor(geometry, material, count) {
      super(geometry, material);
      this.count = count;
    }
    setMatrixAt(index, mat) {
      this.matrices[index] = mat.last;
    }
    computeBoundingSphere() {}
    dispose() {
      this.disposed = true;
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
  class GridHelper extends LineSegments {
    constructor() {
      super(new BufferGeometry(), new (makeMat("LineBasicMaterial"))());
    }
    dispose() {
      this.geometry.dispose();
      this.material.dispose();
    }
  }

  return {
    Scene,
    Group,
    Mesh,
    InstancedMesh,
    LineSegments,
    GridHelper,
    PerspectiveCamera,
    OrthographicCamera,
    DirectionalLight,
    HemisphereLight,
    BufferGeometry,
    Float32BufferAttribute: BufferAttribute,
    BoxGeometry: makeGeom("BoxGeometry"),
    SphereGeometry: makeGeom("SphereGeometry"),
    CylinderGeometry: makeGeom("CylinderGeometry"),
    CapsuleGeometry: makeGeom("CapsuleGeometry"),
    PlaneGeometry: makeGeom("PlaneGeometry"),
    MeshStandardMaterial: makeMat("MeshStandardMaterial"),
    ShadowMaterial: makeMat("ShadowMaterial"),
    LineBasicMaterial: makeMat("LineBasicMaterial"),
    Vector3: Vec3,
    Quaternion: Quat,
    Matrix4: Mat4,
    DoubleSide: 2,
    PCFSoftShadowMap: 2,
  };
}

function testPrng() {
  const a = createSeededRng(1);
  const b = createSeededRng(1);
  for (let i = 0; i < 100; i++) {
    assert.equal(a.next(), b.next());
  }

  const parent1 = createSeededRng(42);
  const parent2 = createSeededRng(42);
  const child1 = parent1.fork(7);
  const child2 = parent2.fork(7);
  const childOther = parent1.fork(8);

  // Fork must not advance parent stream
  assert.equal(parent1.next(), parent2.next());
  assert.equal(parent1.getState(), parent2.getState());

  // Same salt produces identical child sequence; distinct salt diverges
  let sameOther = true;
  for (let i = 0; i < 20; i++) {
    const c1 = child1.next();
    const c2 = child2.next();
    const co = childOther.next();
    assert.equal(c1, c2);
    if (c1 !== co) sameOther = false;
  }
  assert.equal(sameOther, false, "Distinct fork salts must produce distinct streams");

  // Range / int / signed bounds
  const r = createSeededRng(999);
  for (let i = 0; i < 50; i++) {
    const v = r.range(-5, 5);
    assert.ok(v >= -5 && v < 5);
    const iv = r.int(3, 9);
    assert.ok(Number.isInteger(iv) && iv >= 3 && iv <= 9);
    const sv = r.signed();
    assert.ok(sv >= -1 && sv < 1);
  }
}

async function testSevenBoxStackAndRegistry(engine) {
  assert.ok(SCENARIO_REGISTRY.size >= 4);
  assert.ok(listScenarios({ category: "contact" }).some((s) => s.id === "seven-box-stack"));
  assert.equal(listScenarios({ category: "intro" }).length, 3);

  const scenario = getScenario("seven-box-stack");
  assert.ok(scenario, "seven-box-stack must be registered");

  const refCfg = resolveScenarioConfig("seven-box-stack", { presetId: "reference" });
  assert.equal(refCfg.referenceValid, true);
  const modCfg = resolveScenarioConfig("seven-box-stack", {
    presetId: "reference",
    params: { perturbation: 0.05 },
  });
  assert.equal(modCfg.referenceValid, false);

  // Reference run (300 steps)
  const runner = new ScenarioRunner(engine, scenario, {
    presetId: "reference",
    seed: 1,
    telemetryConfig: { maxSamples: Infinity },
  });
  runner.init();
  const summary = runner.stepMany(300);
  const refBodies = runner.getBodyStates();
  const csv = runner.getTelemetry().toCsv();
  runner.dispose();

  assert.equal(summary.steps, 300);
  assert.equal(summary.referenceValid, true);
  assert.equal(summary.allInvariantsPassed, true, `Failed invariants: ${JSON.stringify(summary.failedInvariants)}`);
  assert.ok(
    summary.finalMeasurements.maxLateralDriftM < 0.12,
    `Expected maxLateralDriftM < 0.12, got ${summary.finalMeasurements.maxLateralDriftM}`,
  );
  assert.ok(
    Math.abs(summary.finalMeasurements.topY - 6.5) < 0.15,
    `Expected |topY - 6.5| < 0.15, got ${summary.finalMeasurements.topY}`,
  );
  assert.ok(
    summary.finalMeasurements.topSpeedMps < 0.25,
    `Expected topSpeedMps < 0.25, got ${summary.finalMeasurements.topSpeedMps}`,
  );
  assert.ok(summary.telemetrySummary.wasmHeapBytes > 0);
  assert.ok(summary.telemetrySummary.worldEstimatedBytes > 0);
  assert.ok(summary.telemetrySummary.physicsMeanMs >= 0);

  // Verify CSV format
  const csvLines = csv.trim().split("\n");
  assert.equal(csvLines.length, 302, "Expected header + 301 samples (step 0..300)");
  assert.ok(
    csvLines[0].startsWith(
      "step,sim_time_s,physics_ms,render_ms,fps,wasm_heap_bytes,world_bytes,",
    ),
    `Unexpected CSV header: ${csvLines[0]}`,
  );
  assert.ok(csvLines[0].includes("maxLateralDriftM"));
  assert.ok(csvLines[0].includes("topY"));

  // Seeded-disturbed bit-identical determinism check
  const runDisturbed = () => {
    const r = new ScenarioRunner(engine, scenario, {
      presetId: "seeded-disturbed",
      seed: 42,
    });
    r.init();
    const s = r.stepMany(300);
    const states = r.getBodyStates();
    r.dispose();
    return { s, states };
  };
  const d1 = runDisturbed();
  const d2 = runDisturbed();
  assert.equal(d1.s.referenceValid, false);
  assert.deepEqual(d1.s.finalMeasurements, d2.s.finalMeasurements);
  assert.deepEqual(d1.states, d2.states);

  // Forced invariant failure check via step-indexed impulse action
  const failRunner = new ScenarioRunner(engine, scenario, {
    presetId: "reference",
    seed: 1,
  });
  failRunner.init();
  failRunner.enqueueAction({
    step: 5,
    type: "impulse",
    payload: { bodyId: 10, vx: 25, vy: 0, vz: 10 },
  });
  const failSummary = failRunner.stepMany(300);
  failRunner.dispose();
  assert.equal(failSummary.allInvariantsPassed, false);
  assert.ok(failSummary.failedInvariants.length > 0);

  // Home migrated scenes smoke check
  for (const [id, expectedDyn] of [
    ["zero-gravity", 27],
    ["box-tower", 36],
    ["sphere-drop", 45],
  ]) {
    const sc = getScenario(id);
    assert.ok(sc, `Missing migrated scenario ${id}`);
    const hr = new ScenarioRunner(engine, sc);
    const s0 = hr.init();
    assert.equal(s0.measurements.dynamicBodyCount, expectedDyn);
    hr.enqueueAction({ step: 1, type: "setGravity", payload: { enabled: true } });
    hr.enqueueAction({ step: 2, type: "impulse", payload: { bodyId: 2, vx: 4, vy: 2, vz: 0 } });
    const hSum = hr.stepMany(30);
    hr.dispose();
    assert.equal(hSum.allInvariantsPassed, true);
  }

  return { summary, refBodies };
}

function testHeadlessCli(expectedSummary) {
  rmSync(sandboxDir, { recursive: true, force: true });
  mkdirSync(sandboxDir, { recursive: true });
  const outJson = path.join(sandboxDir, "seven-box.json");
  const outCsv = path.join(sandboxDir, "seven-box.csv");

  const okRes = spawnSync(
    process.execPath,
    [
      path.join(repoRoot, "site/run-scenario.mjs"),
      "--scenario",
      "seven-box-stack",
      "--preset",
      "reference",
      "--seed",
      "1",
      "--steps",
      "300",
      "--out",
      outJson,
      "--csv",
      outCsv,
    ],
    { encoding: "utf8" },
  );
  assert.equal(okRes.status, 0, `CLI failed: ${okRes.stderr}`);
  assert.equal(existsSync(outJson), true);
  assert.equal(existsSync(outCsv), true);

  const parsed = JSON.parse(readFileSync(outJson, "utf8"));
  assert.equal(parsed.scenarioId, "seven-box-stack");
  assert.equal(parsed.steps, 300);
  assert.equal(parsed.allInvariantsPassed, true);
  assert.deepEqual(parsed.finalMeasurements, expectedSummary.finalMeasurements);

  // Unknown scenario -> exit code 2
  const badRes = spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/run-scenario.mjs"), "--scenario", "no-such-scene"],
    { encoding: "utf8" },
  );
  assert.equal(badRes.status, 2);

  rmSync(sandboxDir, { recursive: true, force: true });
}

function testTelemetryRecorderStandalone() {
  const rec = new TelemetryRecorder({ maxSamples: 5 });
  for (let i = 1; i <= 8; i++) {
    rec.recordStep({
      step: i,
      simTimeSec: i / 60,
      physicsStepMs: 0.4 + i * 0.05,
      wasmHeapBytes: 16 * 1024 * 1024,
      worldEstimatedBytes: 17 * 1024 * 1024,
      bodyCount: 8,
      fixtureCount: 8,
      sleepingCount: 0,
      measurements: { zVal: i * 2, aVal: i },
    });
    rec.recordRenderFrame(1.2, 16.67);
  }
  assert.equal(rec.getSamples().length, 5, "Ring buffer must cap retained samples");
  const summary = rec.getSummary();
  assert.ok(summary.physicsMedianMs > 0);
  assert.ok(summary.renderMedianMs > 0);
  assert.ok(summary.fps > 0);
  const csv = rec.toCsv();
  const header = csv.split("\n")[0];
  assert.equal(
    header,
    "step,sim_time_s,physics_ms,render_ms,fps,wasm_heap_bytes,world_bytes,aVal,zVal",
  );
}

async function testGearboxAdapter(engine) {
  const adapter = new Gearbox3DAdapter({ engine });
  const initInfo = await adapter.init({ mode: "st" });
  assert.equal(initInfo.actualMode, "st");

  const supported = adapter.supports([
    "rigid-body-3d",
    "krb",
    "joints-hinge",
    "buoyancy",
    "aerodynamics",
    "spatial-queries",
    "batch-queries",
  ]);
  assert.equal(supported.ok, true);
  assert.deepEqual(supported.unsupported, []);

  // Step seven-box-stack through AdapterWorld
  const world = adapter.createWorld({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
  });
  world.createBody({
    id: 1,
    type: "fixed",
    shape: "plane",
    normal: [0, 1, 0],
    restitution: 0,
    sFriction: 0.7,
    kFriction: 0.6,
  });
  for (let i = 0; i < 7; i++) {
    world.createBody({
      id: 10 + i,
      type: "dynamic",
      shape: "box",
      position: [0, 0.5 + i, 0],
      size: [1, 1, 1],
      density: 1,
      restitution: 0,
      sFriction: 0.7,
      kFriction: 0.6,
      canSleep: false,
    });
  }
  for (let step = 0; step < 300; step++) world.step();
  const topPose = world.getBodyPose(16);
  assert.ok(topPose && Math.abs(topPose.y - 6.5) < 0.15);
  assert.ok(Math.abs(topPose.x) < 0.12 && Math.abs(topPose.z) < 0.12);
  assert.ok(world.getMemoryUsage() > 0);
  world.destroy();
  adapter.dispose();

  // Forced unsupported capability must throw UnsupportedCapabilityError (no silent substitution)
  const gatedAdapter = new Gearbox3DAdapter({
    engine,
    capabilityOverrides: {
      buoyancy: {
        status: "unsupported",
        notes: "Disabled for contract enforcement test.",
      },
    },
  });
  await gatedAdapter.init({ mode: "st" });
  const check = gatedAdapter.supports(["rigid-body-3d", "buoyancy"]);
  assert.equal(check.ok, false);
  assert.equal(check.unsupported[0].capability, "buoyancy");
  assert.match(check.unsupported[0].reason, /contract enforcement test/);

  const gatedWorld = gatedAdapter.createWorld();
  assert.throws(
    () => gatedWorld.setWater({ surfaceY: 1.0 }),
    (err) =>
      err instanceof UnsupportedCapabilityError &&
      err.adapterId === "gearbox3d" &&
      err.capability === "buoyancy",
  );
  gatedWorld.destroy();
  gatedAdapter.dispose();
}

function testViewportRendererDisposal(engine) {
  const THREE = createMockThree();
  const viewport = new ViewportRenderer({
    THREE,
    mode: "showcase",
    enablePointerControls: false,
  });

  const sceneIds = ["seven-box-stack", "zero-gravity", "box-tower", "sphere-drop"];
  let runner = null;
  const countsAfterSwitch = [];

  for (const id of sceneIds) {
    if (runner) runner.dispose();
    runner = new ScenarioRunner(engine, getScenario(id));
    runner.init();
    viewport.setScenario(runner);
    runner.stepMany(5);

    const stepBeforeModes = runner.getStep();
    viewport.setMode("showcase");
    viewport.render(1.0);
    viewport.setMode("interactive");
    viewport.setOverlays({ bodyAxes: true });
    viewport.render(0.5);
    viewport.setMode("debug");
    viewport.render(1.0);
    viewport.setMode("showcase");
    viewport.render(1.0);

    // Switching render modes must never reset or perturb simulation step
    assert.equal(runner.getStep(), stepBeforeModes);
    countsAfterSwitch.push(viewport.getTrackedResourceCounts());
  }

  // Repeated scene switches must not monotonically accumulate geometries or materials
  assert.ok(
    countsAfterSwitch[countsAfterSwitch.length - 1].geometries <=
      countsAfterSwitch[0].geometries + 2,
    `Expected bounded geometries across switches, got ${JSON.stringify(countsAfterSwitch)}`,
  );

  viewport.dispose();
  if (runner) runner.dispose();

  const afterDispose = viewport.getTrackedResourceCounts();
  assert.deepEqual(afterDispose, {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });
}

function testViewportRendererSeams(engine) {
  const THREE = createMockThree();
  const renderedCalls = [];
  const customRenderer = {
    size: null,
    disposed: false,
    setSize(w, h) {
      this.size = { w, h };
    },
    setPixelRatio() {},
    render(scene, camera) {
      renderedCalls.push({ scene, camera });
    },
    dispose() {
      this.disposed = true;
    },
  };

  let nextHits = [];
  class MockRaycaster {
    ray = { direction: { x: 0, y: -0.5, z: -0.866 } };
    setFromCamera(ndc, camera) {
      this.ndc = ndc;
      this.camera = camera;
    }
    intersectObjects(objects) {
      return nextHits(objects);
    }
  }
  THREE.Raycaster = MockRaycaster;

  const classes = new Set();
  const mockCanvas = {
    clientWidth: 640,
    clientHeight: 480,
    classList: {
      contains: (c) => classes.has(c),
      add: (c) => classes.add(c),
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    addEventListener() {},
    removeEventListener() {},
  };

  const viewport = new ViewportRenderer({
    THREE,
    canvas: mockCanvas,
    renderer: customRenderer,
    mode: "showcase",
    enablePointerControls: false,
  });

  // Camera preset + orbit pitch clamping ([0.05, 1.45])
  viewport.resize(640, 480);
  assert.deepEqual(customRenderer.size, { w: 640, h: 480 });
  viewport.setCameraPreset({
    id: "ortho-test",
    label: "Ortho Test",
    projection: "orthographic",
    position: [0, 10, 0.001],
    target: [0, 0, 0],
    orthoHeight: 10,
  });
  viewport.setOrbit(0, 5.0);
  viewport.render(1.0);
  const camHigh = renderedCalls.at(-1).camera;
  const distHigh = Math.hypot(camHigh.position.x, camHigh.position.y, camHigh.position.z);
  assert.ok(
    Math.abs(Math.asin(camHigh.position.y / distHigh) - 1.45) < 1e-6,
    "Pitch must clamp to MAX_PITCH = 1.45",
  );

  viewport.setOrbit(0, -5.0);
  viewport.render(1.0);
  const camLow = renderedCalls.at(-1).camera;
  const distLow = Math.hypot(camLow.position.x, camLow.position.y, camLow.position.z);
  assert.ok(
    Math.abs(Math.asin(camLow.position.y / distLow) - 0.05) < 1e-6,
    "Pitch must clamp to MIN_PITCH = 0.05",
  );
  assert.equal(classes.has("ready"), true, "render() must mark canvas ready");

  // Instanced & individual picking + interpolated sync(0.5)
  const instancedRunner = new ScenarioRunner(engine, getScenario("box-tower"));
  instancedRunner.init();
  viewport.setScenario(instancedRunner);
  instancedRunner.stepMany(2);
  viewport.sync(0.5);

  const litGroup = renderedCalls.at(-1).scene.children.find(
    (c) => c.name === "GearboxLitGroup",
  );
  const instancedMesh = litGroup.children.find((c) => c.type === "InstancedMesh");
  assert.ok(instancedMesh, "box-tower must create at least one InstancedMesh");
  const expectedInstancedId = instancedMesh.userData.instancedBodyIds[0];
  const instBody = instancedRunner.getWorld().getBodyById(expectedInstancedId);
  const midY = instBody.prevY + (instBody.y - instBody.prevY) * 0.5;
  assert.ok(
    Math.abs(instancedMesh.matrices[0].pos.y - midY) < 1e-5,
    "sync(0.5) must interpolate instanced body position",
  );

  nextHits = (objects) => {
    const target = objects.find((o) => o.type === "InstancedMesh");
    return target
      ? [{ object: target, instanceId: 0, point: { x: 1, y: 2, z: 3 } }]
      : [];
  };
  const instHit = viewport.pickBody(320, 240);
  assert.equal(instHit?.bodyId, expectedInstancedId);

  const SavedInstancedMesh = THREE.InstancedMesh;
  THREE.InstancedMesh = undefined;
  const indivRunner = new ScenarioRunner(engine, getScenario("seven-box-stack"));
  indivRunner.init();
  viewport.setScenario(indivRunner);
  THREE.InstancedMesh = SavedInstancedMesh;
  indivRunner.stepMany(1);
  viewport.sync(0.5);

  nextHits = (objects) => {
    const target = objects.find((o) => o.userData?.bodyId !== undefined);
    return target
      ? [{ object: target, point: { x: 0, y: 1, z: 0 } }]
      : [];
  };
  const indivHit = viewport.pickBody(320, 240);
  assert.ok(indivHit && typeof indivHit.bodyId === "number");

  // Debug mode wireframe overlay toggle rebuilds debug renderer cleanly
  viewport.setMode("debug");
  const debugRoot = renderedCalls.at(-1).scene.children.find(
    (c) => c.name === "GearboxDebugContainer",
  );
  assert.ok(debugRoot.children.length > 0);
  viewport.setOverlays({ wireframe: true });
  assert.ok(debugRoot.children.length > 0);

  // Idempotent double-dispose & post-dispose no-ops (injected renderer not disposed)
  viewport.dispose();
  viewport.dispose();
  assert.equal(customRenderer.disposed, false, "Injected renderer must not be disposed");
  assert.equal(viewport.render(1.0), 0, "render() after dispose() must return 0");
  viewport.setScenario(indivRunner);
  viewport.sync(1.0);
  assert.deepEqual(viewport.getTrackedResourceCounts(), {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });

  instancedRunner.dispose();
  indivRunner.dispose();
}

async function main() {
  testPrng();
  testTelemetryRecorderStandalone();

  const { engine, runtime } = await loadNodeEngine({ mode: "st" });
  assert.equal(runtime.environment, "node");
  assert.equal(runtime.actualMode, "st");

  const { summary } = await testSevenBoxStackAndRegistry(engine);
  testHeadlessCli(summary);
  await testGearboxAdapter(engine);
  testViewportRendererDisposal(engine);
  testViewportRendererSeams(engine);

  console.log("Phase 1 headless unit, parity, adapter & disposal tests PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
