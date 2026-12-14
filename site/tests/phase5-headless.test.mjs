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
  BUILD_METADATA,
  DualBuildOrchestrator,
  NodeIsolatedRuntimeClient,
  SWEEP_CSV_HEADERS,
  classifyDivergence,
  computeStepDiff,
  decodeCompactReproUrlToken,
  listAllScenarioTags,
  loadIsolatedNodeEngine,
  loadNodeEngine,
  parseSweepReport,
  runHeadlessDualComparison,
  runIterationSweepMatrix,
  verifyReproduction,
} = headlessMod;

const sandboxDir = path.join(repoRoot, ".decomposer/sandbox/phase5-tests");
fs.mkdirSync(sandboxDir, { recursive: true });

function runSweepCliSubprocess(args) {
  return spawnSync(
    process.execPath,
    [path.join(repoRoot, "site/run-sweep.mjs"), ...args],
    { cwd: repoRoot, encoding: "utf8" },
  );
}

// ============================================================================
// 1. DOM-free & Three.js-free core module check
// ============================================================================
for (const relFile of [
  "site/src/compare/types.ts",
  "site/src/compare/diff-analyzer.ts",
  "site/src/compare/dual-runner.ts",
  "site/src/compare/sweep-runner.ts",
]) {
  const src = fs.readFileSync(path.join(repoRoot, relFile), "utf8");
  assert.equal(
    /\bfrom\s+["']three["']/.test(src),
    false,
    `${relFile} must remain 100% free of Three.js imports`,
  );
  assert.equal(
    /\bdocument\./.test(src),
    false,
    `${relFile} must remain 100% free of DOM references`,
  );
}

// ============================================================================
// 2. Isolated dual-instance Node loading (SIMD ST vs Scalar ST)
// ============================================================================
assert.equal(
  BUILD_METADATA.scalarBundleAvailable,
  true,
  "Expected BUILD_METADATA.scalarBundleAvailable === true after scalar WASM build",
);
assert.notEqual(
  BUILD_METADATA.wasmScalarSha256,
  "missing",
  "Expected valid BUILD_METADATA.wasmScalarSha256",
);
assert.notEqual(
  BUILD_METADATA.wasmScalarSha256,
  BUILD_METADATA.wasmStSha256,
  "Scalar WASM binary must have a distinct SHA-256 from SIMD ST WASM",
);

const simdA = await loadIsolatedNodeEngine({ variant: "simd-st" });
const simdB = await loadIsolatedNodeEngine({ variant: "simd-st" });
const scalarA = await loadIsolatedNodeEngine({ variant: "scalar-st" });

assert.notEqual(
  simdA.engine,
  simdB.engine,
  "loadIsolatedNodeEngine must instantiate fresh Gearbox3D wrappers",
);
assert.equal(
  simdA.buildHash,
  simdB.buildHash,
  "Same SIMD ST binary should produce identical buildHash",
);
assert.notEqual(
  simdA.buildHash,
  scalarA.buildHash,
  "SIMD ST and Scalar ST binaries must have distinct SHA-256 build hashes",
);

// Verify independent WASM heaps (creating bodies in simdA does not affect simdB)
const worldA = simdA.engine.createWorld();
const worldB = simdB.engine.createWorld();
worldA.createBody({
  id: 1,
  x: 0,
  y: 2,
  z: 0,
  shape: simdA.engine.shapes.SPHERE,
  radius: 0.5,
  density: 1,
});
assert.equal(worldA.getBodyCount(), 1);
assert.equal(worldB.getBodyCount(), 0);
worldA.destroy();
worldB.destroy();

// ============================================================================
// 3. KRB ablation on spinning-oblique-bounce (same binary, candidate regression)
// ============================================================================
const krbRes = await runHeadlessDualComparison({
  mode: "krb-ablation",
  scenarioId: "spinning-oblique-bounce",
  presetId: "reference",
  seed: 1,
  targetSteps: 450,
  pauseOnFirstFailure: true,
});

assert.equal(krbRes.summary.sameBinaryEnforced, true);
assert.equal(krbRes.summary.sameBinaryVerified, true);
assert.equal(
  krbRes.summary.baselineRuntime.buildHash,
  krbRes.summary.candidateRuntime.buildHash,
  "KRB ablation must run identical WASM binary on both sides",
);
assert.equal(
  krbRes.summary.classification,
  "regression-candidate-failed",
  `Expected regression-candidate-failed for KRB ablation, got ${krbRes.summary.classification}: ${krbRes.summary.reason}`,
);
assert.ok(
  krbRes.summary.firstFailedInvariantStep !== null &&
    krbRes.summary.firstFailedInvariantStep > 0,
  "Expected concrete firstFailedInvariantStep for KRB ablation",
);
assert.equal(krbRes.summary.baselineFailedIds.length, 0);
assert.ok(krbRes.summary.candidateFailedIds.length > 0);
assert.ok(krbRes.candidateReproReport);
assert.equal(krbRes.candidateReproReport.settings.hasKrb, false);

// ============================================================================
// 4. Identical ST replay on seven-box-stack (maxPositionDiffM === 0)
// ============================================================================
const identicalRes = await runHeadlessDualComparison({
  mode: "local-experiment",
  scenarioId: "seven-box-stack",
  presetId: "reference",
  seed: 1,
  targetSteps: 180,
  baselineBuild: { id: "simd-a", label: "SIMD A", variant: "simd-st" },
  candidateBuild: { id: "simd-b", label: "SIMD B", variant: "simd-st" },
});

assert.equal(identicalRes.summary.classification, "identical");
assert.equal(identicalRes.summary.peakMaxPositionDiffM, 0);
assert.equal(identicalRes.summary.peakMaxMeasurementDiff, 0);
assert.equal(identicalRes.summary.firstDivergenceStep, null);
assert.equal(identicalRes.summary.firstFailedInvariantStep, null);

// Verify shared step-indexed action dispatch produces identical trajectories
{
  const orch = new DualBuildOrchestrator(
    new NodeIsolatedRuntimeClient("baseline"),
    new NodeIsolatedRuntimeClient("candidate"),
  );
  await orch.init({
    mode: "local-experiment",
    scenarioId: "seven-box-stack",
    presetId: "reference",
    seed: 1,
    targetSteps: 60,
    baselineBuild: { id: "simd-a", label: "SIMD A", variant: "simd-st" },
    candidateBuild: { id: "simd-b", label: "SIMD B", variant: "simd-st" },
  });
  await orch.step(15);
  await orch.enqueueSharedAction({
    type: "impulse",
    payload: { bodyId: 2, jx: 4, jy: 1.5, jz: 0 },
  });
  await orch.step(30);
  const sum = orch.getSummary();
  assert.equal(sum.classification, "identical");
  assert.equal(sum.peakMaxPositionDiffM, 0);
  await orch.dispose();
}

// ============================================================================
// 5. Divergence classification unit checks (all 7 states)
// ============================================================================
assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: false,
    unavailableReason: "MT unsupported",
    baselineFailedIds: [],
    candidateFailedIds: [],
    baselineFirstFailureStep: null,
    candidateFirstFailureStep: null,
    peakMaxPositionDiffM: 0,
    peakMaxMeasurementDiff: 0,
  }).classification,
  "runtime-unavailable",
);

assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: true,
    baselineFailedIds: [],
    candidateFailedIds: ["energy-gain"],
    baselineFirstFailureStep: null,
    candidateFirstFailureStep: 42,
    peakMaxPositionDiffM: 0.2,
    peakMaxMeasurementDiff: 0.1,
  }).classification,
  "regression-candidate-failed",
);

assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: true,
    baselineFailedIds: ["energy-gain"],
    candidateFailedIds: [],
    baselineFirstFailureStep: 42,
    candidateFirstFailureStep: null,
    peakMaxPositionDiffM: 0.2,
    peakMaxMeasurementDiff: 0.1,
  }).classification,
  "improvement-baseline-failed",
);

const bothFailOutcome = classifyDivergence({
  baselineAvailable: true,
  candidateAvailable: true,
  baselineFailedIds: ["check-a"],
  candidateFailedIds: ["check-a"],
  baselineFirstFailureStep: 50,
  candidateFirstFailureStep: 35,
  peakMaxPositionDiffM: 0.1,
  peakMaxMeasurementDiff: 0.1,
});
assert.equal(bothFailOutcome.classification, "both-failed");
assert.equal(bothFailOutcome.failureIdsMatch, true);
assert.equal(bothFailOutcome.firstFailedInvariantStep, 35);

assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: true,
    baselineFailedIds: [],
    candidateFailedIds: [],
    baselineFirstFailureStep: null,
    candidateFirstFailureStep: null,
    peakMaxPositionDiffM: 1e-7,
    peakMaxMeasurementDiff: 0,
  }).classification,
  "identical",
);

assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: true,
    baselineFailedIds: [],
    candidateFailedIds: [],
    baselineFirstFailureStep: null,
    candidateFirstFailureStep: null,
    peakMaxPositionDiffM: 2e-4,
    peakMaxMeasurementDiff: 1e-4,
  }).classification,
  "within-numerical-noise",
);

assert.equal(
  classifyDivergence({
    baselineAvailable: true,
    candidateAvailable: true,
    baselineFailedIds: [],
    candidateFailedIds: [],
    baselineFirstFailureStep: null,
    candidateFirstFailureStep: null,
    peakMaxPositionDiffM: 0.35,
    peakMaxMeasurementDiff: 0.02,
  }).classification,
  "chaotic-divergence",
);

// Step diff math sanity check (90 deg rotation + 3-4-0 position delta)
const syntheticDiff = computeStepDiff(
  {
    bodies: [
      {
        id: 1,
        internalId: 1,
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        vx: 0,
        vy: 0,
        vz: 0,
      },
    ],
    measurements: { energy: 10 },
  },
  {
    bodies: [
      {
        id: 1,
        internalId: 1,
        x: 3,
        y: 4,
        z: 0,
        qx: 0,
        qy: Math.SQRT1_2,
        qz: 0,
        qw: Math.SQRT1_2,
        vx: 1,
        vy: 0,
        vz: 0,
      },
    ],
    measurements: { energy: 12.5 },
  },
);
assert.ok(Math.abs(syntheticDiff.maxPositionDiffM - 5) < 1e-9);
assert.ok(Math.abs(syntheticDiff.maxOrientationDiffDeg - 90) < 1e-6);
assert.ok(Math.abs(syntheticDiff.maxVelocityDiffMps - 1) < 1e-9);
assert.ok(Math.abs(syntheticDiff.measurementDiffs.energy - 2.5) < 1e-9);

// ============================================================================
// 6. SIMD vs Scalar parity, Timestep sweep, Iteration sweep, Thread-count MT
// ============================================================================
for (const sceneId of ["seven-box-stack", "spinning-oblique-bounce"]) {
  const parityRes = await runHeadlessDualComparison({
    mode: "simd-vs-scalar",
    scenarioId: sceneId,
    presetId: "reference",
    seed: 1,
    targetSteps: 120,
  });
  assert.notEqual(
    parityRes.summary.baselineRuntime.buildHash,
    parityRes.summary.candidateRuntime.buildHash,
    `Expected distinct SIMD vs Scalar hashes on ${sceneId}`,
  );
  assert.equal(
    parityRes.summary.baselineFailedIds.length,
    0,
    `Baseline SIMD failed on ${sceneId}`,
  );
  assert.equal(
    parityRes.summary.candidateFailedIds.length,
    0,
    `Candidate Scalar failed on ${sceneId}`,
  );
  assert.ok(
    parityRes.summary.classification === "identical" ||
      parityRes.summary.classification === "within-numerical-noise",
    `Expected SIMD vs Scalar tight parity on ${sceneId}, got ${parityRes.summary.classification} (maxPos=${parityRes.summary.peakMaxPositionDiffM})`,
  );
}

const dtSweepRes = await runHeadlessDualComparison({
  mode: "timestep-sweep",
  scenarioId: "seven-box-stack",
  presetId: "reference",
  seed: 1,
  targetSteps: 60,
  baselineDt: 1 / 60,
  candidateDt: 1 / 30,
});
assert.ok(dtSweepRes.summary.stepRatioDisclosure);
assert.equal(dtSweepRes.summary.stepRatioDisclosure.baselineStepsPerTick, 2);
assert.equal(dtSweepRes.summary.stepRatioDisclosure.candidateStepsPerTick, 1);
assert.equal(dtSweepRes.summary.sameBinaryVerified, true);
assert.ok(dtSweepRes.history.length > 1);
const lastDtRec = dtSweepRes.history[dtSweepRes.history.length - 1];
assert.ok(
  Math.abs(lastDtRec.baseline.simTimeSec - lastDtRec.candidate.simTimeSec) < 1e-6,
  "Timestep sweep must align baseline and candidate simulated time",
);

const iterSweepRes = await runIterationSweepMatrix(
  {
    scenarioId: "seven-box-stack",
    presetId: "reference",
    seed: 1,
    targetSteps: 60,
  },
  [
    { label: "Low (2/1)", velocityIterations: 2, positionIterations: 1 },
    { label: "Default (10/4)", velocityIterations: 10, positionIterations: 4 },
  ],
);
assert.equal(iterSweepRes.length, 2);
assert.equal(iterSweepRes[1].classification, "identical");

// Thread-count mode in Node (non-COI) MUST disclose runtime-unavailable (no silent ST fallback)
const mtRes = await runHeadlessDualComparison({
  mode: "thread-count",
  scenarioId: "seven-box-stack",
  presetId: "reference",
  seed: 1,
  targetSteps: 30,
});
assert.equal(mtRes.summary.classification, "runtime-unavailable");
assert.equal(mtRes.summary.candidateRuntime.available, false);
assert.ok(
  mtRes.summary.unavailableReason && mtRes.summary.unavailableReason.length > 10,
);

// ============================================================================
// 7. Automated Sweep CLI (site/run-sweep.mjs) exit codes, exports & round-trip
// ============================================================================
// --help -> exit 0
const helpCli = runSweepCliSubprocess(["--help"]);
assert.equal(helpCli.status, 0, helpCli.stderr);
assert.match(helpCli.stdout, /node site\/run-sweep\.mjs/);

// --list-tags -> exit 0
const tagsCli = runSweepCliSubprocess(["--list-tags"]);
assert.equal(tagsCli.status, 0, tagsCli.stderr);
const parsedTags = JSON.parse(tagsCli.stdout);
assert.ok(Array.isArray(parsedTags.tags) && parsedTags.tags.length >= 10);
assert.deepEqual(parsedTags.tags, listAllScenarioTags());

// Passing tag sweep -> exit 0
const passOut = path.join(sandboxDir, "pass-sweep.json");
const passMd = path.join(sandboxDir, "pass-sweep.md");
const passCsv = path.join(sandboxDir, "pass-sweep.csv");
const passCli = runSweepCliSubprocess([
  "--tags",
  "krb",
  "--presets",
  "reference",
  "--steps",
  "120",
  "--out",
  passOut,
  "--md",
  passMd,
  "--csv",
  passCsv,
]);
assert.equal(passCli.status, 0, `Expected exit 0 for passing sweep: ${passCli.stderr}`);
const passReport = parseSweepReport(fs.readFileSync(passOut, "utf8"));
assert.equal(passReport.ok, true);
assert.ok(passReport.report.summary.totalCases >= 1);
assert.equal(passReport.report.summary.failedCases, 0);
assert.ok(
  passReport.report.environment.performanceMethodologyNote.includes(
    "controlled hardware",
  ),
);
const passCsvText = fs.readFileSync(passCsv, "utf8");
assert.ok(passCsvText.startsWith(SWEEP_CSV_HEADERS.join(",")));

// Multi-preset & multi-seed expansion
const matrixOut = path.join(sandboxDir, "matrix-sweep.json");
const matrixCli = runSweepCliSubprocess([
  "--scenarios",
  "seven-box-stack",
  "--presets",
  "all",
  "--seeds",
  "1,2",
  "--steps",
  "45",
  "--out",
  matrixOut,
]);
assert.equal(matrixCli.status, 0, matrixCli.stderr);
const matrixParsed = parseSweepReport(fs.readFileSync(matrixOut, "utf8"));
assert.equal(matrixParsed.ok, true);
assert.ok(
  matrixParsed.report.cases.length >= 4 &&
    matrixParsed.report.cases.length % 2 === 0,
  `Expected Cartesian preset x 2 seeds expansion, got ${matrixParsed.report.cases.length}`,
);

// Controlled KRB ablation failure sweep -> exit 1 AND still writes --out / --md / --csv!
const failOut = path.join(sandboxDir, "krb-fail-sweep.json");
const failMd = path.join(sandboxDir, "krb-fail-sweep.md");
const failCsv = path.join(sandboxDir, "krb-fail-sweep.csv");
const failCli = runSweepCliSubprocess([
  "--scenarios",
  "spinning-oblique-bounce",
  "--presets",
  "reference",
  "--compare",
  "krb-ablation",
  "--out",
  failOut,
  "--md",
  failMd,
  "--csv",
  failCsv,
]);
assert.equal(
  failCli.status,
  1,
  `Expected exit 1 on controlled KRB ablation regression, got ${failCli.status}: ${failCli.stderr}`,
);
assert.ok(fs.existsSync(failOut), "Expected --out JSON to be written even on exit 1");
assert.ok(fs.existsSync(failMd), "Expected --md report to be written even on exit 1");
assert.ok(fs.existsSync(failCsv), "Expected --csv report to be written even on exit 1");

const failParsed = parseSweepReport(fs.readFileSync(failOut, "utf8"));
assert.equal(failParsed.ok, true);
assert.equal(failParsed.report.summary.regressionCases, 1);
const failCase = failParsed.report.cases[0];
assert.equal(failCase.status, "regression");
assert.equal(failCase.classification, "regression-candidate-failed");
assert.ok(failCase.compareReproLink, "Expected compareReproLink on failed sweep case");
assert.ok(failCase.examplesReproLink, "Expected examplesReproLink on failed sweep case");

// Strictly relative links (zero root-relative "/...")
assert.equal(
  failCase.compareReproLink.startsWith("/"),
  false,
  `compareReproLink must be relative: ${failCase.compareReproLink}`,
);
assert.equal(
  failCase.examplesReproLink.startsWith("/"),
  false,
  `examplesReproLink must be relative: ${failCase.examplesReproLink}`,
);
assert.match(failCase.compareReproLink, /^\.\.\/compare\/\?mode=krb-ablation/);
assert.match(failCase.compareReproLink, /jump=first-failure/);

const mdText = fs.readFileSync(failMd, "utf8");
assert.ok(mdText.includes(failCase.compareReproLink));
assert.ok(mdText.includes(failCase.examplesReproLink));

// Round-trip reproduction of the sweep-generated compact ?repro= token via verifyReproduction()
const decodedRepro = decodeCompactReproUrlToken(failCase.compareReproLink);
assert.equal(decodedRepro.ok, true, "Failed to decode compact repro token from compareReproLink");
const nodeEngine = await loadNodeEngine({ mode: "st" });
const reproVerify = verifyReproduction(
  nodeEngine.engine,
  decodedRepro.report,
  nodeEngine.runtime,
);
assert.equal(
  reproVerify.reproduced,
  true,
  `Sweep compact repro token failed to reproduce failure: ${JSON.stringify(reproVerify)}`,
);
assert.equal(reproVerify.status, "reproduced-failure");

// Invalid CLI inputs -> exit 2
assert.equal(runSweepCliSubprocess(["--unknown-flag"]).status, 2);
assert.equal(runSweepCliSubprocess(["--tags", "does-not-exist-tag"]).status, 2);
assert.equal(runSweepCliSubprocess(["--scenarios", "no-such-scene"]).status, 2);
assert.equal(runSweepCliSubprocess(["--compare", "not-a-mode"]).status, 2);
assert.equal(
  runSweepCliSubprocess([
    "--scenarios",
    "seven-box-stack",
    "--presets",
    "nonexistent-preset-only",
  ]).status,
  2,
);
assert.equal(
  runSweepCliSubprocess([
    "--scenarios",
    "seven-box-stack",
    "--compare",
    "custom",
    "--candidate-js",
    "/tmp/does-not-exist.js",
    "--candidate-wasm",
    "/tmp/does-not-exist.wasm",
  ]).status,
  2,
);
assert.equal(
  runSweepCliSubprocess([
    "--scenarios",
    "seven-box-stack",
    "--site-base-url",
    "/root-relative/",
  ]).status,
  2,
);

console.log(
  "Phase 5 headless unit, dual-runtime isolation, SIMD-vs-scalar parity, divergence classification & sweep CLI tests PASSED!",
);
