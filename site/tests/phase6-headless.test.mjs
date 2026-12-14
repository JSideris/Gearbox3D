import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const headlessPath = path.resolve(repoRoot, "dist/site-node/headless.mjs");
const headlessMod = await import(pathToFileURL(headlessPath).href);
const {
  SCENARIO_REGISTRY,
  ScenarioRunner,
  ViewportRenderer,
  loadNodeEngine,
} = headlessMod;

function createMockThree() {
  class Vector3 {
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
    copy(v) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    }
    clone() {
      return new Vector3(this.x, this.y, this.z);
    }
    multiplyScalar(s) {
      this.x *= s;
      this.y *= s;
      this.z *= s;
      return this;
    }
    setScalar(s) {
      this.x = s;
      this.y = s;
      this.z = s;
      return this;
    }
  }
  class Quaternion {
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
    copy(q) {
      return this.set(q.x, q.y, q.z, q.w);
    }
    slerpQuaternions(a, b, t) {
      return this.set(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        a.z + (b.z - a.z) * t,
        a.w + (b.w - a.w) * t,
      );
    }
  }
  class Matrix4 {
    constructor() {
      this.elements = new Array(16).fill(0);
    }
    compose() {
      return this;
    }
  }
  class Color {
    constructor(c = 0) {
      this.hex = typeof c === "number" ? c : 0;
    }
    setHex(h) {
      this.hex = h;
      return this;
    }
    getHex() {
      return this.hex;
    }
  }
  class Object3D {
    constructor() {
      this.children = [];
      this.position = new Vector3();
      this.rotation = new Vector3();
      this.quaternion = new Quaternion();
      this.scale = new Vector3(1, 1, 1);
      this.visible = true;
      this.userData = {};
    }
    add(...objs) {
      this.children.push(...objs);
      return this;
    }
    remove(...objs) {
      this.children = this.children.filter((c) => !objs.includes(c));
      return this;
    }
    lookAt() {}
  }
  class Group extends Object3D {}
  class Scene extends Object3D {}
  class PerspectiveCamera extends Object3D {
    constructor(fov = 45, aspect = 1, near = 0.1, far = 1000) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
    }
    updateProjectionMatrix() {}
  }
  class OrthographicCamera extends Object3D {
    constructor(l = -5, r = 5, t = 5, b = -5, n = 0.1, f = 1000) {
      super();
      this.left = l;
      this.right = r;
      this.top = t;
      this.bottom = b;
      this.near = n;
      this.far = f;
    }
    updateProjectionMatrix() {}
  }
  class BufferAttribute {
    constructor(array, itemSize) {
      this.array = array instanceof Float32Array ? array : new Float32Array(array);
      this.itemSize = itemSize;
      this.needsUpdate = false;
    }
  }
  class BufferGeometry {
    constructor() {
      this.attributes = {};
      this.disposed = false;
    }
    setAttribute(name, attr) {
      this.attributes[name] = attr;
      return this;
    }
    setIndex() {
      return this;
    }
    computeVertexNormals() {}
    computeBoundingSphere() {}
    dispose() {
      this.disposed = true;
    }
  }
  class Material {
    constructor(params = {}) {
      this.color = new Color(params.color ?? 0xffffff);
      this.wireframe = Boolean(params.wireframe);
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }
  class Mesh extends Object3D {
    constructor(g, m) {
      super();
      this.geometry = g;
      this.material = m;
    }
  }
  class InstancedMesh extends Mesh {
    constructor(g, m, count) {
      super(g, m);
      this.count = count;
      this.instanceMatrix = { needsUpdate: false };
      this.instanceColor = { needsUpdate: false };
    }
    setMatrixAt() {}
    setColorAt() {}
    computeBoundingSphere() {}
    dispose() {}
  }
  class LineSegments extends Object3D {
    constructor(g, m) {
      super();
      this.geometry = g;
      this.material = m;
    }
  }
  class GridHelper extends LineSegments {
    constructor() {
      super(new BufferGeometry(), new Material());
    }
    dispose() {
      this.geometry.dispose();
      this.material.dispose();
    }
  }
  class DirectionalLight extends Object3D {
    constructor() {
      super();
      this.shadow = {
        camera: new OrthographicCamera(),
        mapSize: { set() {} },
        normalBias: 0,
      };
    }
  }
  class HemisphereLight extends Object3D {}
  class WebGLRenderer {
    constructor() {
      this.shadowMap = { enabled: false, type: 0 };
    }
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
  return {
    THREE: {
      Vector3,
      Quaternion,
      Matrix4,
      Color,
      Group,
      Scene,
      PerspectiveCamera,
      OrthographicCamera,
      BufferAttribute,
      Float32BufferAttribute: BufferAttribute,
      BufferGeometry,
      BoxGeometry: BufferGeometry,
      SphereGeometry: BufferGeometry,
      CylinderGeometry: BufferGeometry,
      CapsuleGeometry: BufferGeometry,
      PlaneGeometry: BufferGeometry,
      MeshStandardMaterial: Material,
      MeshBasicMaterial: Material,
      ShadowMaterial: Material,
      LineBasicMaterial: Material,
      Mesh,
      InstancedMesh,
      LineSegments,
      GridHelper,
      DirectionalLight,
      HemisphereLight,
      WebGLRenderer,
      Raycaster: class {
        constructor() {
          this.ray = { origin: new Vector3(), direction: new Vector3(0, 0, -1) };
        }
        setFromCamera() {}
        intersectObjects() {
          return [];
        }
      },
      DoubleSide: 2,
      PCFSoftShadowMap: 2,
    },
    renderer: new WebGLRenderer(),
  };
}

function testDomAndThreeFreeCoreModules() {
  const files = [
    "site/src/scenarios/flagship/marble-machine.ts",
    "site/src/scenarios/flagship/cargo-harbour.ts",
    "site/src/docs/types.ts",
    "site/src/docs/search.ts",
    "site/src/docs/playground-presets.ts",
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    // Strip string literals & comments so Standalone HTML code templates don't trigger false positives
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
    assert.equal(
      /\b(document|window|HTMLElement|HTMLCanvasElement)\b/.test(codeOnly),
      false,
      `${rel} must remain DOM-free`,
    );
    assert.equal(
      /from\s+["']three\b/.test(src),
      false,
      `${rel} must remain Three.js-free`,
    );
  }
}

function testHeadlessExportParity74() {
  const exportKeys = Object.keys(headlessMod).sort();
  assert.equal(
    exportKeys.length,
    74,
    `dist/site-node/headless.mjs must preserve exact 74 named exports, got ${exportKeys.length}`,
  );
  for (const required of [
    "SCENARIO_REGISTRY",
    "BENCHMARK_WORKLOADS",
    "runScenarioCli",
    "runBenchmarkCli",
    "runSweepCli",
  ]) {
    assert.ok(
      exportKeys.includes(required),
      `Expected ${required} in headless.mjs exports`,
    );
  }
}

async function testFlagshipScenarios(engine) {
  assert.equal(
    SCENARIO_REGISTRY.size,
    34,
    `Expected 34 registered scenarios (32 + 2 flagships), got ${SCENARIO_REGISTRY.size}`,
  );
  assert.ok(SCENARIO_REGISTRY.has("marble-machine"));
  assert.ok(SCENARIO_REGISTRY.has("cargo-harbour"));

  const runPreset = (scenario, presetId, seed = 1) => {
    const runner = new ScenarioRunner(engine, scenario, { presetId, seed });
    runner.init();
    const cfg = runner.getConfig();
    const summary = runner.stepMany(cfg.targetSteps);
    return { runner, summary };
  };

  // 1. Marble Machine: all presets pass + determinism + physical behavior
  const marble = SCENARIO_REGISTRY.get("marble-machine");
  assert.equal(marble.category, "flagship");
  const { runner: marbleRef1, summary: resM1 } = runPreset(marble, "reference", 1);
  assert.equal(resM1.allInvariantsPassed, true);
  assert.ok(
    resM1.finalMeasurements.recirculationTransitions >= 2,
    `Expected >= 2 recirculation transitions, got ${resM1.finalMeasurements.recirculationTransitions}`,
  );
  assert.ok(
    resM1.finalMeasurements.maxGearCouplingErrorRad < 0.2,
    `Expected tight gear coupling, got ${resM1.finalMeasurements.maxGearCouplingErrorRad}`,
  );

  // Determinism check
  const { runner: marbleRef2, summary: resM2 } = runPreset(marble, "reference", 1);
  assert.deepEqual(
    resM1.finalMeasurements,
    resM2.finalMeasurements,
    "marble-machine must be bit-exact deterministic across identical seeds",
  );
  marbleRef2.dispose();

  // Remaining marble presets
  for (const presetId of ["high-throughput", "stiff-gate"]) {
    const { runner, summary } = runPreset(marble, presetId, 1);
    assert.equal(
      summary.allInvariantsPassed,
      true,
      `marble-machine preset "${presetId}" invariants must pass`,
    );
    runner.dispose();
  }

  // Zero-leak ViewportRenderer disposal for marble-machine
  const mock1 = createMockThree();
  const vp1 = new ViewportRenderer({
    THREE: mock1.THREE,
    renderer: mock1.renderer,
    mode: "interactive",
    enablePointerControls: false,
  });
  vp1.setScenario(marbleRef1);
  vp1.render(1.0);
  vp1.dispose();
  assert.deepEqual(vp1.getTrackedResourceCounts(), {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });
  marbleRef1.dispose();

  // 2. Cargo Harbour: all 4 presets + physical heel/ballast/drop behavior + determinism
  const harbour = SCENARIO_REGISTRY.get("cargo-harbour");
  assert.equal(harbour.category, "flagship");
  const { runner: hRunner1, summary: hRef1 } = runPreset(harbour, "reference", 1);
  assert.equal(hRef1.allInvariantsPassed, true);
  assert.ok(Math.abs(hRef1.finalMeasurements.heelAngleDeg) < 2.0);

  const { runner: hRunner2, summary: hRef2 } = runPreset(harbour, "reference", 1);
  assert.deepEqual(
    hRef1.finalMeasurements,
    hRef2.finalMeasurements,
    "cargo-harbour must be bit-exact deterministic across identical seeds",
  );
  hRunner2.dispose();

  const { runner: hStarR, summary: hStarboard } = runPreset(
    harbour,
    "starboard-load",
    1,
  );
  assert.equal(hStarboard.allInvariantsPassed, true);
  assert.ok(
    hStarboard.finalMeasurements.heelAngleDeg > 3.0,
    `Expected measurable starboard heel (> 3 deg), got ${hStarboard.finalMeasurements.heelAngleDeg}`,
  );
  hStarR.dispose();

  const { runner: hCompR, summary: hComp } = runPreset(
    harbour,
    "ballast-compensated",
    1,
  );
  assert.equal(hComp.allInvariantsPassed, true);
  assert.ok(
    Math.abs(hComp.finalMeasurements.heelAngleDeg) <
      Math.abs(hStarboard.finalMeasurements.heelAngleDeg) * 0.4,
    "Expected port counter-ballast to substantially reduce starboard heel",
  );
  hCompR.dispose();

  const { runner: hDropR, summary: hDrop } = runPreset(
    harbour,
    "quay-cargo-drop",
    1,
  );
  assert.equal(hDrop.allInvariantsPassed, true);
  assert.ok(
    hDrop.finalMeasurements.cargoOnDeckCount >= 4,
    `Expected crane drop to land 4th crate on deck, got ${hDrop.finalMeasurements.cargoOnDeckCount}`,
  );
  hDropR.dispose();

  const mock2 = createMockThree();
  const vp2 = new ViewportRenderer({
    THREE: mock2.THREE,
    renderer: mock2.renderer,
    mode: "interactive",
    enablePointerControls: false,
  });
  vp2.setScenario(hRunner1);
  vp2.render(1.0);
  vp2.dispose();
  assert.deepEqual(vp2.getTrackedResourceCounts(), {
    geometries: 0,
    materials: 0,
    textures: 0,
    listeners: 0,
    observers: 0,
  });
  hRunner1.dispose();
}

async function testDocsSearchAndPlaygroundModules(engine) {
  const esbuild = require(require.resolve("esbuild", { paths: [repoRoot] }));
  const sandboxDir = path.join(repoRoot, ".decomposer/sandbox/phase6-unit");
  fs.rmSync(sandboxDir, { recursive: true, force: true });
  fs.mkdirSync(sandboxDir, { recursive: true });

  try {
    const searchOut = path.join(sandboxDir, "search.mjs");
    const pgOut = path.join(sandboxDir, "playground-presets.mjs");
    await esbuild.build({
      entryPoints: [path.join(repoRoot, "site/src/docs/search.ts")],
      outfile: searchOut,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      logLevel: "silent",
    });
    await esbuild.build({
      entryPoints: [path.join(repoRoot, "site/src/docs/playground-presets.ts")],
      outfile: pgOut,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      logLevel: "silent",
    });

    const { searchDocsIndex } = await import(pathToFileURL(searchOut).href);
    const { PLAYGROUND_PRESETS, resolvePlaygroundParams } = await import(
      pathToFileURL(pgOut).href
    );

    const searchIndex = JSON.parse(
      fs.readFileSync(
        path.join(repoRoot, "dist/site/docs/search-index.json"),
        "utf8",
      ),
    );

    for (const sym of ["createHingeJoint", "setBuoyancy", "queryRadiusBatch"]) {
      const hits = searchDocsIndex(searchIndex, sym, "api");
      assert.ok(hits.length > 0, `Expected API search hits for "${sym}"`);
      assert.ok(
        hits[0].title.includes(sym),
        `Expected top API search result for "${sym}" to match, got "${hits[0].title}"`,
      );
      assert.ok(
        hits[0].exampleHref && hits[0].exampleHref.includes("../examples/?scene="),
        `Expected working exampleHref on "${sym}" hit`,
      );
    }

    // Verify flagship scenarios are searchable
    for (const q of ["marble-machine", "cargo-harbour"]) {
      const hits = searchDocsIndex(searchIndex, q, "example");
      assert.ok(
        hits.some((h) => h.targetId === q),
        `Expected flagship "${q}" in docs search index`,
      );
    }

    // Verify all 4 playground presets simulate cleanly in real ST WASM and regenerate live code
    assert.equal(PLAYGROUND_PRESETS.length, 4);
    for (const preset of PLAYGROUND_PRESETS) {
      const defaults = resolvePlaygroundParams(preset);
      const codeNpm1 = preset.generateCode(defaults, "npm");
      const codeHtml = preset.generateCode(defaults, "standalone");
      assert.ok(codeNpm1.includes('from "gearbox3d"'));
      assert.ok(codeHtml.includes('<script src="gearbox3d.js"></script>'));

      const firstParam = preset.params[0];
      const mutatedVal =
        firstParam.type === "boolean"
          ? !defaults[firstParam.key]
          : Number(defaults[firstParam.key]) + (firstParam.step ?? 0.5);
      const mutated = resolvePlaygroundParams(preset, {
        ...defaults,
        [firstParam.key]: mutatedVal,
      });
      const codeNpm2 = preset.generateCode(mutated, "npm");
      assert.notEqual(
        codeNpm1,
        codeNpm2,
        `Expected generated code for ${preset.id} to update when ${firstParam.key} changes`,
      );

      const world = engine.createWorld();
      const meta = new Map();
      preset.setup(world, defaults, () => {}, meta);
      for (let s = 0; s < 30; s++) world.step();
      const m = preset.measure(world, defaults, 30, meta);
      for (const [k, v] of Object.entries(m.readouts)) {
        assert.ok(
          Number.isFinite(v),
          `Playground preset ${preset.id} readout ${k} must be finite`,
        );
      }
      world.destroy();
    }
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

function testCheckDocsCli() {
  const reportPath = path.join(
    repoRoot,
    ".decomposer/sandbox/phase6-docs-report.json",
  );
  fs.rmSync(reportPath, { force: true });

  const okRun = spawnSync(
    process.execPath,
    ["site/scripts/check-docs.mjs", "--out", reportPath],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(
    okRun.status,
    0,
    `check-docs.mjs must exit 0, got ${okRun.status}:\n${okRun.stderr}`,
  );
  assert.ok(fs.existsSync(reportPath), "Expected --out JSON report to be written");
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  assert.equal(report.passed, true);
  assert.equal(report.counts.guides, 25);
  assert.ok(report.counts.snippetsExecuted >= 20);

  const badRun = spawnSync(
    process.execPath,
    ["site/scripts/check-docs.mjs", "--unknown-flag"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(
    badRun.status,
    2,
    `check-docs.mjs must exit 2 on invalid CLI args, got ${badRun.status}`,
  );
  fs.rmSync(reportPath, { force: true });
}

async function main() {
  testDomAndThreeFreeCoreModules();
  testHeadlessExportParity74();

  const { engine } = await loadNodeEngine({ mode: "st" });
  await testFlagshipScenarios(engine);
  await testDocsSearchAndPlaygroundModules(engine);
  testCheckDocsCli();

  console.log(
    "Phase 6 headless flagship, docs search, playground preset, 74-export parity & check-docs CLI tests PASSED!",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
