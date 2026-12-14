const assert = require("node:assert/strict");
const { attachErrorCollectors } = require("./harness.cjs");

async function runBenchmarksChecks({ browser, origin, basePath }) {
  // 7. Phase 4 Exit Check: 3-Engine Capability Matrix, License Links, Lazy Load,
  //    12-Benchmark Suite Execution, Disclosed Settings Inspector, Failure/Unsupported Exclusion,
  //    Raw JSON/CSV Exports & Synchronized Visual Comparison with Zero-Leak Disposal
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const eagerThirdParty = [];
    let suiteStarted = false;
    page.on("request", (req) => {
      if (!suiteStarted && /rapier|jolt|cannon/i.test(req.url())) {
        eagerThirdParty.push(req.url());
      }
    });

    const res = await page.goto(`${origin}${basePath}/benchmarks/`);
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxBenchTest));

    // Verify initial page renders 3-engine capability matrix without eager third-party WASM load
    assert.deepEqual(
      eagerThirdParty,
      [],
      `Benchmarks page eagerly loaded third-party WASM before run: ${eagerThirdParty.join(", ")}`,
    );
    const capInfo = await page.evaluate(() => ({
      rows: window.__gearboxBenchTest.getCapabilityRowsCount(),
      workloads: window.__gearboxBenchTest.listWorkloadIds(),
      engines: window.__gearboxBenchTest.listEngineIds(),
      licenseHrefs: Array.from(
        document.querySelectorAll('.bench-license-strip a[href]'),
      ).map((a) => a.getAttribute("href")),
    }));
    assert.ok(capInfo.rows >= 15, `Expected >= 15 capability rows, got ${capInfo.rows}`);
    assert.equal(capInfo.workloads.length, 12);
    assert.deepEqual(capInfo.engines, ["gearbox3d", "rapier3d", "jolt", "cannon-es"]);
    assert.ok(capInfo.licenseHrefs.includes("../rapier-LICENSE.txt"));
    assert.ok(capInfo.licenseHrefs.includes("../jolt-LICENSE.txt"));
    assert.ok(capInfo.licenseHrefs.includes("../cannon-es-LICENSE.txt"));

    // Confirm all static license files resolve HTTP 200 under /Gearbox3D/
    for (const lic of [
      "rapier-LICENSE.txt",
      "jolt-LICENSE.txt",
      "cannon-es-LICENSE.txt",
    ]) {
      const licRes = await page.request.get(`${origin}${basePath}/${lic}`);
      assert.equal(licRes.status(), 200, `Expected HTTP 200 for /${lic}`);
    }

    // Run all 12 benchmarks across all 3 engines in Chromium (Formal Timing, zero render)
    suiteStarted = true;
    const report = await page.evaluate(() =>
      window.__gearboxBenchTest.runSuite({
        engines: ["gearbox3d", "rapier3d", "jolt"],
        profile: "matched-workload",
        requestedMode: "st",
        trials: 1,
        seed: 1,
      }),
    );
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.workloads.length, 12);
    assert.equal(report.results.length, 36);
    assert.ok(report.build.wasmStSha256.length === 64);
    assert.ok(report.build.engines.rapier3d.bundleSha256.length === 64);
    assert.ok(report.build.engines.jolt.bundleSha256.length === 64);
    assert.equal(report.environment.runtime, "browser");

    // Verify ranking exclusion invariant: non-passed cells MUST have rank === null
    for (const r of report.results) {
      if (r.status !== "passed") {
        assert.equal(
          r.rank,
          null,
          `Non-passed result ${r.workloadId}/${r.engineId} (${r.status}) must have rank=null`,
        );
        assert.ok(r.rankingExclusionReason);
      } else {
        assert.ok(typeof r.rank === "number" && r.rank >= 1);
        assert.ok(r.disclosedSettings && r.disclosedSettings.engineId === r.engineId);
      }
    }

    // Inspect disclosed settings drawer in UI
    const firstInspectBtn = page.locator(".bench-inspect-btn").first();
    await firstInspectBtn.click();
    assert.equal(await firstInspectBtn.getAttribute("aria-expanded"), "true");
    const openDrawerText = await page.locator(".bench-inspector-row:not([hidden])").first().textContent();
    assert.match(openDrawerText || "", /Disclosed Engine Settings/);
    assert.match(openDrawerText || "", /Timing Boundary/);

    // Verify CSV export completeness
    const csvText = await page.evaluate(() => window.__gearboxBenchTest.getLastCsv());
    const csvLines = csvText.trim().split("\n");
    assert.ok(csvLines[0].startsWith("schema_version,created_at,profile,"));
    assert.equal(csvLines.length, 37, `Expected 1 header + 36 trial/status rows, got ${csvLines.length}`);

    // Verify MT-only mode marks ST-only engines unsupported and excludes from ranking
    const mtReport = await page.evaluate(() =>
      window.__gearboxBenchTest.runSuite({
        workloadIds: ["elastic-sphere-bounce"],
        engines: ["gearbox3d", "rapier3d", "jolt"],
        profile: "matched-workload",
        requestedMode: "mt",
        trials: 1,
        seed: 1,
      }),
    );
    for (const r of mtReport.results) {
      if (r.engineId === "rapier3d" || r.engineId === "jolt") {
        assert.equal(r.status, "unsupported");
        assert.equal(r.rank, null);
      }
    }

    // Verify Synchronized Visual Comparison steps all 3 engines in lockstep and disposes cleanly
    const cmpInit = await page.evaluate(() =>
      window.__gearboxBenchTest.startVisualComparison({
        workloadId: "elastic-sphere-bounce",
        engines: ["gearbox3d", "rapier3d", "jolt"],
        profile: "matched-workload",
        seed: 1,
      }),
    );
    assert.deepEqual(cmpInit.engines, ["gearbox3d", "rapier3d", "jolt"]);
    const cmpStepped = await page.evaluate(() =>
      window.__gearboxBenchTest.stepVisualComparison(10),
    );
    assert.equal(cmpStepped.step, 10);
    assert.deepEqual(cmpStepped.perEngineSteps, {
      gearbox3d: 10,
      rapier3d: 10,
      jolt: 10,
    });

    // Verify zero horizontal overflow in Visual Comparison mode & after dispose
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Benchmarks visual comparison overflowed horizontally at 1440px",
    );

    const cmpCountsAfterDispose = await page.evaluate(() => {
      window.__gearboxBenchTest.dispose();
      return window.__gearboxBenchTest.getVisualResourceCounts();
    });
    assert.deepEqual(cmpCountsAfterDispose, {
      geometries: 0,
      materials: 0,
      textures: 0,
      listeners: 0,
      observers: 0,
    });

    assert.deepEqual(errors, []);
    console.log(
      `Phase 4 Cross-Engine Benchmarks Exit Check PASSED (12 workloads x 3 engines = 36 cells, visual compare zero-leak disposal)`,
    );
  } finally {
    await page.close();
  }
}

module.exports = {
  runBenchmarksChecks,
};
