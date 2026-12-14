const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { attachErrorCollectors } = require("./harness.cjs");

async function runReproDiagnosticsChecks({ browser, origin, basePath, paths }) {
  // 6. Phase 3 Exit Check: Controlled failure -> pause on first failure -> visual rewind & replay
  //    -> opt-in diagnostic overlays -> export compact ?repro= URL & ReproReportV1 JSON
  //    -> exact reproduction in fresh browser page AND headless Node CLI + warning/non-repro checks
  let exported;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const res = await page.goto(
      `${origin}${basePath}/examples/?scene=seven-box-stack&preset=reference&seed=1`,
    );
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));

    // Pause live loop, reset cleanly, ensure pause-on-first-failure is ON
    if ((await page.textContent("#ex-play"))?.trim() === "Pause") {
      await page.click("#ex-play");
    }
    await page.click("#ex-reset");
    await page.evaluate(() => {
      window.__gearboxSiteTest.setPauseOnFailure(true);
      // Step 10 steps cleanly, then trigger a controlled velocity anomaly on top box #16
      window.__gearboxSiteTest.stepTo(10);
      window.__gearboxSiteTest.enqueueAction({
        step: 10,
        type: "impulse",
        payload: { bodyId: 16, jx: 400, jy: 400, jz: 0 },
      });
      window.__gearboxSiteTest.stepTo(60);
    });

    const failState = await page.evaluate(() => ({
      step: window.__gearboxSiteTest.getStep(),
      firstFailure: window.__gearboxSiteTest.getFirstFailure(),
      bannerHidden: document.querySelector("#ex-failure-banner")?.hidden,
      bannerText: document.querySelector("#ex-failure-banner")?.textContent || "",
    }));
    assert.ok(failState.firstFailure, "Expected firstFailure captured on controlled failure");
    assert.equal(failState.step, failState.firstFailure.step, "Runner must pause on exact first failure step");
    assert.ok(failState.step < 60, `Expected pause before step 60, got ${failState.step}`);
    assert.equal(failState.bannerHidden, false, "Expected #ex-failure-banner visible on failure");
    assert.match(failState.bannerText, /velocity/i);

    // Export ReproReportV1 JSON and compact ?repro= URL BEFORE rewind mutates state
    exported = await page.evaluate(() => ({
      report: window.__gearboxSiteTest.exportReproReport(),
      reproUrl: window.__gearboxSiteTest.buildReproUrl(),
    }));
    assert.equal(exported.report.schemaVersion, 1);
    assert.equal(exported.report.failureStep, failState.firstFailure.step);
    assert.equal(exported.reproUrl.tooLarge, false);
    assert.ok(exported.reproUrl.url.includes("?repro="));

    // Visual rewind (-1) and deterministic Replay from 0 to Step
    await page.click("#ex-step-back1");
    const rewState = await page.evaluate(() => window.__gearboxSiteTest.getRewindState());
    assert.equal(rewState.active, true, "Expected rewind mode active after clicking -1");
    assert.equal(rewState.rewindStep, failState.step - 1);
    await page.click("#ex-resume-replay");
    const afterReplay = await page.evaluate(() => ({
      step: window.__gearboxSiteTest.getStep(),
      rewindActive: window.__gearboxSiteTest.getRewindState().active,
    }));
    assert.equal(afterReplay.rewindActive, false);
    assert.equal(afterReplay.step, failState.step - 1);

    // Toggle all 6 opt-in diagnostic overlays ON -> verify live snapshot -> toggle all 6 OFF
    const diagIds = [
      "#ex-ov-contacts",
      "#ex-ov-islands",
      "#ex-ov-bvh",
      "#ex-ov-inertia",
      "#ex-ov-buoyancy",
      "#ex-ov-aero",
    ];
    for (const sel of diagIds) {
      await page.check(sel);
    }
    const diagOn = await page.evaluate(() => window.__gearboxSiteTest.getDiagnosticsSnapshot());
    assert.ok(diagOn && diagOn.contacts.length > 0, "Expected live contact diagnostics when overlays enabled");
    assert.ok(diagOn.islands.length >= 7, "Expected live island diagnostics when overlays enabled");
    assert.ok(diagOn.bvhNodes.length >= 7, "Expected live BVH diagnostics when overlays enabled");
    assert.ok(diagOn.inertiaAxes.length >= 7, "Expected live inertia diagnostics when overlays enabled");

    for (const sel of diagIds) {
      await page.uncheck(sel);
    }
    const diagOff = await page.evaluate(() => window.__gearboxSiteTest.getDiagnosticsSnapshot());
    assert.equal(diagOff, null, "Unchecking all diagnostic overlays must disable engine diagnostics");

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }

  // Fresh browser page at exported compact ?repro=... URL reproduces exact same failure!
  const freshPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const freshErrors = attachErrorCollectors(freshPage);
    const freshRes = await freshPage.goto(exported.reproUrl.url);
    assert.equal(freshRes.status(), 200);
    await freshPage.waitForFunction(() => Boolean(window.__gearboxSiteTest));

    const freshVerify = await freshPage.evaluate(() => ({
      verification: window.__gearboxSiteTest.getReproVerification(),
      step: window.__gearboxSiteTest.getStep(),
      bannerHidden: document.querySelector("#ex-failure-banner")?.hidden,
    }));
    assert.ok(freshVerify.verification, "Expected repro verification result on fresh ?repro= page");
    assert.equal(freshVerify.verification.reproduced, true);
    assert.equal(freshVerify.verification.status, "reproduced-failure");
    assert.equal(freshVerify.step, exported.report.failureStep);
    assert.equal(freshVerify.verification.maxMeasurementDiff, 0);
    assert.equal(freshVerify.bannerHidden, false);

    // Verify mismatch warnings & non-reproducing failure handling in browser UI
    const nonReproRes = await freshPage.evaluate((baseReport) => {
      const mod = structuredClone(baseReport);
      mod.scenario.revision = 999;
      mod.actions = [];
      return window.__gearboxSiteTest.importReproReport(mod);
    }, exported.report);
    assert.equal(nonReproRes.ok, true);
    const nonReproVerify = nonReproRes.verification;
    assert.equal(nonReproVerify.reproduced, false);
    assert.equal(nonReproVerify.status, "failure-did-not-reproduce");
    assert.ok(
      nonReproVerify.warnings.some((w) => w.code === "incompatible-revision"),
      "Expected incompatible-revision warning in browser UI import",
    );

    assert.deepEqual(freshErrors, []);
  } finally {
    await freshPage.close();
  }

  // Reproduce the exact browser-exported ReproReportV1 JSON in headless Node CLI!
  fs.mkdirSync(paths.sandboxDir, { recursive: true });
  const reproFile = path.join(paths.sandboxDir, "smoke-browser-repro.json");
  fs.writeFileSync(reproFile, JSON.stringify(exported.report, null, 2), "utf8");
  try {
    const cli = spawnSync(
      process.execPath,
      [paths.runScenarioScriptPath, "--repro", reproFile],
      { cwd: paths.repoRoot, encoding: "utf8" },
    );
    assert.equal(
      cli.status,
      0,
      `Headless CLI failed to reproduce browser-exported report (exit ${cli.status}): ${cli.stderr}`,
    );
    const cliOut = JSON.parse(cli.stdout);
    assert.equal(cliOut.reproduced, true);
    assert.equal(cliOut.status, "reproduced-failure");
    assert.equal(cliOut.maxMeasurementDiff, 0);
    console.log(
      `Phase 3 Cross-Runtime Repro Exit Check PASSED (step=${exported.report.failureStep}, maxDiff=${cliOut.maxMeasurementDiff})`,
    );
  } finally {
    fs.rmSync(reproFile, { force: true });
  }
}

module.exports = {
  runReproDiagnosticsChecks,
};
