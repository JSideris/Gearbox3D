import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BUILD_METADATA,
  REPRO_SCHEMA_VERSION,
  RewindRingBuffer,
  SCENARIO_REGISTRY,
  SCENARIO_SOURCES,
  ScenarioRunner,
  ViewportRenderer,
  createReproReport,
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
  getScenario,
  inspectBody,
  listScenarios,
  loadNodeEngine,
  parseReproReport,
  verifyReproduction,
} from "../../dist/site-node/headless.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const sandboxDir = path.join(repoRoot, ".decomposer", "sandbox", "phase3-tests");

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

function testCatalogue32Integrity() {
  const all = listScenarios();
  assert.ok(
    SCENARIO_REGISTRY.size >= 34,
    `Expected >= 34 registered scenarios, got ${SCENARIO_REGISTRY.size}`,
  );
  assert.equal(all.length, SCENARIO_REGISTRY.size);

  const requiredCategories = new Set([
    "intro",
    "collision",
    "contact",
    "energy",
    "machinery",
    "terrain",
    "buoyancy",
    "aerodynamics",
    "queries",
    "architecture",
    "stress",
  ]);
  const seenCategories = new Set();

  for (const sc of all) {
    seenCategories.add(sc.category);
    assert.ok(sc.sourceFiles.length >= 1, `${sc.id} missing sourceFiles`);
    const tsSources = sc.sourceFiles.filter((p) =>
      p.startsWith("site/src/scenarios/"),
    );
    assert.ok(tsSources.length >= 1, `${sc.id} missing site/src/scenarios/*.ts sourceFile`);
    for (const srcPath of tsSources) {
      const code = SCENARIO_SOURCES[srcPath];
      assert.ok(
        typeof code === "string" && code.length > 50,
        `${sc.id}: embedded SCENARIO_SOURCES missing for "${srcPath}"`,
      );
    }
    for (const link of sc.docLinks) {
      assert.ok(
        !link.href.startsWith("/"),
        `${sc.id}: forbidden root-relative docLink "${link.href}"`,
      );
    }
  }

  for (const cat of requiredCategories) {
    assert.ok(seenCategories.has(cat), `Category "${cat}" has zero scenarios`);
  }

  // Verify BUILD_METADATA hashes are populated
  assert.ok(BUILD_METADATA.packageVersion && BUILD_METADATA.packageVersion.length > 0);
  assert.match(BUILD_METADATA.wasmStSha256, /^[0-9a-f]{64}$/);
  assert.match(BUILD_METADATA.wasmMtSha256, /^[0-9a-f]{64}$/);
  assert.match(BUILD_METADATA.standaloneSha256, /^[0-9a-f]{64}$/);
}

function testSevenNativeBackedRegressionScenarios(engine) {
  const regressionIds = [
    "concave-corner-trap",
    "off-center-hull-normals",
    "rotated-fixture-inertia",
    "multi-turn-gears",
    "tilted-cylinder-submersion",
    "batch-spatial-queries",
    "swap-and-pop-identity",
  ];
  for (const id of regressionIds) {
    const sc = getScenario(id);
    assert.ok(sc, `Missing regression scenario "${id}"`);
    assert.ok(sc.relatedTests.length >= 1, `${id} must link related native/WASM tests`);
    assert.ok(
      typeof sc.failureSignature === "string" && sc.failureSignature.length > 20,
      `${id} must define a descriptive failureSignature`,
    );

    const runner = new ScenarioRunner(engine, sc, {
      presetId: sc.referencePresetId,
      enableDiagnostics: id === "concave-corner-trap" || id === "tilted-cylinder-submersion",
    });
    runner.init();
    const summary = runner.stepMany(runner.getConfig().targetSteps);
    runner.dispose();

    assert.equal(
      summary.allInvariantsPassed,
      true,
      `Regression scenario "${id}" failed: ${JSON.stringify(summary.failedInvariants)}`,
    );
  }
}

function testAnomalyMonitorsAndPauseOnFirstFailure(engine) {
  // 1. Velocity monitor + pauseOnFirstFailure stops immediately on controlled impulse failure
  {
    const sc = getScenario("seven-box-stack");
    const runner = new ScenarioRunner(engine, sc, {
      presetId: "reference",
      seed: 1,
      pauseOnFirstFailure: true,
      captureEvents: true,
      historyCapacity: 600,
    });
    runner.init();
    // Step 10 steps cleanly
    runner.stepMany(10);
    assert.equal(runner.getFirstFailure(), null);
    assert.equal(runner.isPausedOnFailure(), false);

    // Enqueue huge impulse on top box #16 to trigger monitor-velocity
    runner.enqueueAction({
      step: 10,
      type: "impulse",
      payload: { bodyId: 16, jx: 400, jy: 400, jz: 0 },
    });
    const summary = runner.stepMany(50);

    assert.equal(summary.allInvariantsPassed, false);
    assert.ok(summary.steps < 60, `Expected pause-on-first-failure before step 60, got ${summary.steps}`);
    assert.equal(runner.isPausedOnFailure(), true);

    const ff = runner.getFirstFailure();
    assert.ok(ff, "Expected FirstFailureRecord to be captured");
    assert.equal(ff.step, summary.steps);
    assert.ok(
      ff.failedChecks.some((c) => c.id === "monitor-velocity"),
      `Expected monitor-velocity failure, got ${JSON.stringify(ff.failedChecks)}`,
    );
    assert.ok(ff.affectedBodyIds.includes(16), `Expected affectedBodyIds to include 16, got ${JSON.stringify(ff.affectedBodyIds)}`);
    assert.ok(ff.precedingSamples.length > 0);
    runner.dispose();
  }

  // 2. Energy monitor catches KRB-off ablation in spinning-oblique-bounce
  {
    const sc = getScenario("spinning-oblique-bounce");
    const runner = new ScenarioRunner(engine, sc, {
      presetId: "krb-off",
      pauseOnFirstFailure: true,
    });
    runner.init();
    const summary = runner.stepMany(450);
    const ff = runner.getFirstFailure();
    runner.dispose();

    assert.equal(summary.allInvariantsPassed, false);
    assert.ok(ff !== null, "Expected KRB-off to trip energy monitor/invariant");
    assert.ok(
      ff.failedChecks.some((c) => c.id === "monitor-energy" || c.id === "krb-energy-conservation"),
      `Expected energy failure check, got ${JSON.stringify(ff.failedChecks)}`,
    );
  }

  // 3. Penetration monitor catches deep overlap when diagnostics are enabled
  {
    const sc = getScenario("seven-box-stack");
    const runner = new ScenarioRunner(engine, sc, {
      presetId: "reference",
      pauseOnFirstFailure: true,
      enableDiagnostics: true,
      monitorOverrides: {
        penetration: { enabled: true, maxDepthM: 1e-6 },
      },
    });
    runner.init();
    const summary = runner.stepMany(40);
    const ff = runner.getFirstFailure();
    runner.dispose();

    assert.equal(summary.allInvariantsPassed, false);
    assert.ok(ff && ff.failedChecks.some((c) => c.id === "monitor-penetration"));
  }

  // 4. Wake isolation monitor triggers if watched sleeper is woken
  {
    const sc = getScenario("disappearing-floor");
    const runner = new ScenarioRunner(engine, sc, {
      presetId: "reference",
      pauseOnFirstFailure: true,
      monitorOverrides: {
        wake: {
          enabled: true,
          watchedSleeperIds: [12],
          mustStayAsleepWindow: [120, 180],
        },
      },
    });
    runner.init();
    runner.stepMany(125);
    // Wake the isolated sleeper #12 intentionally
    runner.enqueueAction({
      step: 125,
      type: "wakeBody",
      payload: { bodyId: 12 },
    });
    const summary = runner.stepMany(10);
    const ff = runner.getFirstFailure();
    runner.dispose();

    assert.equal(summary.allInvariantsPassed, false);
    assert.ok(ff && ff.failedChecks.some((c) => c.id === "monitor-wake-isolation"));
  }
}

function testRewindRingBufferAndDeterministicReplay(engine) {
  // 1. Standalone ring-buffer capacity eviction check
  {
    const rb = new RewindRingBuffer(5);
    for (let s = 0; s < 10; s++) {
      rb.push({
        step: s,
        simTimeSec: s / 60,
        bodyIds: new Int32Array([1]),
        poses: new Float32Array([s, 0, 0, 0, 0, 0, 1]),
        sleepingFlags: new Uint8Array([0]),
        measurements: { x: s },
        invariants: [],
      });
    }
    assert.deepEqual(rb.getRange(), { minStep: 5, maxStep: 9, count: 5 });
    assert.equal(rb.getByStep(4), undefined);
    assert.equal(rb.getByStep(5)?.poses[0], 5);
    assert.equal(rb.getLatest()?.step, 9);
  }

  // 2. ScenarioRunner ring buffer + replayToStep bit-exact parity (including user actions & without duplicating scenario scheduled actions)
  {
    const sc = getScenario("disappearing-floor");
    const runner = new ScenarioRunner(engine, sc, {
      presetId: "reference",
      seed: 1,
      historyCapacity: 600,
    });
    runner.init();
    // Apply a user action at step 15
    runner.stepMany(15);
    runner.enqueueAction({
      step: 15,
      type: "impulse",
      payload: { bodyId: 11, jx: 0.2, jy: 0, jz: 0 },
    });
    runner.stepMany(150); // now at step 165 (past scenario-scheduled floor removal at step 120)

    const range = runner.getRewindRange();
    assert.equal(range.minStep, 0);
    assert.equal(range.maxStep, 165);
    assert.equal(range.count, 166);

    const frame130 = runner.getRewindFrame(130);
    assert.ok(frame130);
    assert.equal(frame130.step, 130);

    // Ensure getUserActions() only returns the user action, not scenario-scheduled floor removal
    const userActions = runner.getUserActions();
    assert.equal(userActions.length, 1);
    assert.equal(userActions[0].type, "impulse");

    // Deterministic replay to step 130
    const replayedSummary = runner.replayToStep(130);
    assert.equal(replayedSummary.steps, 130);
    assert.equal(runner.getStep(), 130);

    // Compare body poses at step 130 against captured RewindFrame 130 (bit-exact!)
    const liveBodies = new Map(runner.getBodyStates().map((b) => [b.id, b]));
    let maxDiff = 0;
    for (let i = 0; i < frame130.bodyIds.length; i++) {
      const id = frame130.bodyIds[i];
      const live = liveBodies.get(id);
      assert.ok(live, `Missing body #${id} after replayToStep(130)`);
      const p = i * 7;
      for (const [val, ref] of [
        [live.x, frame130.poses[p + 0]],
        [live.y, frame130.poses[p + 1]],
        [live.z, frame130.poses[p + 2]],
      ]) {
        maxDiff = Math.max(maxDiff, Math.abs(val - ref));
      }
    }
    assert.equal(maxDiff, 0, `Expected bit-exact replayToStep parity, got maxDiff=${maxDiff}`);
    runner.dispose();
  }
}

function testDiagnosticsParityAndOverlays(engine) {
  // 1. Zero-overhead default + bit-exact physics parity (diagnostics off vs on) on seven-box-stack (300 steps)
  {
    const sc = getScenario("seven-box-stack");
    const rOff = new ScenarioRunner(engine, sc, { presetId: "reference", seed: 1, enableDiagnostics: false });
    rOff.init();
    assert.equal(rOff.getDiagnosticsEnabled(), false);
    assert.equal(rOff.getDiagnosticsSnapshot(), null);
    rOff.stepMany(300);
    const statesOff = rOff.getBodyStates();
    const inspOff = rOff.inspectBody(10);
    assert.equal(inspOff.islandId, undefined, "Inspector must omit diagnostic fields when diagnostics are disabled");
    rOff.dispose();

    const rOn = new ScenarioRunner(engine, sc, { presetId: "reference", seed: 1, enableDiagnostics: true });
    rOn.init();
    assert.equal(rOn.getDiagnosticsEnabled(), true);
    rOn.stepMany(300);
    const statesOn = rOn.getBodyStates();
    const snapOn = rOn.getDiagnosticsSnapshot();
    const inspOn = rOn.inspectBody(10);
    rOn.dispose();

    assert.deepEqual(statesOn, statesOff, "Diagnostics ON must be bit-identical to Diagnostics OFF");
    assert.ok(snapOn !== null);
    assert.ok(snapOn.contacts.length > 0, "Expected live contacts on seven-box-stack");
    assert.ok(snapOn.islands.length >= 7, "Expected island diagnostic entries");
    assert.ok(snapOn.bvhNodes.length >= 7, "Expected BVH diagnostic nodes");
    assert.ok(snapOn.inertiaAxes.length >= 7, "Expected inertia axes for dynamic boxes");
    assert.ok(Array.isArray(inspOn.contactManifolds), "Inspector must populate contactManifolds when diagnostics enabled");
  }

  // 2. Fluid diagnostics on floating-hull & glider
  {
    const rHull = new ScenarioRunner(engine, getScenario("floating-hull"), {
      presetId: "reference",
      enableDiagnostics: true,
    });
    rHull.init();
    rHull.stepMany(10);
    const hullSnap = rHull.getDiagnosticsSnapshot();
    const hullInsp = rHull.inspectBody(13);
    rHull.dispose();
    assert.ok(hullSnap.buoyancy.length >= 1, "Expected buoyancy diagnostics on floating-hull");
    assert.ok(hullInsp.buoyancyForces && hullInsp.buoyancyForces.volume > 0);

    const rGlider = new ScenarioRunner(engine, getScenario("glider"), {
      presetId: "reference",
      enableDiagnostics: true,
    });
    rGlider.init();
    rGlider.stepMany(10);
    const gliderSnap = rGlider.getDiagnosticsSnapshot();
    const gliderInsp = rGlider.inspectBody(10);
    rGlider.dispose();
    assert.ok(gliderSnap.aerodynamics.length >= 2, "Expected wing aero diagnostics on glider");
    assert.ok(gliderInsp.aeroVectors && gliderInsp.aeroVectors.length >= 2);
  }

  // 3. ViewportRenderer diagnostic overlays, island tint toggle reset, rewind frame rendering & zero-leak dispose
  {
    const THREE = createMockThree();
    const viewport = new ViewportRenderer({
      THREE,
      mode: "interactive",
      enablePointerControls: false,
    });

    const runner = new ScenarioRunner(engine, getScenario("box-tower"), {
      presetId: "reference",
      enableDiagnostics: true,
      historyCapacity: 60,
    });
    runner.init();
    viewport.setScenario(runner);
    const batch = THREE.__created.instanced.at(-1);
    assert.ok(batch, "Expected instanced batch on box-tower");

    viewport.setOverlays({
      contacts: true,
      islands: true,
      bvhBounds: true,
      inertiaAxes: true,
      submergedVolumes: true,
      aerodynamics: true,
    });
    runner.stepMany(15);
    viewport.render(1.0);
    assert.equal(batch.instanceColor.needsUpdate, true);

    // Toggle islands off -> resets instanced colors to 0xffffff
    batch.instanceColor.needsUpdate = false;
    viewport.setOverlays({ islands: false });
    viewport.render(1.0);
    assert.equal(batch.instanceColor.needsUpdate, true);
    assert.ok(
      batch.colors.every((hex) => hex === 0xffffff),
      "Toggling islands off must reset all instanced colors to 0xffffff",
    );

    // Rewind frame rendering does not mutate live WASM step count
    const liveStep = runner.getStep();
    const rewindFrame = runner.getRewindFrame(5);
    assert.ok(rewindFrame);
    viewport.setRewindFrame(rewindFrame);
    viewport.render(1.0);
    assert.equal(runner.getStep(), liveStep, "Rendering rewind frame must not mutate WASM step");
    viewport.setRewindFrame(null);

    // Switch to floating-hull & glider with all 6 diagnostic overlays enabled
    for (const id of ["floating-hull", "glider"]) {
      const r2 = new ScenarioRunner(engine, getScenario(id), {
        presetId: "reference",
        enableDiagnostics: true,
      });
      r2.init();
      viewport.setScenario(r2);
      r2.stepMany(5);
      viewport.render(1.0);
      r2.dispose();
    }

    runner.dispose();
    viewport.dispose();
    assert.deepEqual(viewport.getTrackedResourceCounts(), {
      geometries: 0,
      materials: 0,
      textures: 0,
      listeners: 0,
      observers: 0,
    });
  }
}

function testReproExportImportAndCliExitCodes(engine, runtime) {
  mkdirSync(sandboxDir, { recursive: true });
  const actionsPath = path.join(sandboxDir, "fail-actions.json");
  const reproPath = path.join(sandboxDir, "exported-repro.json");
  const badRevPath = path.join(sandboxDir, "mismatched-repro.json");
  const nonReproPath = path.join(sandboxDir, "non-repro.json");
  const invalidSchemaPath = path.join(sandboxDir, "bad-schema.json");
  const unknownScenePath = path.join(sandboxDir, "unknown-scene.json");

  try {
    // Controlled failure action: large impulse on top box #16 at step 10 -> triggers monitor-velocity
    const actions = [
      {
        step: 10,
        type: "impulse",
        payload: { bodyId: 16, jx: 400, jy: 400, jz: 0 },
      },
    ];
    writeFileSync(actionsPath, JSON.stringify(actions, null, 2), "utf8");

    // 1. CLI --scenario with --actions, --pause-on-failure, --export-repro -> exit code 1 (failed invariant)
    const runFail = spawnSync(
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
        "60",
        "--actions",
        actionsPath,
        "--pause-on-failure",
        "--export-repro",
        reproPath,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runFail.status, 1, `Expected exit 1 on controlled failure, got ${runFail.status}: ${runFail.stderr}`);
    const runOut = JSON.parse(runFail.stdout);
    assert.equal(runOut.allInvariantsPassed, false);
    assert.ok(runOut.firstFailure && runOut.firstFailure.step < 60);

    // 2. CLI --repro <exported-repro.json> -> exit code 0, reproduced === true, maxMeasurementDiff === 0
    const runRepro = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/run-scenario.mjs"), "--repro", reproPath],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runRepro.status, 0, `Expected exit 0 on matching repro, got ${runRepro.status}: ${runRepro.stderr}`);
    const reproOut = JSON.parse(runRepro.stdout);
    assert.equal(reproOut.reproduced, true);
    assert.equal(reproOut.status, "reproduced-failure");
    assert.ok(reproOut.matchedFailedIds.includes("monitor-velocity"));
    assert.equal(reproOut.maxMeasurementDiff, 0);

    // 3. Compact URL token round-trip via API & CLI --repro-url
    const parsedFile = parseReproReport(
      JSON.parse(
        spawnSync(process.execPath, ["-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(reproPath)},"utf8"))`], {
          encoding: "utf8",
        }).stdout,
      ),
    );
    assert.equal(parsedFile.ok, true);
    const report = parsedFile.report;
    assert.equal(report.schemaVersion, REPRO_SCHEMA_VERSION);

    const encoded = encodeCompactReproUrlToken(report);
    assert.equal(encoded.tooLarge, false, `Expected compact URL token <= 1800 chars, got ${encoded.byteLength}`);
    const decoded = decodeCompactReproUrlToken(`?repro=${encoded.token}`);
    assert.equal(decoded.ok, true);

    const runUrlRepro = spawnSync(
      process.execPath,
      [
        path.join(repoRoot, "site/run-scenario.mjs"),
        "--repro-url",
        `https://example.invalid/Gearbox3D/examples/?repro=${encoded.token}`,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runUrlRepro.status, 0, `Expected exit 0 on --repro-url, got ${runUrlRepro.status}: ${runUrlRepro.stderr}`);
    const urlOut = JSON.parse(runUrlRepro.stdout);
    assert.equal(urlOut.reproduced, true);
    assert.equal(urlOut.status, "reproduced-failure");
    assert.equal(urlOut.maxMeasurementDiff, 0);

    // 4. Mismatched revision + build hash emits structured warnings while still replaying
    const mismatched = structuredClone(report);
    mismatched.scenario.revision = 999;
    mismatched.build.wasmStSha256 = "0".repeat(64);
    mismatched.runtime.actualMode = "mt";
    const verifyWarn = verifyReproduction(engine, mismatched, runtime);
    const warnCodes = new Set(verifyWarn.warnings.map((w) => w.code));
    assert.ok(warnCodes.has("incompatible-revision"), "Missing incompatible-revision warning");
    assert.ok(warnCodes.has("build-hash-mismatch"), "Missing build-hash-mismatch warning");
    assert.ok(warnCodes.has("runtime-mode-mismatch"), "Missing runtime-mode-mismatch warning");
    assert.equal(verifyWarn.reproduced, true);
    writeFileSync(badRevPath, JSON.stringify(mismatched), "utf8");

    // 5. Non-reproducing failure report -> CLI exits with code 1 and status === "failure-did-not-reproduce"
    const nonRepro = structuredClone(report);
    nonRepro.actions = []; // remove the failure-inducing impulse so the clean stack passes!
    writeFileSync(nonReproPath, JSON.stringify(nonRepro, null, 2), "utf8");
    const runNonRepro = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/run-scenario.mjs"), "--repro", nonReproPath],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runNonRepro.status, 1, `Expected exit 1 when failure does not reproduce, got ${runNonRepro.status}`);
    const nonReproOut = JSON.parse(runNonRepro.stdout);
    assert.equal(nonReproOut.reproduced, false);
    assert.equal(nonReproOut.status, "failure-did-not-reproduce");
    assert.ok(nonReproOut.unreproducedFailedIds.includes("monitor-velocity"));

    // 6. Invalid schema version & unknown scenario -> exit code 2
    writeFileSync(
      invalidSchemaPath,
      JSON.stringify({ ...report, schemaVersion: 99 }),
      "utf8",
    );
    const runBadSchema = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/run-scenario.mjs"), "--repro", invalidSchemaPath],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runBadSchema.status, 2, `Expected exit 2 for unsupported schemaVersion, got ${runBadSchema.status}`);

    writeFileSync(
      unknownScenePath,
      JSON.stringify({ ...report, scenario: { ...report.scenario, id: "no-such-scene" } }),
      "utf8",
    );
    const runUnknown = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/run-scenario.mjs"), "--repro", unknownScenePath],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runUnknown.status, 2, `Expected exit 2 for unknown scenario in repro, got ${runUnknown.status}`);

    // 7. In-process createReproReport + verifyReproduction check
    const runner = new ScenarioRunner(engine, getScenario("seven-box-stack"), {
      presetId: "reference",
      seed: 1,
      pauseOnFirstFailure: true,
    });
    runner.init();
    runner.stepMany(20);
    const passReport = createReproReport(runner, { runtime, selectedBodyId: 10 });
    runner.dispose();
    const passVerify = verifyReproduction(engine, passReport, runtime);
    assert.equal(passVerify.reproduced, true);
    assert.equal(passVerify.status, "reproduced-pass");
    assert.equal(passVerify.maxMeasurementDiff, 0);
  } finally {
    rmSync(sandboxDir, { recursive: true, force: true });
  }
}

async function main() {
  testCatalogue32Integrity();

  const { engine, runtime } = await loadNodeEngine({ mode: "st" });
  testSevenNativeBackedRegressionScenarios(engine);
  testAnomalyMonitorsAndPauseOnFirstFailure(engine);
  testRewindRingBufferAndDeterministicReplay(engine);
  testDiagnosticsParityAndOverlays(engine);
  testReproExportImportAndCliExitCodes(engine, runtime);

  console.log(
    "Phase 3 headless diagnostics, monitors, rewind, repro export/import, CLI & 32-scene catalogue tests PASSED!",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
