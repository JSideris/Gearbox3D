import { testEarthquakeTable } from "./earthquake-table.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

const headlessMod = await import(
  pathToFileURL(path.join(repoRoot, "dist/site-node/headless.mjs")).href
);
const studiesMod = await import(
  pathToFileURL(path.join(repoRoot, "dist/site-node/studies.mjs")).href
);

const {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  BENCHMARK_WORKLOADS,
  ENGINE_IDS,
  SCENARIO_REGISTRY,
  SCENARIO_SOURCES,
  ScenarioRunner,
  UnsupportedCapabilityError,
  disposeAllAdapters,
  loadAdapter,
  loadNodeEngine,
  runBenchmarkSuite,
} = headlessMod;

const {
  ACCURACY_STUDY_DEFINITIONS,
  ALL_BENCHMARK_WORKLOADS,
  ENGINE_EVALUATIONS,
  EXTENDED_BENCHMARK_WORKLOADS,
  SCALING_STUDY_DEFINITIONS,
  computeSustainableBudgets,
  runStudies,
  serializeStudyDatasetJson,
  studyDatasetToCsv,
} = studiesMod;

const sandboxDir = path.join(repoRoot, ".decomposer/sandbox");
fs.mkdirSync(sandboxDir, { recursive: true });

function testHeadlessExportParity74() {
  const keys = Object.keys(headlessMod).sort();
  assert.equal(
    keys.length,
    74,
    `dist/site-node/headless.mjs must preserve exact 74 named exports, got ${keys.length}`,
  );
  console.log("  [OK] dist/site-node/headless.mjs preserves exact 74 named exports");
}

function testDomAndThreeFreeModules() {
  const dirsToScan = [
    "site/src/studies",
    "site/src/scenarios/flagship",
    "site/src/scenarios/catalogue",
    "site/src/adapters/cannon",
    "site/src/benchmarks/workloads/extended",
  ];
  const explicitFiles = [
    "site/src/benchmarks/workloads/extended.ts",
    "site/src/adapters/cannon-adapter.ts",
    "site/src/adapters/engine-evaluations.ts",
  ];
  const files = [...explicitFiles];
  for (const relDir of dirsToScan) {
    const absDir = path.join(repoRoot, relDir);
    for (const name of fs.readdirSync(absDir)) {
      if (name.endsWith(".ts")) {
        files.push(`${relDir}/${name}`);
      }
    }
  }
  for (const rel of files) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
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
  console.log(`  [OK] ${files.length} simulation, study & adapter modules verified DOM/Three.js-free`);
}

async function test92ScenariosAndSixFlagships(engine) {
  assert.equal(
    SCENARIO_REGISTRY.size,
    92,
    `Expected exact 92 registered scenarios, got ${SCENARIO_REGISTRY.size}`,
  );

  const expectedMix = {
    intro: 5,
    collision: 10,
    contact: 9,
    energy: 8,
    machinery: 12,
    terrain: 7,
    buoyancy: 7,
    aerodynamics: 7,
    queries: 5,
    architecture: 7,
    stress: 9,
    flagship: 6,
  };
  const actualMix = {};
  for (const sc of SCENARIO_REGISTRY.values()) {
    actualMix[sc.category] = (actualMix[sc.category] || 0) + 1;
    assert.ok(sc.presets.length >= 1, `Scenario "${sc.id}" must have >= 1 preset`);
    const isPhase7Scenario = sc.sourceFiles.some(
      (f) => f.includes("-extra.ts") || f.includes("/flagship/"),
    );
    if (isPhase7Scenario) {
      assert.ok(
        sc.presets.length >= 2,
        `Phase 7 scenario "${sc.id}" must have >= 2 presets`,
      );
    }
    assert.ok(
      sc.sourceFiles.length >= 1,
      `Scenario "${sc.id}" must list sourceFiles`,
    );
    let hasEmbeddedScenarioSource = false;
    for (const sf of sc.sourceFiles) {
      if (sf.startsWith("site/src/scenarios/")) {
        assert.ok(
          sf in SCENARIO_SOURCES,
          `Scenario "${sc.id}" sourceFile "${sf}" missing from SCENARIO_SOURCES`,
        );
        hasEmbeddedScenarioSource = true;
      } else {
        assert.ok(
          fs.existsSync(path.join(repoRoot, sf)),
          `Scenario "${sc.id}" referenced file "${sf}" missing on disk`,
        );
      }
    }
    assert.ok(
      hasEmbeddedScenarioSource,
      `Scenario "${sc.id}" must include at least one embedded site/src/scenarios/*.ts file`,
    );
    for (const dl of sc.docLinks || []) {
      assert.equal(
        dl.href.startsWith("/"),
        false,
        `Scenario "${sc.id}" has root-relative docLink "${dl.href}"`,
      );
    }
  }
  assert.deepEqual(
    actualMix,
    expectedMix,
    `Category mix mismatch: ${JSON.stringify(actualMix)}`,
  );

  // Run all 92 reference presets headlessly in real ST WASM
  for (const sc of SCENARIO_REGISTRY.values()) {
    const runner = new ScenarioRunner(engine, sc, {
      presetId: sc.referencePresetId,
      seed: sc.defaultSeed,
    });
    runner.init();
    const cfg = runner.getConfig();
    const summary = runner.stepMany(cfg.targetSteps);
    runner.dispose();
    assert.equal(
      summary.allInvariantsPassed,
      true,
      `Reference preset failed for "${sc.id}": ${JSON.stringify(
        summary.failedInvariants,
      )}`,
    );
  }

  // Verify bit-exact determinism and all presets for all 6 flagships
  const flagshipIds = [
    "marble-machine",
    "cargo-harbour",
    "vehicle-suspension",
    "wind-tunnel",
    "tower-crane",
    "earthquake-table",
  ];
  for (const fid of flagshipIds) {
    const sc = SCENARIO_REGISTRY.get(fid);
    assert.ok(sc && sc.category === "flagship", `Missing flagship "${fid}"`);
    const r1 = new ScenarioRunner(engine, sc, { presetId: "reference", seed: 1 });
    r1.init();
    const s1 = r1.stepMany(r1.getConfig().targetSteps);
    r1.dispose();

    const r2 = new ScenarioRunner(engine, sc, { presetId: "reference", seed: 1 });
    r2.init();
    const s2 = r2.stepMany(r2.getConfig().targetSteps);
    r2.dispose();

    assert.deepEqual(
      s1.finalMeasurements,
      s2.finalMeasurements,
      `Flagship "${fid}" must be bit-exact deterministic`,
    );

    for (const preset of sc.presets) {
      if (preset.id === "reference") continue;
      const rp = new ScenarioRunner(engine, sc, { presetId: preset.id, seed: 1 });
      rp.init();
      const sp = rp.stepMany(rp.getConfig().targetSteps);
      rp.dispose();
      assert.equal(
        sp.allInvariantsPassed,
        true,
        `Flagship "${fid}" preset "${preset.id}" invariants failed`,
      );
    }
  }
  console.log("  [OK] Exact 92 scenarios (12-category mix), 92/92 reference passes & 6 deterministic flagships");
}

async function testCannonEsAndCandidateEvaluations() {
  assert.deepEqual([...ENGINE_IDS], ["gearbox3d", "rapier3d", "jolt", "cannon-es"]);
  assert.equal(ENGINE_EVALUATIONS.length, 4);
  const evalIds = ENGINE_EVALUATIONS.map((e) => e.id).sort();
  assert.deepEqual(evalIds, ["ammo-js", "cannon-es", "havok-wasm", "physx-wasm"]);
  const havokEval = ENGINE_EVALUATIONS.find((e) => e.id === "havok-wasm");
  assert.equal(havokEval.redistributionSafe, false);
  assert.equal(havokEval.decision, "evaluated-blocked-license");

  const adapter = await loadAdapter("cannon-es");
  const initRes = await adapter.init({ mode: "st" });
  assert.equal(initRes.actualMode, "st");
  assert.equal(adapter.version, "0.20.0");
  assert.equal(adapter.license, "MIT");
  assert.equal(adapter.capabilities.krb.status, "unsupported");
  assert.equal(adapter.capabilities["joints-slider"].status, "unsupported");
  assert.equal(adapter.capabilities["joints-gear"].status, "unsupported");
  assert.equal(adapter.capabilities.buoyancy.status, "unsupported");
  assert.equal(adapter.capabilities.aerodynamics.status, "unsupported");
  assert.equal(adapter.capabilities["batch-queries"].status, "unsupported");
  assert.equal(adapter.capabilities["rigid-body-3d"].status, "supported");
  assert.equal(adapter.capabilities["shape-heightfield"].status, "supported");
  assert.equal(Object.keys(adapter.capabilities).length, ALL_ENGINE_CAPABILITIES.length);
  assert.equal(
    ADAPTER_DESCRIPTORS["cannon-es"].licenseHref,
    "../cannon-es-LICENSE.txt",
  );

  // Strict UnsupportedCapabilityError checks
  assert.throws(
    () => adapter.createWorld({ hasKrb: true }),
    (err) => err instanceof UnsupportedCapabilityError && err.capability === "krb",
  );
  const w = adapter.createWorld({ dt: 1 / 60 });
  try {
    assert.throws(
      () => w.setWater({ surfaceY: 0 }),
      (err) => err instanceof UnsupportedCapabilityError && err.capability === "buoyancy",
    );
    assert.throws(
      () => w.setAir({ density: 1.225 }),
      (err) => err instanceof UnsupportedCapabilityError && err.capability === "aerodynamics",
    );
    assert.throws(
      () => w.queryRadiusBatch([{ x: 0, y: 0, z: 0, radius: 1 }]),
      (err) => err instanceof UnsupportedCapabilityError && err.capability === "batch-queries",
    );
    w.createBody({ id: 1, type: "fixed", shape: "box", position: [0, 0, 0], size: [1, 1, 1] });
    w.createBody({ id: 2, type: "dynamic", shape: "box", position: [0, 2, 0], size: [1, 1, 1], mass: 1 });
    assert.throws(
      () => w.createJoint({ type: "slider", bodyAId: 1, bodyBId: 2, axis: [1, 0, 0] }),
      (err) => err instanceof UnsupportedCapabilityError && err.capability === "joints-slider",
    );
    assert.throws(
      () => w.createJoint({ type: "gear", joint1Id: 1, joint2Id: 2 }),
      (err) => err instanceof UnsupportedCapabilityError && err.capability === "joints-gear",
    );
  } finally {
    w.destroy();
  }
  console.log("  [OK] CannonEsAdapter contract & 4-engine candidate evaluation matrix verified");
}

async function testExtendedBenchmarkWorkloads() {
  assert.equal(BENCHMARK_WORKLOADS.length, 12);
  assert.equal(EXTENDED_BENCHMARK_WORKLOADS.length, 12);
  assert.equal(ALL_BENCHMARK_WORKLOADS.length, 24);

  // Run all 12 extended workloads on Gearbox3D (all must pass)
  const gbReport = await runBenchmarkSuite({
    workloadIds: EXTENDED_BENCHMARK_WORKLOADS.map((w) => w.id),
    engines: ["gearbox3d"],
    profile: "matched-workload",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 2,
    steadyStepsOverride: 15,
  });
  assert.equal(gbReport.results.length, 12);
  for (const r of gbReport.results) {
    assert.equal(
      r.status,
      "passed",
      `Extended workload "${r.workloadId}" failed on gearbox3d: ${r.rankingExclusionReason}`,
    );
    assert.equal(r.rank, 1);
  }

  // Verify Gearbox-only & gear workloads cleanly mark unsupported engines with rank=null
  const capReport = await runBenchmarkSuite({
    workloadIds: [
      "gear-phase-coupling",
      "floating-equilibrium-buoyancy",
      "aero-drag-terminal-velocity",
    ],
    engines: ["gearbox3d", "rapier3d", "cannon-es"],
    profile: "matched-workload",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 2,
    steadyStepsOverride: 15,
  });
  for (const wid of [
    "gear-phase-coupling",
    "floating-equilibrium-buoyancy",
    "aero-drag-terminal-velocity",
  ]) {
    const gb = capReport.results.find(
      (r) => r.workloadId === wid && r.engineId === "gearbox3d",
    );
    const rp = capReport.results.find(
      (r) => r.workloadId === wid && r.engineId === "rapier3d",
    );
    const ce = capReport.results.find(
      (r) => r.workloadId === wid && r.engineId === "cannon-es",
    );
    assert.equal(gb.status, "passed");
    assert.equal(gb.rank, 1);
    assert.equal(rp.status, "unsupported");
    assert.equal(rp.rank, null);
    assert.equal(ce.status, "unsupported");
    assert.equal(ce.rank, null);
  }
  console.log("  [OK] 12 extended workloads (24 total) passing & capability-honest unsupported exclusion");
}

async function testBudgetMathAndStudiesEngine() {
  // Unit test computeSustainableBudgets([2, 4, 8])
  const syntheticPoints = [
    { bodyCount: 100, medianMs: 1.0, status: "passed" },
    { bodyCount: 300, medianMs: 3.0, status: "passed" },
    { bodyCount: 600, medianMs: 6.0, status: "passed" },
    // Failed point with artificially low ms must be ignored
    { bodyCount: 9999, medianMs: 0.5, status: "failed-tolerance" },
  ];
  const budgets = computeSustainableBudgets(syntheticPoints, [2, 4, 8]);
  assert.equal(budgets.length, 3);
  assert.equal(budgets[0].budgetMs, 2);
  assert.equal(budgets[0].status, "interpolated");
  assert.equal(budgets[0].sustainableBodies, 200);
  assert.equal(budgets[1].budgetMs, 4);
  assert.equal(budgets[1].status, "interpolated");
  assert.equal(budgets[1].sustainableBodies, 400);
  assert.equal(budgets[2].budgetMs, 8);
  assert.equal(budgets[2].status, "at-or-above-max-tested");
  assert.equal(budgets[2].sustainableBodies, 600);

  const slowBudgets = computeSustainableBudgets(
    [{ bodyCount: 50, medianMs: 5.0, status: "passed" }],
    [2],
  );
  assert.equal(slowBudgets[0].status, "below-min-tested");
  assert.equal(slowBudgets[0].sustainableBodies, 0);

  assert.equal(ACCURACY_STUDY_DEFINITIONS.length, 4);
  assert.equal(SCALING_STUDY_DEFINITIONS.length, 4);

  // Quick real-WASM study execution
  const quickDataset = await runStudies({
    studyIds: ["accuracy-heavy-stack", "scaling-free-fall", "krb-ablation"],
    engines: ["gearbox3d", "cannon-es"],
    trials: 1,
    seed: 1,
    quick: true,
  });
  assert.equal(quickDataset.schemaVersion, 1);
  assert.equal(quickDataset.kind, "gearbox3d-study-dataset");
  assert.equal(quickDataset.accuracyStudies.length, 1);
  assert.equal(quickDataset.scalingStudies.length, 1);
  assert.ok(quickDataset.krbStudy && quickDataset.krbStudy.sameBinaryVerified);

  const jsonStr = serializeStudyDatasetJson(quickDataset);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.schemaVersion, 1);

  const csvStr = studyDatasetToCsv(quickDataset);
  const csvLines = csvStr.trim().split("\n");
  assert.ok(csvLines.length > 5, "Expected CSV rows for studies");
  assert.ok(csvLines[0].includes("study_kind") && csvLines[0].includes("status"));
  console.log("  [OK] Budget math, quick real-WASM study runner & JSON/CSV export verified");
}

function testCliContracts() {
  // 1. site/run-studies.mjs CLI exit codes 0 & 2
  const listRes = spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/run-studies.mjs"), "--list"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(listRes.status, 0, `run-studies --list failed: ${listRes.stderr}`);
  const listJson = JSON.parse(listRes.stdout);
  assert.equal(listJson.engines.length, 4);
  assert.equal(listJson.studies.length, 10);
  assert.equal(listJson.studies.filter((s) => s.kind === "accuracy").length, 4);
  assert.equal(listJson.studies.filter((s) => s.kind === "scaling").length, 4);

  const outJson = path.join(sandboxDir, "phase7-cli-studies.json");
  const outCsv = path.join(sandboxDir, "phase7-cli-studies.csv");
  try {
    const runRes = spawnSync(
      process.execPath,
      [
        path.join(repoRoot, "site/run-studies.mjs"),
        "--study",
        "krb",
        "--engines",
        "gearbox3d",
        "--quick",
        "--out",
        outJson,
        "--csv",
        outCsv,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(runRes.status, 0, `run-studies quick failed: ${runRes.stderr}`);
    assert.ok(fs.existsSync(outJson));
    assert.ok(fs.existsSync(outCsv));
  } finally {
    fs.rmSync(outJson, { force: true });
    fs.rmSync(outCsv, { force: true });
  }

  const badStudiesRes = spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/run-studies.mjs"), "--unknown-flag"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(badStudiesRes.status, 2);

  // 2. site/scripts/check-claims.mjs CLI exit codes 0 & 2
  const claimsReport = path.join(sandboxDir, "phase7-claims-report.json");
  try {
    const okClaims = spawnSync(
      process.execPath,
      [path.join(repoRoot, "site/scripts/check-claims.mjs"), "--out", claimsReport],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(okClaims.status, 0, `check-claims failed: ${okClaims.stderr}`);
    const rep = JSON.parse(fs.readFileSync(claimsReport, "utf8"));
    assert.equal(rep.passed, true);
    assert.equal(rep.counts.researchArticles, 6);
    assert.ok(rep.counts.homeClaims >= 4);
    assert.ok(rep.counts.verifiedDownloads >= 5);
  } finally {
    fs.rmSync(claimsReport, { force: true });
  }

  const badClaims = spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/scripts/check-claims.mjs"), "--bogus"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(badClaims.status, 2);
  console.log("  [OK] run-studies.mjs & check-claims.mjs CLI exit codes (0 / 2) verified");
}

try {
  testHeadlessExportParity74();
  testDomAndThreeFreeModules();
  const { engine } = await loadNodeEngine({ mode: "st" });
  testEarthquakeTable(engine);
  await test92ScenariosAndSixFlagships(engine);
  await testCannonEsAndCandidateEvaluations();
  await testExtendedBenchmarkWorkloads();
  await testBudgetMathAndStudiesEngine();
  testCliContracts();
  console.log("Phase 7 headless 92-scene, Cannon-es, extended benchmark, studies & claims tests PASSED!");
} finally {
  disposeAllAdapters();
}
