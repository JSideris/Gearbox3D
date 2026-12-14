const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { attachErrorCollectors } = require("./harness.cjs");

async function runCompareAndSweepChecks({ browser, origin, basePath, paths }) {
  fs.mkdirSync(paths.sandboxDir, { recursive: true });

  // 1. Run a real headless sweep triggering a controlled KRB ablation failure (exit 1)
  const sweepJsonPath = path.join(paths.sandboxDir, "smoke-krb-sweep.json");
  const sweepMdPath = path.join(paths.sandboxDir, "smoke-krb-sweep.md");
  const cli = spawnSync(
    process.execPath,
    [
      path.join(paths.siteDir, "run-sweep.mjs"),
      "--scenarios",
      "spinning-oblique-bounce",
      "--presets",
      "reference",
      "--compare",
      "krb-ablation",
      "--out",
      sweepJsonPath,
      "--md",
      sweepMdPath,
    ],
    { cwd: paths.repoRoot, encoding: "utf8" },
  );
  assert.equal(
    cli.status,
    1,
    `Expected exit 1 from controlled KRB ablation sweep, got ${cli.status}: ${cli.stderr}`,
  );
  assert.ok(fs.existsSync(sweepJsonPath), "Expected sweep JSON artifact to exist");
  const sweepReport = JSON.parse(fs.readFileSync(sweepJsonPath, "utf8"));
  assert.equal(sweepReport.summary.regressionCases, 1);
  const failedCase = sweepReport.cases[0];
  assert.ok(
    failedCase.compareReproLink && !failedCase.compareReproLink.startsWith("/"),
    `Expected relative compareReproLink, got: ${failedCase.compareReproLink}`,
  );

  // Resolve relative "../compare/?..." link under `${origin}${basePath}/`
  const deepLinkRel = failedCase.compareReproLink.replace(/^\.\.\//, "");
  const deepLinkUrl = `${origin}${basePath}/${deepLinkRel}`;

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const thirdPartyReqs = [];
    page.on("request", (req) => {
      if (/rapier|jolt/i.test(req.url())) thirdPartyReqs.push(req.url());
    });

    // 2. Open the sweep-generated compareReproLink directly in Chromium
    const res = await page.goto(deepLinkUrl);
    assert.equal(res.status(), 200, `Expected HTTP 200 for ${deepLinkUrl}`);

    await page.waitForFunction(
      () =>
        Boolean(window.__gearboxCompareTest) &&
        window.__gearboxCompareTest.getState().ready === true,
      { timeout: 30000 },
    );

    const krbState = await page.evaluate(() =>
      window.__gearboxCompareTest.getState(),
    );
    assert.equal(
      krbState.iframeCount,
      2,
      `Expected 2 isolated runtime iframes, got ${krbState.iframeCount}`,
    );
    assert.equal(
      krbState.classification,
      "regression-candidate-failed",
      `Expected regression-candidate-failed on deep-linked KRB ablation, got ${krbState.classification}`,
    );
    assert.ok(
      krbState.firstFailedInvariantStep !== null &&
        krbState.firstFailedInvariantStep > 0,
      `Expected auto-jumped firstFailedInvariantStep > 0, got ${krbState.firstFailedInvariantStep}`,
    );
    assert.equal(
      krbState.baselineBuildHash,
      krbState.candidateBuildHash,
      "Same-binary KRB ablation must report identical hashes on both isolated iframes",
    );
    assert.equal(
      await page.getAttribute("#cmp-verdict-banner", "data-classification"),
      "regression-candidate-failed",
    );

    const jumpRes = await page.evaluate(() =>
      window.__gearboxCompareTest.jumpToFirstFailure(),
    );
    assert.equal(jumpRes.jumped, true);
    assert.equal(jumpRes.step, krbState.firstFailedInvariantStep);
    assert.ok(jumpRes.failedChecks.length > 0);

    // 3. Toggle Split <-> Ghost view without resetting step count; check diff CSV
    const stepBeforeToggle = krbState.step;
    await page.click("#cmp-view-ghost");
    assert.equal(
      await page.getAttribute("#cmp-viewer-grid", "data-view-mode"),
      "ghost",
    );
    const ghostState = await page.evaluate(() =>
      window.__gearboxCompareTest.getState(),
    );
    assert.equal(ghostState.viewMode, "ghost");
    assert.equal(
      ghostState.step,
      stepBeforeToggle,
      "Switching split -> ghost must never reset simulation step",
    );

    await page.click("#cmp-view-split");
    assert.equal(
      await page.getAttribute("#cmp-viewer-grid", "data-view-mode"),
      "split",
    );
    const splitState = await page.evaluate(() =>
      window.__gearboxCompareTest.getState(),
    );
    assert.equal(splitState.step, stepBeforeToggle);

    const diffCsv = await page.evaluate(() =>
      window.__gearboxCompareTest.getDiffCsv(),
    );
    assert.ok(diffCsv.startsWith("step,sim_time_sec,max_pos_diff_m,"));
    assert.ok(diffCsv.trim().split("\n").length > 2);

    // 4. Run SIMD vs Scalar comparison in browser (distinct hashes + passing parity)
    const simdScalarSummary = await page.evaluate(async () => {
      await window.__gearboxCompareTest.startComparison({
        mode: "simd-vs-scalar",
        scenarioId: "seven-box-stack",
        presetId: "reference",
        seed: 1,
        targetSteps: 60,
      });
      await window.__gearboxCompareTest.step(60);
      return window.__gearboxCompareTest.getState();
    });
    assert.equal(simdScalarSummary.iframeCount, 2);
    assert.notEqual(
      simdScalarSummary.baselineBuildHash,
      simdScalarSummary.candidateBuildHash,
      "SIMD vs Scalar browser comparison must load distinct Baseline (SIMD) and Candidate (Scalar) builds",
    );
    assert.ok(
      simdScalarSummary.classification === "identical" ||
        simdScalarSummary.classification === "within-numerical-noise",
      `Expected passing SIMD vs Scalar parity in browser, got ${simdScalarSummary.classification}`,
    );

    // 5. Load SweepReportV1 JSON into /compare/ UI and open failing case from sweep table
    const loadedSummary = await page.evaluate((rep) => {
      return window.__gearboxCompareTest.loadSweepReport(rep);
    }, sweepReport);
    assert.equal(loadedSummary.regressionCases, 1);

    const openBtn = page.locator(
      `#cmp-sweep-table button[data-open-case="${failedCase.caseId}"]`,
    );
    assert.equal(await openBtn.count(), 1);
    await openBtn.click();

    await page.waitForFunction(
      () => {
        const st = window.__gearboxCompareTest?.getState();
        return (
          st &&
          st.mode === "krb-ablation" &&
          st.classification === "regression-candidate-failed" &&
          st.firstFailedInvariantStep !== null
        );
      },
      { timeout: 30000 },
    );

    // 6. Dispose and verify zero GPU, DOM, observer, and iframe leaks
    await page.evaluate(async () => {
      await window.__gearboxCompareTest.dispose();
    });
    const counts = await page.evaluate(() =>
      window.__gearboxCompareTest.getResourceCounts(),
    );
    assert.deepEqual(
      counts,
      {
        geometries: 0,
        materials: 0,
        textures: 0,
        listeners: 0,
        observers: 0,
        iframes: 0,
      },
      `Expected zero leaks after /compare/ dispose(), got ${JSON.stringify(counts)}`,
    );

    assert.deepEqual(errors, [], `Unexpected browser errors on /compare/: ${errors.join("; ")}`);
    assert.deepEqual(
      thirdPartyReqs,
      [],
      `/compare/ must never load Rapier/Jolt chunks: ${thirdPartyReqs.join(", ")}`,
    );
  } finally {
    await page.close();
  }
}

module.exports = {
  runCompareAndSweepChecks,
};
