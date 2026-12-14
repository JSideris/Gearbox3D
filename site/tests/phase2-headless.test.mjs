import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SCENARIO_REGISTRY,
  ScenarioRunner,
  ViewportRenderer,
  getScenario,
  inspectBody,
  listScenarios,
  loadNodeEngine,
  resolveBodyByStableId,
} from "../../dist/site-node/headless.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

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
  class Color {
    constructor(hex = 0xffffff) {
      this.hex = hex;
    }
    setHex(h) {
      this.hex = h;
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
        this.color = new Color(params.color ?? 0xffffff);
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
  const createdInstanced = [];
  const createdLines = [];
  class InstancedMesh extends Mesh {
    type = "InstancedMesh";
    instanceMatrix = { needsUpdate: false };
    instanceColor = { needsUpdate: false };
    matrices = [];
    colors = [];
    disposed = false;
    constructor(geometry, material, count) {
      super(geometry, material);
      this.count = count;
      createdInstanced.push(this);
    }
    setMatrixAt(index, mat) {
      this.matrices[index] = mat.last;
    }
    setColorAt(index, color) {
      this.colors[index] = color.hex;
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
      createdLines.push(this);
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
    Color,
    DoubleSide: 2,
    PCFSoftShadowMap: 2,
    __created: { instanced: createdInstanced, lines: createdLines },
  };
}

function testRegistryCompleteness() {
  const expectedIds = [
    "interactive-sandbox",
    "seven-box-stack",
    "spinning-oblique-bounce",
    "triangle-seam-traversal",
    "loaded-spring",
    "disappearing-floor",
    "floating-hull",
    "glider",
    "joints-showcase",
    "terrain-and-shapes",
    "zero-gravity",
    "box-tower",
    "sphere-drop",
  ];
  assert.equal(
    SCENARIO_REGISTRY.size,
    13,
    `Expected 13 registered scenarios, got ${SCENARIO_REGISTRY.size}`,
  );
  for (const id of expectedIds) {
    const sc = getScenario(id);
    assert.ok(sc, `Missing expected scenario "${id}"`);
    assert.ok(
      sc.presets.some((p) => p.id === sc.referencePresetId && p.isReference),
      `Scenario "${id}" must have a reference preset matching referencePresetId`,
    );
    assert.ok(Array.isArray(sc.parameters), `Scenario "${id}" missing parameters`);
    assert.ok(sc.camera && Array.isArray(sc.camera.position), `Scenario "${id}" missing camera`);
    assert.ok(sc.sourceFiles.length >= 1, `Scenario "${id}" missing sourceFiles`);
    for (const link of sc.docLinks) {
      assert.ok(
        !link.href.startsWith("/"),
        `Scenario "${id}" has forbidden root-relative docLink: ${link.href}`,
      );
    }
  }
}

function testAllReferencePresets(engine) {
  for (const scenario of listScenarios()) {
    const runner = new ScenarioRunner(engine, scenario, {
      presetId: scenario.referencePresetId,
    });
    runner.init();
    const cfg = runner.getConfig();
    const summary = runner.stepMany(cfg.targetSteps);
    runner.dispose();

    assert.equal(
      summary.referenceValid,
      true,
      `${scenario.id}: reference preset must remain referenceValid`,
    );
    assert.equal(
      summary.allInvariantsPassed,
      true,
      `${scenario.id}: reference invariants failed: ${JSON.stringify(summary.failedInvariants)} (finalMeasurements=${JSON.stringify(summary.finalMeasurements)})`,
    );
  }
}

function testSpecificPhysicsAssertions(engine) {
  // 1. spinning-oblique-bounce: KRB ON conserves energy, KRB OFF gains energy
  {
    const sc = getScenario("spinning-oblique-bounce");
    const rOn = new ScenarioRunner(engine, sc, { presetId: "reference" });
    rOn.init();
    const sOn = rOn.stepMany(450);
    rOn.dispose();
    assert.equal(sOn.allInvariantsPassed, true);
    assert.ok(sOn.finalMeasurements.peakEnergyRatio <= 1.03);
    assert.ok(sOn.finalMeasurements.minEnergyRatio > 0.65);

    const rOff = new ScenarioRunner(engine, sc, { presetId: "krb-off" });
    rOff.init();
    const sOff = rOff.stepMany(450);
    rOff.dispose();
    assert.ok(
      sOff.finalMeasurements.peakEnergyRatio > 1.03,
      `Expected KRB-off ablation peakEnergyRatio > 1.03, got ${sOff.finalMeasurements.peakEnergyRatio}`,
    );
  }

  // 2. triangle-seam-traversal: box and sphere traverse seams smoothly
  {
    const sc = getScenario("triangle-seam-traversal");
    for (const presetId of ["reference", "sphere-roll", "capsule-slide"]) {
      const r = new ScenarioRunner(engine, sc, { presetId });
      r.init();
      const s = r.stepMany(180);
      r.dispose();
      assert.equal(
        s.allInvariantsPassed,
        true,
        `triangle-seam-traversal (${presetId}) failed: ${JSON.stringify(s.failedInvariants)}`,
      );
      assert.ok(s.finalMeasurements.maxYDeviationM < 0.08);
      assert.ok(s.finalMeasurements.maxAbsZM < 0.05);
      assert.ok(s.finalMeasurements.sliderX > 3.0);
    }
  }

  // 3. loaded-spring: reference and heavy-load stay stable without tunneling
  {
    const sc = getScenario("loaded-spring");
    for (const presetId of ["reference", "heavy-load"]) {
      const r = new ScenarioRunner(engine, sc, { presetId });
      r.init();
      const s = r.stepMany(240);
      r.dispose();
      assert.equal(
        s.allInvariantsPassed,
        true,
        `loaded-spring (${presetId}) failed: ${JSON.stringify(s.failedInvariants)}`,
      );
      assert.ok(s.finalMeasurements.loadY > s.finalMeasurements.platformY + 0.55);
      assert.ok(s.finalMeasurements.estimatedPenetrationM < 0.08);
    }
  }

  // 4. disappearing-floor: supported sleeps -> wakes & falls, unrelated stays asleep
  {
    const sc = getScenario("disappearing-floor");
    const r = new ScenarioRunner(engine, sc, { presetId: "reference" });
    r.init();
    const s = r.stepMany(240);
    r.dispose();
    assert.equal(
      s.allInvariantsPassed,
      true,
      `disappearing-floor failed: ${JSON.stringify(s.failedInvariants)}`,
    );
    assert.equal(s.finalMeasurements.supportPresent, 0);
    assert.equal(s.finalMeasurements.unrelatedAsleep, 1);
    assert.ok(s.finalMeasurements.unrelatedDisplacementM < 0.01);
    assert.ok(s.finalMeasurements.supportedMinY < 1.5);
  }

  // 5. floating-hull: self-righting heel < 15 deg with positive displaced volume
  {
    const sc = getScenario("floating-hull");
    const r = new ScenarioRunner(engine, sc, { presetId: "reference" });
    r.init();
    const s = r.stepMany(300);
    r.dispose();
    assert.equal(s.allInvariantsPassed, true);
    assert.ok(Math.abs(s.finalMeasurements.heelAngleDeg) < 15);
    assert.ok(s.finalMeasurements.submergedVolumeM3 > 0.1);
    assert.ok(s.finalMeasurements.submergedFraction > 0.1);
  }

  // 6. glider: sustained trimmed glide
  {
    const sc = getScenario("glider");
    const r = new ScenarioRunner(engine, sc, { presetId: "reference" });
    r.init();
    const s = r.stepMany(240);
    r.dispose();
    assert.equal(s.allInvariantsPassed, true);
    assert.ok(s.finalMeasurements.rangeM > 15.0);
    assert.ok(s.finalMeasurements.altitudeM > 1.5);
  }
}

function testActionDispatcherAndSwapAndPopInspector(engine) {
  const sc = getScenario("interactive-sandbox");
  const runner = new ScenarioRunner(engine, sc, {
    presetId: "reference",
    captureEvents: true,
    telemetryConfig: { maxSamples: Infinity },
  });
  runner.init();
  assert.equal(runner.isReferenceValid(), true);

  const world = runner.getWorld();
  const rev0 = runner.getSceneRevision();

  // Record initial SoA slot of body #10 (first dynamic body) and last body (#22)
  const snap10Before = inspectBody(world, 10);
  const snap22Before = inspectBody(world, 22);
  assert.ok(snap10Before && snap22Before);
  assert.equal(snap10Before.stableId, 10);
  assert.equal(snap22Before.stableId, 22);

  // Pin metric for body #10 and body #22
  const pinKey10 = runner.pinBodyMetric(10, "y");
  const pinKey22 = runner.pinBodyMetric(22, "y");
  assert.equal(pinKey10, "body:10.y");
  assert.equal(runner.getPinnedMetrics().length, 2);

  // Remove body #10 -> triggers C++ swap-and-pop of last body (#22) into #10's slot
  runner.enqueueAction({ type: "removeBody", payload: { bodyId: 10 } });
  runner.stepOnce();

  assert.equal(runner.isReferenceValid(), false, "Mutating action must invalidate referenceValid");
  assert.ok(runner.getSceneRevision() > rev0, "removeBody must increment sceneRevision");
  assert.equal(inspectBody(world, 10), null, "Removed body #10 must return null");

  const snap22After = inspectBody(world, 22);
  assert.ok(snap22After, "Surviving body #22 must still resolve cleanly");
  assert.equal(snap22After.stableId, 22);
  assert.equal(
    snap22After.slotIndex,
    snap10Before.slotIndex,
    "Swap-and-pop should move last body #22 into removed body #10's SoA slot",
  );

  // Verify pinned metric for removed #10 records NaN cleanly in telemetry & blank in CSV
  const latestM = runner.getLatestMeasurements();
  assert.ok(Number.isNaN(latestM[pinKey10]));
  assert.ok(Number.isFinite(latestM[pinKey22]));
  const csv = runner.getTelemetry().toCsv();
  assert.ok(csv.includes("body:10.y"));
  assert.ok(csv.includes("body:22.y"));

  // Spawn & duplicate
  const countBeforeSpawn = world.getBodyCount();
  runner.enqueueAction({
    type: "spawnBody",
    payload: { id: 500, shape: "sphere", x: 1.5, y: 4.0, z: 0, radius: 0.4 },
  });
  runner.enqueueAction({
    type: "duplicateBody",
    payload: { sourceBodyId: 14, newBodyId: 501, offset: [1, 1, 0] },
  });
  runner.stepOnce();
  assert.equal(world.getBodyCount(), countBeforeSpawn + 2);
  const dupSnap = inspectBody(world, 501);
  assert.ok(dupSnap && dupSnap.fixtures.length === 2, "Duplicated compound L-shape must preserve both fixtures");

  // Off-center impulse induces nonzero angular velocity
  runner.enqueueAction({
    type: "impulse",
    payload: { bodyId: 11, jx: 5, jy: 0, jz: 0, px: 0, py: 0.4, pz: 0 },
  });
  runner.stepOnce();
  const impSnap = inspectBody(world, 11);
  assert.ok(impSnap && impSnap.angularSpeed > 0.1, "Off-center impulse must induce spin");

  // Torque
  runner.enqueueAction({
    type: "torque",
    payload: { bodyId: 500, iax: 0, iay: 4.0, iaz: 0 },
  });
  runner.stepOnce();
  const tqSnap = inspectBody(world, 500);
  assert.ok(tqSnap && Math.abs(tqSnap.angularVelocity[1]) > 0.1);

  // DragStart / DragMove / DragEnd lifecycle
  const countBeforeDrag = world.getBodyCount();
  const jointsBeforeDrag = Object.keys(world.jointsByInternalId).length;
  runner.enqueueAction({
    type: "dragStart",
    payload: { bodyId: 11, worldPoint: [-1.6, 1.0, 0.4] },
  });
  runner.stepOnce();
  assert.equal(world.getBodyCount(), countBeforeDrag + 1, "dragStart creates temp anchor");
  assert.equal(Object.keys(world.jointsByInternalId).length, jointsBeforeDrag + 1);
  assert.ok(runner.getActiveDragLine() !== null);

  runner.enqueueAction({
    type: "dragMove",
    payload: { worldPoint: [-1.6, 3.0, 0.4] },
  });
  runner.stepMany(5);
  assert.ok(runner.getActiveDragLine() !== null);

  runner.enqueueAction({ type: "dragEnd", payload: {} });
  runner.stepOnce();
  assert.equal(world.getBodyCount(), countBeforeDrag, "dragEnd removes temp anchor");
  assert.equal(Object.keys(world.jointsByInternalId).length, jointsBeforeDrag, "dragEnd removes drag spring");
  assert.equal(runner.getActiveDragLine(), null);

  // Material, filter, gravity, water, clearWater, air, krb, solver iterations, sleep/wake
  const massBeforeDens = inspectBody(world, 500).mass;
  runner.enqueueAction({
    type: "setMaterial",
    payload: { bodyId: 500, restitution: 0.9, sFriction: 0.2, kFriction: 0.1, density: 4.0 },
  });
  runner.stepOnce();
  const matSnap = inspectBody(world, 500);
  assert.ok(matSnap.mass > massBeforeDens * 3.5, "Density 4× must increase mass ~4×");
  assert.ok(Math.abs(matSnap.fixtures[0].restitution - 0.9) < 1e-4);

  runner.enqueueAction({
    type: "setFilter",
    payload: { bodyId: 500, categoryBits: 0x4, maskBits: 0x2, isSensor: true },
  });
  runner.enqueueAction({ type: "setGravity", payload: { x: 0, y: -4.0, z: 0 } });
  runner.enqueueAction({
    type: "setWater",
    payload: { surfaceY: 2.0, density: 1000, drag: true },
  });
  runner.enqueueAction({
    type: "setAir",
    payload: { density: 1.225, velocity: [2, 0, 0] },
  });
  runner.enqueueAction({ type: "setKrb", payload: { enabled: false } });
  runner.enqueueAction({
    type: "setSolverIterations",
    payload: { velocityIterations: 12, positionIterations: 6 },
  });
  runner.stepOnce();

  const modSnap = inspectBody(world, 500);
  assert.equal(modSnap.fixtures[0].categoryBits, 0x4);
  assert.equal(modSnap.fixtures[0].maskBits, 0x2);
  assert.equal(modSnap.fixtures[0].isSensor, true);
  assert.ok(world.waterPlane !== null && Math.abs(world.waterPlane.surfacePoint.y - 2.0) < 1e-5);
  assert.deepEqual(runner.getEnvironmentState().gravity, [0, -4.0, 0]);
  assert.equal(runner.getEnvironmentState().hasKrb, false);

  runner.enqueueAction({ type: "clearWater", payload: {} });
  runner.enqueueAction({ type: "sleepBody", payload: { bodyId: 500 } });
  runner.stepOnce();
  assert.equal(world.waterPlane, null);

  runner.enqueueAction({ type: "wakeBody", payload: { bodyId: 500 } });
  runner.stepOnce();
  assert.equal(inspectBody(world, 500).isSleeping, false);

  // Test updateJoint + removeJoint on loaded-spring
  const springRunner = new ScenarioRunner(engine, getScenario("loaded-spring"));
  springRunner.init();
  springRunner.enqueueAction({
    type: "updateJoint",
    payload: { jointId: 100, length: 2.0, frequencyHz: 5.0, dampingRatio: 0.8 },
  });
  springRunner.stepOnce();
  const spSnap = springRunner.inspectBody(10);
  assert.ok(Math.abs(spSnap.joints[0].length - 2.0) < 1e-4);
  assert.ok(Math.abs(spSnap.joints[0].frequencyHz - 5.0) < 1e-4);
  springRunner.enqueueAction({ type: "removeJoint", payload: { jointId: 100 } });
  springRunner.stepOnce();
  assert.equal(springRunner.inspectBody(10).joints.length, 0);
  springRunner.dispose();

  // Deterministic replayActions check
  const recordedActions = runner.getActions();
  const targetStep = runner.getStep();
  const replayA = new ScenarioRunner(engine, sc);
  replayA.replayActions(recordedActions, targetStep);
  const statesA = replayA.getBodyStates();
  replayA.dispose();

  const replayB = new ScenarioRunner(engine, sc);
  replayB.replayActions(recordedActions, targetStep);
  const statesB = replayB.getBodyStates();
  replayB.dispose();

  assert.deepEqual(statesA, statesB, "replayActions must produce bit-identical states");
  assert.ok(resolveBodyByStableId(world, 11) !== undefined);
  runner.dispose();
}

function testRendererPooledAndCompoundSeams(engine) {
  const THREE = createMockThree();
  const viewport = new ViewportRenderer({
    THREE,
    mode: "interactive",
    enablePointerControls: false,
  });

  // Test pooled shapes (heightfield, triangleMesh, convexHull) + compound bodies (floating-hull, glider, interactive-sandbox)
  for (const id of [
    "terrain-and-shapes",
    "floating-hull",
    "glider",
    "joints-showcase",
    "interactive-sandbox",
  ]) {
    const runner = new ScenarioRunner(engine, getScenario(id));
    runner.init();
    viewport.setScenario(runner);
    viewport.setOverlays({
      bodyAxes: true,
      showWater: true,
      showJoints: true,
      sleepingState: true,
      selectionHighlight: true,
    });
    viewport.setSelectedBody(id === "floating-hull" ? 13 : 10);
    viewport.setFollowBody(id === "floating-hull" ? 13 : 10);
    runner.stepMany(4);
    viewport.render(0.5);

    // Structural action -> automatic rebuildVisuals() during sync()
    runner.enqueueAction({
      type: "spawnBody",
      payload: { id: 888, shape: "box", x: 0, y: 5, z: 0 },
    });
    runner.stepOnce();
    viewport.render(1.0);

    runner.enqueueAction({ type: "removeBody", payload: { bodyId: 888 } });
    runner.stepOnce();
    viewport.render(1.0);

    runner.dispose();
  }

  viewport.dispose();
  assert.deepEqual(viewport.getTrackedResourceCounts(), {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });
}

function testRendererOverlayAndSleepTintSeams(engine) {
  const THREE = createMockThree();
  const viewport = new ViewportRenderer({
    THREE,
    mode: "interactive",
    enablePointerControls: false,
  });

  // 1. Query visuals (segments + points) + drag line lifecycle on interactive-sandbox
  {
    const runner = new ScenarioRunner(engine, getScenario("interactive-sandbox"));
    runner.init();
    viewport.setScenario(runner);
    viewport.setOverlays({ queryHits: true, bodyAxes: false });

    viewport.setQueryVisuals({
      segments: [[[0, 1, 0], [2, 3, 4]]],
      points: [[1, 2, 3]],
    });
    viewport.render(1.0);
    const queryLine = THREE.__created.lines.find(
      (l) => l.material?.params?.color === 0x06b6d4,
    );
    assert.ok(queryLine, "syncQueryVisuals must create cyan LineSegments");
    assert.equal(queryLine.visible, true);
    assert.equal(
      queryLine.geometry.attributes.position.array.length,
      6 + 18,
      "Expected 1 segment (6 floats) + 1 3-axis crosshair (18 floats)",
    );

    // Toggle queryHits off -> hides queryLines
    viewport.setOverlays({ queryHits: false });
    viewport.render(1.0);
    assert.equal(queryLine.visible, false);

    // Drag lifecycle: dragStart -> render -> dragMove -> render -> dragEnd -> render
    runner.enqueueAction({
      type: "dragStart",
      payload: { bodyId: 11, worldPoint: [-1.6, 1.0, 0.4] },
    });
    runner.stepOnce();
    viewport.render(1.0);
    const dragLine = THREE.__created.lines.find(
      (l) => l.material?.params?.color === 0x10b981,
    );
    assert.ok(dragLine, "syncDragLine must create emerald LineSegments");
    assert.equal(dragLine.visible, true);

    runner.enqueueAction({
      type: "dragMove",
      payload: { worldPoint: [-1.6, 3.5, 0.4] },
    });
    runner.stepOnce();
    viewport.render(1.0);
    assert.equal(dragLine.visible, true);
    assert.equal(dragLine.geometry.attributes.position.needsUpdate, true);
    assert.ok(
      Math.abs(dragLine.geometry.attributes.position.array[1] - 3.5) < 1e-4,
      "syncDragLine must update anchor Y in-place on dragMove",
    );

    runner.enqueueAction({ type: "dragEnd", payload: {} });
    runner.stepOnce();
    viewport.render(1.0);
    assert.equal(runner.getActiveDragLine(), null);
    assert.equal(
      dragLine.geometry.disposed,
      true,
      "dragEnd structural rebuild must dispose previous drag line geometry",
    );
    assert.equal(
      dragLine.material.disposed,
      true,
      "dragEnd structural rebuild must dispose previous drag line material",
    );

    runner.dispose();
  }

  // 2. Instanced sleepingState toggle true -> false on box-tower resets colors to 0xffffff
  {
    const runner = new ScenarioRunner(engine, getScenario("box-tower"));
    runner.init();
    viewport.setScenario(runner);
    const towerBatch = THREE.__created.instanced.at(-1);
    assert.ok(towerBatch, "box-tower must create an InstancedMesh batch");

    const countsBefore = viewport.getTrackedResourceCounts();
    viewport.setOverlays({ sleepingState: true });
    runner.stepMany(2);
    viewport.render(1.0);
    assert.equal(towerBatch.colors.length, towerBatch.count);
    assert.equal(towerBatch.instanceColor.needsUpdate, true);

    towerBatch.instanceColor.needsUpdate = false;
    viewport.setOverlays({ sleepingState: false });
    viewport.render(1.0);
    assert.equal(towerBatch.instanceColor.needsUpdate, true);
    assert.ok(
      towerBatch.colors.every((hex) => hex === 0xffffff),
      "Toggling sleepingState off must reset all instanced colors to 0xffffff",
    );
    assert.deepEqual(
      viewport.getTrackedResourceCounts(),
      countsBefore,
      "Toggling sleepingState must not leak tracked geometries or materials",
    );

    runner.dispose();
  }

  viewport.dispose();
  assert.deepEqual(viewport.getTrackedResourceCounts(), {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });
}

function testCliAcrossPhase2Scenarios() {
  for (const id of [
    "spinning-oblique-bounce",
    "triangle-seam-traversal",
    "loaded-spring",
    "disappearing-floor",
    "floating-hull",
    "glider",
    "joints-showcase",
    "terrain-and-shapes",
  ]) {
    const res = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/run-scenario.mjs"), "--scenario", id],
      { encoding: "utf8" },
    );
    assert.equal(
      res.status,
      0,
      `CLI failed for ${id} (exit ${res.status}): ${res.stderr}`,
    );
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.scenarioId, id);
    assert.equal(parsed.allInvariantsPassed, true);
  }
}

async function main() {
  testRegistryCompleteness();

  const { engine } = await loadNodeEngine({ mode: "st" });
  testAllReferencePresets(engine);
  testSpecificPhysicsAssertions(engine);
  testActionDispatcherAndSwapAndPopInspector(engine);
  testRendererPooledAndCompoundSeams(engine);
  testRendererOverlayAndSleepTintSeams(engine);
  testCliAcrossPhase2Scenarios();

  console.log(
    "Phase 2 headless scenario, action dispatcher, swap-and-pop inspector & renderer seam tests PASSED!",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
