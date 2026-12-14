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

const {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  BENCHMARK_CSV_HEADERS,
  BENCHMARK_WORKLOADS,
  BUILD_METADATA,
  ENGINE_IDS,
  UnsupportedCapabilityError,
  benchmarkReportToCsv,
  disposeAllAdapters,
  getBenchmarkWorkload,
  loadAdapter,
  probeTimerResolutionUs,
  runBenchmarkSuite,
  serializeBenchmarkReportJson,
} = headlessMod;

const sandboxDir = path.join(repoRoot, ".decomposer/sandbox");
fs.mkdirSync(sandboxDir, { recursive: true });

function runCli(args) {
  return spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/run-benchmark.mjs"), ...args],
    { cwd: repoRoot, encoding: "utf8" },
  );
}

try {
  // ==========================================================================
  // 1. Adapter Contract, Capability Matrix, Unsupported Errors & Teardown Safety
  // ==========================================================================
  assert.deepEqual([...ENGINE_IDS], ["gearbox3d", "rapier3d", "jolt", "cannon-es"]);
  assert.equal(ALL_ENGINE_CAPABILITIES.length, 15);

  for (const eid of ENGINE_IDS) {
    const desc = ADAPTER_DESCRIPTORS[eid];
    assert.ok(desc, `Missing ADAPTER_DESCRIPTORS[${eid}]`);
    const adapter = await loadAdapter(eid);
    const initRes = await adapter.init({ mode: "st" });
    assert.equal(initRes.actualMode, "st");
    assert.equal(typeof initRes.crossOriginIsolated, "boolean");
    assert.ok(typeof adapter.packageName === "string" && adapter.packageName.length > 0);
    assert.ok(typeof adapter.version === "string" && adapter.version.length > 0);

    // All 15 capability keys present and matching descriptor
    for (const cap of ALL_ENGINE_CAPABILITIES) {
      assert.ok(adapter.capabilities[cap], `${eid} missing capability ${cap}`);
      assert.equal(
        adapter.capabilities[cap].status,
        desc.capabilities[cap].status,
        `Capability mismatch between adapter and descriptor for ${eid}.${cap}`,
      );
    }

    // Complete 6-aspect translation spec
    for (const key of [
      "materialMixing",
      "massAndInertia",
      "sleeping",
      "joints",
      "queries",
      "determinism",
    ]) {
      assert.ok(
        typeof adapter.translation[key] === "string" &&
          adapter.translation[key].length > 10,
        `${eid} missing translation.${key}`,
      );
    }

    // Unsupported calls on Rapier, Jolt, and Cannon-es MUST throw UnsupportedCapabilityError
    if (eid === "rapier3d" || eid === "jolt" || eid === "cannon-es") {
      assert.throws(
        () => adapter.createWorld({ hasKrb: true }),
        (err) =>
          err instanceof UnsupportedCapabilityError &&
          err.adapterId === eid &&
          err.capability === "krb",
        `${eid} createWorld({ hasKrb: true }) must throw UnsupportedCapabilityError(krb)`,
      );

      const w = adapter.createWorld({ dt: 1 / 60 });
      try {
        assert.throws(
          () => w.setWater({ surfaceY: 0 }),
          (err) =>
            err instanceof UnsupportedCapabilityError &&
            err.adapterId === eid &&
            err.capability === "buoyancy",
        );
        assert.throws(
          () => w.setAir({ density: 1.225 }),
          (err) =>
            err instanceof UnsupportedCapabilityError &&
            err.adapterId === eid &&
            err.capability === "aerodynamics",
        );
        assert.throws(
          () => w.queryRadiusBatch([{ x: 0, y: 0, z: 0, radius: 1 }]),
          (err) =>
            err instanceof UnsupportedCapabilityError &&
            err.adapterId === eid &&
            err.capability === "batch-queries",
        );
        if (eid === "rapier3d") {
          w.createBody({ id: 1, type: "fixed", shape: "sphere", position: [0, 5, 0], radius: 0.2 });
          w.createBody({ id: 2, type: "dynamic", shape: "sphere", position: [0, 3, 0], radius: 0.2, mass: 1 });
          assert.throws(
            () => w.createJoint({ type: "gear", joint1Id: 1, joint2Id: 2 }),
            (err) =>
              err instanceof UnsupportedCapabilityError &&
              err.adapterId === "rapier3d" &&
              err.capability === "joints-gear",
          );
          assert.throws(
            () => w.createJoint({ type: "distance", bodyAId: 1, bodyBId: 2, length: 2 }),
            (err) =>
              err instanceof UnsupportedCapabilityError &&
              err.adapterId === "rapier3d" &&
              err.capability === "joints-distance",
          );
        }
        if (eid === "cannon-es") {
          w.createBody({ id: 1, type: "fixed", shape: "sphere", position: [0, 5, 0], radius: 0.2 });
          w.createBody({ id: 2, type: "dynamic", shape: "sphere", position: [0, 3, 0], radius: 0.2, mass: 1 });
          assert.throws(
            () => w.createJoint({ type: "gear", joint1Id: 1, joint2Id: 2 }),
            (err) =>
              err instanceof UnsupportedCapabilityError &&
              err.adapterId === "cannon-es" &&
              err.capability === "joints-gear",
          );
          assert.throws(
            () => w.createJoint({ type: "slider", bodyAId: 1, bodyBId: 2, axis: [1, 0, 0] }),
            (err) =>
              err instanceof UnsupportedCapabilityError &&
              err.adapterId === "cannon-es" &&
              err.capability === "joints-slider",
          );
        }
      } finally {
        w.destroy();
      }
    }

    // Repeated createWorld() + step() + destroy() cycles (leak/double-destroy safety)
    for (let cycle = 0; cycle < 8; cycle++) {
      const w = adapter.createWorld({ gravity: [0, -9.81, 0], dt: 1 / 60 });
      w.createBody({
        id: 1,
        type: "fixed",
        shape: "plane",
        position: [0, 0, 0],
        normal: [0, 1, 0],
      });
      w.createBody({
        id: 2,
        type: "dynamic",
        shape: "box",
        position: [0, 2, 0],
        size: [1, 1, 1],
        mass: 1,
      });
      for (let s = 0; s < 5; s++) w.step();
      const pose = w.getBodyPose(2);
      assert.ok(pose && Number.isFinite(pose.y) && pose.y < 2.0);
      const mp = w.getBodyMassProperties(2);
      assert.ok(mp && Math.abs(mp.mass - 1.0) < 1e-3);
      assert.ok(w.getActiveBodyCount() >= 0);
      assert.ok(w.getSleepingBodyCount() >= 0);
      const eff = w.getEffectiveSettings();
      assert.equal(eff.engineId, eid);
      w.destroy();
      w.destroy(); // idempotent double-destroy must not crash
      assert.throws(() => w.step(), /destroyed/i);
    }
  }
  console.log("  [OK] Adapter contracts, 15 capabilities, unsupported throws & destroy cycles");

  // ==========================================================================
  // 2. 12-Workload Catalogue Integrity
  // ==========================================================================
  assert.equal(BENCHMARK_WORKLOADS.length, 12);
  const perfWorkloads = BENCHMARK_WORKLOADS.filter((w) => w.category === "performance");
  const fidWorkloads = BENCHMARK_WORKLOADS.filter((w) => w.category === "fidelity");
  assert.equal(perfWorkloads.length, 6);
  assert.equal(fidWorkloads.length, 6);

  for (const w of BENCHMARK_WORKLOADS) {
    assert.ok(w.revision >= 1, `${w.id} revision must be >= 1`);
    assert.ok(w.camera && w.camera.position.length === 3, `${w.id} missing camera preset`);
    assert.ok(w.tolerances.length >= 2, `${w.id} missing tolerances`);
    for (const eid of ENGINE_IDS) {
      assert.ok(
        (w.accuracyLadder[eid]?.length ?? 0) >= 4,
        `${w.id} must define >= 4 accuracy ladder rungs for ${eid}`,
      );
    }
  }
  console.log("  [OK] All 12 benchmark workloads registered with tolerances & 4-rung ladders");

  // ==========================================================================
  // 3. Rotated Engine Order, Warm-up Reset, Timer Batching & Profiles
  // ==========================================================================
  assert.ok(probeTimerResolutionUs() > 0);

  // 3a. Rotated engine order (trials = 3) + forced batched granularity via coarse timer override
  const rotatedReport = await runBenchmarkSuite({
    workloadIds: ["elastic-sphere-bounce"],
    engines: ["gearbox3d", "rapier3d", "jolt"],
    profile: "matched-workload",
    requestedMode: "st",
    trials: 3,
    seed: 1,
    timerResolutionOverrideUs: 500, // minBracketMs = 5 ms -> triggers batching on 2-body sphere bounce
  });

  assert.equal(rotatedReport.schemaVersion, 1);
  assert.equal(rotatedReport.kind, "gearbox3d-benchmark-report");
  assert.deepEqual(rotatedReport.runOrder, [
    ["gearbox3d", "rapier3d", "jolt"],
    ["rapier3d", "jolt", "gearbox3d"],
    ["jolt", "gearbox3d", "rapier3d"],
  ]);
  assert.equal(rotatedReport.results.length, 3);
  for (const res of rotatedReport.results) {
    assert.equal(res.status, "passed", `Expected elastic-sphere-bounce pass on ${res.engineId}`);
    assert.ok(res.rank !== null && res.rank >= 1 && res.rank <= 3);
    assert.equal(res.trials.length, 3);
    assert.equal(res.aggregate.timingGranularity, "batched");
    assert.ok(res.aggregate.batchSize > 1);
    assert.equal(typeof res.trials[0].batchAvgStepMs, "number");
    assert.equal(typeof res.trials[0].batchCount, "number");
    assert.ok(res.disclosedSettings && res.disclosedSettings.linearDamping === 0);
    // Verify trial runOrderPositions reflect cyclic rotation
    const expectedPos = rotatedReport.runOrder.map((ord) => ord.indexOf(res.engineId));
    assert.deepEqual(
      res.trials.map((t) => t.runOrderPosition),
      expectedPos,
    );
  }

  // 3b. Per-engine query boundary disclosure & accuracy on batched-spatial-queries,
  //     plus per-step granularity verification with fine timer resolution
  const spatialReport = await runBenchmarkSuite({
    workloadIds: ["batched-spatial-queries"],
    engines: ["gearbox3d", "rapier3d", "jolt"],
    profile: "matched-workload",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 2,
    steadyStepsOverride: 5,
    timerResolutionOverrideUs: 1,
  });
  for (const res of spatialReport.results) {
    assert.equal(res.status, "passed", `Expected batched-spatial-queries pass on ${res.engineId}`);
    assert.equal(res.aggregate.measurements.groundTruthAccuracyPct, 100);
    assert.ok(res.disclosedSettings && typeof res.disclosedSettings.timingBoundary === "string");
    if (res.engineId === "gearbox3d") {
      assert.match(res.disclosedSettings.timingBoundary, /queryRadiusBatch/);
    } else {
      assert.match(res.disclosedSettings.timingBoundary, /per-query JS loop/i);
    }
    if (res.aggregate.timingGranularity === "per-step") {
      assert.equal(res.aggregate.batchSize, 1);
      assert.equal(typeof res.trials[0].stepMedianMs, "number");
    } else {
      assert.ok(res.aggregate.batchSize > 1);
      assert.equal(typeof res.trials[0].batchAvgStepMs, "number");
    }
  }
  assert.ok(
    spatialReport.results.some((r) => r.aggregate.timingGranularity === "per-step"),
    "Expected at least one engine on batched-spatial-queries to record per-step timing granularity",
  );

  // 3c. Defaults profile preserves engine-native Jolt damping (0.05) & restitution threshold (1.0)
  const defaultsReport = await runBenchmarkSuite({
    workloadIds: ["separated-free-fall"],
    engines: ["gearbox3d", "jolt"],
    profile: "defaults",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 5,
    steadyStepsOverride: 40,
  });
  const joltDef = defaultsReport.results.find((r) => r.engineId === "jolt");
  assert.ok(joltDef && joltDef.disclosedSettings);
  assert.equal(joltDef.disclosedSettings.linearDamping, 0.05);
  assert.equal(joltDef.disclosedSettings.restitutionVelocityThreshold, 1);
  assert.equal(joltDef.status, "passed");

  // 3d. Matched-accuracy ladder profile populates ladderAttempts (>= 4 rungs)
  const ladderReport = await runBenchmarkSuite({
    workloadIds: ["heavy-on-light-stack"],
    engines: ["gearbox3d", "rapier3d", "jolt"],
    profile: "matched-accuracy",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 5,
  });
  for (const res of ladderReport.results) {
    assert.ok(Array.isArray(res.ladderAttempts) && res.ladderAttempts.length === 4);
    assert.equal(res.status, "passed", `Expected matched-accuracy pass on ${res.engineId}`);
    assert.ok(res.selectedCandidateId);
  }
  console.log("  [OK] Rotated order, timer batching, per-step timing, defaults & matched-accuracy ladder");

  // ==========================================================================
  // 4. ST/MT Enforcement, Controlled Failures, Unsupported Exclusion & JSON/CSV Schema
  // ==========================================================================
  // 4a. MT mode marks ST-only engines unsupported and excludes from MT rankings
  const mtReport = await runBenchmarkSuite({
    workloadIds: ["elastic-sphere-bounce"],
    engines: ["gearbox3d", "rapier3d", "jolt"],
    profile: "matched-workload",
    requestedMode: "mt",
    trials: 1,
    seed: 1,
  });
  for (const res of mtReport.results) {
    assert.equal(res.status, "unsupported");
    assert.equal(res.rank, null);
    assert.ok(res.rankingExclusionReason && res.rankingExclusionReason.length > 0);
  }

  // 4b. Controlled custom workloads: unsupported capability + failed-validation + failed-tolerance
  const baseBounce = getBenchmarkWorkload("elastic-sphere-bounce");
  const unsupportedWl = {
    ...baseBounce,
    id: "test-buoyancy-only",
    requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  };
  const failedValWl = {
    ...baseBounce,
    id: "test-failed-validation",
    validateInitialState() {
      return [
        {
          id: "forced-bad-init",
          label: "Forced bad initial state",
          passed: false,
          step: 0,
          observed: 999,
          expected: "0",
        },
      ];
    },
  };
  const failedTolWl = {
    ...baseBounce,
    id: "test-failed-tolerance",
    evaluateFidelity() {
      return [
        {
          id: "forced-tol-fail",
          label: "Forced tolerance failure",
          passed: false,
          step: 10,
          observed: 42,
          expected: "< 1",
        },
      ];
    },
  };

  const controlReport = await runBenchmarkSuite({
    workloadIds: [
      "test-buoyancy-only",
      "test-failed-validation",
      "test-failed-tolerance",
    ],
    engines: ["gearbox3d", "rapier3d", "jolt", "cannon-es"],
    profile: "matched-workload",
    requestedMode: "st",
    trials: 1,
    seed: 1,
    warmupStepsOverride: 2,
    steadyStepsOverride: 10,
    customWorkloads: [unsupportedWl, failedValWl, failedTolWl],
  });

  const buoyGb = controlReport.results.find(
    (r) => r.workloadId === "test-buoyancy-only" && r.engineId === "gearbox3d",
  );
  const buoyRp = controlReport.results.find(
    (r) => r.workloadId === "test-buoyancy-only" && r.engineId === "rapier3d",
  );
  const buoyJl = controlReport.results.find(
    (r) => r.workloadId === "test-buoyancy-only" && r.engineId === "jolt",
  );
  const buoyCe = controlReport.results.find(
    (r) => r.workloadId === "test-buoyancy-only" && r.engineId === "cannon-es",
  );
  assert.equal(buoyGb.status, "passed");
  assert.equal(buoyGb.rank, 1);
  assert.equal(buoyRp.status, "unsupported");
  assert.equal(buoyRp.rank, null);
  assert.equal(buoyJl.status, "unsupported");
  assert.equal(buoyJl.rank, null);
  assert.equal(buoyCe.status, "unsupported");
  assert.equal(buoyCe.rank, null);

  for (const eid of ENGINE_IDS) {
    const fv = controlReport.results.find(
      (r) => r.workloadId === "test-failed-validation" && r.engineId === eid,
    );
    assert.equal(fv.status, "failed-validation");
    assert.equal(fv.rank, null);
    assert.equal(fv.trials.length, 0);

    const ft = controlReport.results.find(
      (r) => r.workloadId === "test-failed-tolerance" && r.engineId === eid,
    );
    assert.equal(ft.status, "failed-tolerance");
    assert.equal(ft.rank, null);
    assert.equal(ft.trials.length, 1);
  }

  // Validate JSON & CSV export completeness (including trial_index = -1 rows for failed/unsupported cells)
  const jsonText = serializeBenchmarkReportJson(controlReport);
  const parsedJson = JSON.parse(jsonText);
  assert.equal(parsedJson.schemaVersion, 1);
  assert.equal(parsedJson.build.gitCommit, BUILD_METADATA.gitCommit);
  assert.ok(parsedJson.build.wasmStSha256.length === 64);
  assert.ok(parsedJson.build.engines.rapier3d.bundleSha256.length === 64);
  assert.ok(parsedJson.build.engines.jolt.bundleSha256.length === 64);
  assert.ok(parsedJson.build.engines["cannon-es"].bundleSha256.length === 64);

  const csvText = benchmarkReportToCsv(controlReport);
  const csvLines = csvText.trim().split("\n");
  assert.equal(csvLines[0], BENCHMARK_CSV_HEADERS.join(","));
  // 12 results total (3 workloads x 4 engines, each has either 1 trial row or 1 trial_index=-1 row) + 1 header = 13 lines
  assert.equal(csvLines.length, 13);
  assert.ok(csvText.includes(",-1,-1,unsupported,"));
  assert.ok(csvText.includes(",-1,-1,failed-validation,"));
  assert.ok(csvText.includes(",failed-tolerance,"));
  console.log("  [OK] ST/MT separation, controlled failures, unsupported exclusion & JSON/CSV export");

  // ==========================================================================
  // 5. CLI Runner (site/run-benchmark.mjs) Exit Codes 0 / 1 / 2
  // ==========================================================================
  const listRes = runCli(["--list"]);
  assert.equal(listRes.status, 0, `Expected --list exit 0, stderr=${listRes.stderr}`);
  const listJson = JSON.parse(listRes.stdout);
  assert.equal(listJson.workloads.length, 12);
  assert.equal(listJson.engines.length, 4);

  const helpRes = runCli(["--help"]);
  assert.equal(helpRes.status, 0);

  const outJsonPath = path.join(sandboxDir, "phase4-cli-ok.json");
  const outCsvPath = path.join(sandboxDir, "phase4-cli-ok.csv");
  try {
    const okRes = runCli([
      "--workload",
      "elastic-sphere-bounce",
      "--engines",
      "gearbox3d,rapier3d,jolt",
      "--profile",
      "matched-workload",
      "--mode",
      "st",
      "--trials",
      "1",
      "--seed",
      "1",
      "--out",
      outJsonPath,
      "--csv",
      outCsvPath,
    ]);
    assert.equal(okRes.status, 0, `Expected CLI pass exit 0, stderr=${okRes.stderr}`);
    const writtenJson = JSON.parse(fs.readFileSync(outJsonPath, "utf8"));
    assert.equal(writtenJson.schemaVersion, 1);
    assert.equal(writtenJson.results.length, 3);
    assert.ok(fs.readFileSync(outCsvPath, "utf8").startsWith("schema_version,"));
  } finally {
    fs.rmSync(outJsonPath, { force: true });
    fs.rmSync(outCsvPath, { force: true });
  }

  // Exit 1 when a fidelity workload legitimately fails tolerance (still writes outputs)
  const failJsonPath = path.join(sandboxDir, "phase4-cli-fail.json");
  const failCsvPath = path.join(sandboxDir, "phase4-cli-fail.csv");
  try {
    const failRes = runCli([
      "--workload",
      "damped-oscillator",
      "--engines",
      "gearbox3d",
      "--profile",
      "matched-workload",
      "--mode",
      "st",
      "--trials",
      "1",
      "--out",
      failJsonPath,
      "--csv",
      failCsvPath,
    ]);
    assert.equal(failRes.status, 1, `Expected CLI exit 1 on tolerance failure, got ${failRes.status}`);
    assert.ok(fs.existsSync(failJsonPath), "Expected --out JSON written even on exit 1");
    assert.ok(fs.existsSync(failCsvPath), "Expected --csv written even on exit 1");
  } finally {
    fs.rmSync(failJsonPath, { force: true });
    fs.rmSync(failCsvPath, { force: true });
  }

  // Exit 2 on invalid arguments
  assert.equal(runCli(["--workload", "no-such-workload"]).status, 2);
  assert.equal(runCli(["--engines", "no-such-engine"]).status, 2);
  assert.equal(runCli(["--bogus-flag"]).status, 2);
  console.log("  [OK] Headless benchmark CLI (--list, --help, exit 0/1/2, --out, --csv)");

  console.log("Phase 4 headless cross-engine benchmark tests PASSED!");
} finally {
  disposeAllAdapters();
}
