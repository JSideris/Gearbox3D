const assert = require("node:assert/strict");
const { attachErrorCollectors } = require("./harness.cjs");

async function runPhase7Checks({ browser, origin, basePath }) {
  // 1. Measured Homepage findings + all 6 flagships + launch 4 new flagships cleanly
  const homePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(homePage);
    const thirdPartyReqs = [];
    homePage.on("request", (req) => {
      if (/rapier|jolt|cannon/i.test(req.url())) thirdPartyReqs.push(req.url());
    });

    const res = await homePage.goto(`${origin}${basePath}/`);
    assert.equal(res.status(), 200);
    await homePage.waitForFunction(
      () => window.__gearboxHomeTest?.getFindingsAudit().loaded === true,
    );

    const audit = await homePage.evaluate(() =>
      window.__gearboxHomeTest.getFindingsAudit(),
    );
    assert.ok(audit.count >= 4, `Expected >= 4 home findings, got ${audit.count}`);
    assert.equal(audit.flagshipCount, 6, `Expected 6 flagship cards on Home, got ${audit.flagshipCount}`);
    for (const c of audit.claims) {
      assert.ok(Number.isFinite(c.observedValue));
      assert.equal(c.dataHref.startsWith("/"), false);
      assert.equal(c.methodologyHref.startsWith("/"), false);
      assert.equal(c.runnableHref.startsWith("/"), false);
    }
    assert.deepEqual(thirdPartyReqs, []);
    assert.deepEqual(errors, []);
  } finally {
    await homePage.close();
  }

  // Launch all 4 new Phase 7 flagships in Examples, step, and verify zero-leak dispose
  for (const flagshipId of [
    "vehicle-suspension",
    "wind-tunnel",
    "tower-crane",
    "earthquake-table",
  ]) {
    const exPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      const errors = attachErrorCollectors(exPage);
      const res = await exPage.goto(
        `${origin}${basePath}/examples/?scene=${flagshipId}&preset=reference&seed=1`,
      );
      assert.equal(res.status(), 200);
      await exPage.waitForFunction(
        (id) => window.__gearboxSiteTest?.scenarioId === id,
        flagshipId,
      );
      const stepped = await exPage.evaluate(() => {
        const res = window.__gearboxSiteTest.stepTo(30);
        window.__gearboxSiteTest.dispose();
        return {
          step: res.step,
          counts: window.__gearboxSiteTest.getResourceCounts(),
        };
      });
      assert.equal(stepped.step, 30);
      assert.deepEqual(stepped.counts, {
        geometries: 0,
        materials: 0,
        textures: 0,
        listeners: 0,
        observers: 0,
      });
      assert.deepEqual(errors, [], `Errors launching flagship ${flagshipId}`);
    } finally {
      await exPage.close();
    }
  }

  // 2. Benchmarks Studies Tab + Cannon-es execution + Evaluation Matrix
  const benchPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(benchPage);
    const eagerThirdParty = [];
    let allowThirdParty = false;
    benchPage.on("request", (req) => {
      if (!allowThirdParty && /rapier|jolt|cannon/i.test(req.url())) {
        eagerThirdParty.push(req.url());
      }
    });

    const res = await benchPage.goto(
      `${origin}${basePath}/benchmarks/?view=studies&study=scaling-free-fall`,
    );
    assert.equal(res.status(), 200);
    await benchPage.waitForFunction(
      () => window.__gearboxBenchTest?.getStudiesState?.().datasetLoaded === true,
    );

    // Loading Studies view must NOT eagerly download Rapier/Jolt/Cannon-es chunks
    assert.deepEqual(
      eagerThirdParty,
      [],
      `Studies view eagerly fetched third-party engines: ${eagerThirdParty.join(", ")}`,
    );

    const stState = await benchPage.evaluate(() =>
      window.__gearboxBenchTest.getStudiesState(),
    );
    assert.equal(stState.activeView, "studies");
    assert.equal(stState.datasetLoaded, true);
    assert.equal(stState.activeStudyId, "scaling-free-fall");
    assert.ok(stState.studyCount >= 10);
    assert.equal(stState.evaluationCount, 4);

    // Verify evaluation matrix renders all 4 candidate engines
    const evalRows = await benchPage.locator("#bench-eval-body tr").count();
    assert.equal(evalRows, 4, `Expected 4 candidate evaluation rows, got ${evalRows}`);

    // Verify local browser rerun overlay with Gearbox3D + Cannon-es
    allowThirdParty = true;
    await benchPage.evaluate(() =>
      window.__gearboxBenchTest.rerunStudyLocally("scaling-free-fall", {
        engines: ["gearbox3d", "cannon-es"],
        quick: true,
        trials: 1,
      }),
    );
    const afterOverlay = await benchPage.evaluate(() =>
      window.__gearboxBenchTest.getStudiesState(),
    );
    assert.equal(afterOverlay.hasLocalOverlay, true);

    // Verify Cannon-es formal workload execution in Chromium
    const cannonReport = await benchPage.evaluate(() =>
      window.__gearboxBenchTest.runSuite({
        workloadIds: ["separated-free-fall"],
        engines: ["gearbox3d", "cannon-es"],
        profile: "matched-workload",
        requestedMode: "st",
        trials: 1,
        seed: 1,
      }),
    );
    assert.equal(cannonReport.results.length, 2);
    const cannonCell = cannonReport.results.find((r) => r.engineId === "cannon-es");
    assert.equal(cannonCell.status, "passed");
    assert.ok(typeof cannonCell.rank === "number" && cannonCell.rank >= 1);

    assert.ok(
      await benchPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "Benchmarks Studies tab overflowed horizontally at 1440px",
    );
    assert.deepEqual(errors, []);
  } finally {
    await benchPage.close();
  }

  // 3. Research Portal (6 articles, claim audit, experiment navigation)
  const researchPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(researchPage);
    const thirdPartyReqs = [];
    researchPage.on("request", (req) => {
      if (/rapier|jolt|cannon/i.test(req.url())) thirdPartyReqs.push(req.url());
    });

    const res = await researchPage.goto(`${origin}${basePath}/research/`);
    assert.equal(res.status(), 200);
    await researchPage.waitForFunction(
      () => window.__gearboxResearchTest?.getState().ready === true,
    );

    const rState = await researchPage.evaluate(() =>
      window.__gearboxResearchTest.getState(),
    );
    assert.equal(rState.articleCount, 6);
    assert.ok(rState.activeClaimCount >= 1);

    // Switch article programmatically and via click
    await researchPage.evaluate(() =>
      window.__gearboxResearchTest.openArticle("simd-soa-scaling"),
    );
    const afterSwitch = await researchPage.evaluate(() =>
      window.__gearboxResearchTest.getState(),
    );
    assert.equal(afterSwitch.activeArticleId, "simd-soa-scaling");

    const claimAudit = await researchPage.evaluate(() =>
      window.__gearboxResearchTest.getClaimAudit(),
    );
    assert.ok(claimAudit.length >= 18, `Expected >= 18 research claims, got ${claimAudit.length}`);
    for (const c of claimAudit) {
      assert.ok(Number.isFinite(c.observedValue));
      assert.equal(c.dataHref.startsWith("/"), false);
      assert.equal(c.methodologyHref.startsWith("/"), false);
      assert.equal(c.runnableHref.startsWith("/"), false);
    }

    assert.deepEqual(thirdPartyReqs, []);
    assert.deepEqual(errors, []);
  } finally {
    await researchPage.close();
  }

  // 4. Releases Page (downloads HTTP 200, SHA-256 checksums, Compare launch links)
  const releasesPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(releasesPage);
    const thirdPartyReqs = [];
    releasesPage.on("request", (req) => {
      if (/rapier|jolt|cannon/i.test(req.url())) thirdPartyReqs.push(req.url());
    });

    const res = await releasesPage.goto(`${origin}${basePath}/releases/`);
    assert.equal(res.status(), 200);
    await releasesPage.waitForFunction(
      () => window.__gearboxReleasesTest?.getState().ready === true,
    );

    const relState = await releasesPage.evaluate(() =>
      window.__gearboxReleasesTest.getState(),
    );
    assert.ok(relState.releaseCount >= 1);
    assert.ok(relState.downloadCount >= 5);
    assert.ok(relState.comparisonCount >= 3);

    const downloads = await releasesPage.evaluate(() =>
      window.__gearboxReleasesTest.getDownloads(),
    );
    for (const dl of downloads) {
      assert.equal(dl.available, true, `Download "${dl.id}" not available`);
      assert.ok(dl.bytes > 0, `Download "${dl.id}" has 0 bytes`);
      assert.equal(dl.sha256.length, 64, `Download "${dl.id}" missing 64-hex SHA-256`);
      assert.equal(dl.href.startsWith("/"), false);
      const resolvedUrl = new URL(dl.href, `${origin}${basePath}/releases/`).href;
      const dlRes = await releasesPage.request.get(resolvedUrl);
      assert.equal(dlRes.status(), 200, `Download "${dl.id}" failed HTTP 200 at ${resolvedUrl}`);
    }

    const cmpLinks = await releasesPage.evaluate(() =>
      window.__gearboxReleasesTest.getComparisonLinks(),
    );
    for (const link of cmpLinks) {
      assert.equal(link.href.startsWith("/"), false);
      assert.ok(link.href.includes("compare/?"));
    }

    assert.deepEqual(thirdPartyReqs, []);
    assert.deepEqual(errors, []);
  } finally {
    await releasesPage.close();
  }

  // 5. Mobile 390px overflow verification for Benchmarks Studies view
  const mobileStudies = await browser.newPage({ viewport: { width: 390, height: 900 } });
  try {
    const errors = attachErrorCollectors(mobileStudies);
    await mobileStudies.goto(
      `${origin}${basePath}/benchmarks/?view=studies&study=accuracy-heavy-stack`,
    );
    await mobileStudies.waitForFunction(
      () => window.__gearboxBenchTest?.getStudiesState?.().datasetLoaded === true,
    );
    assert.ok(
      await mobileStudies.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Benchmarks Studies tab overflowed horizontally at 390px",
    );
    assert.deepEqual(errors, []);
  } finally {
    await mobileStudies.close();
  }

  console.log(
    "Phase 7 Studies, Cannon-es, 6 Flagships, Research Portal & Releases E2E Checks PASSED!",
  );
}

module.exports = {
  runPhase7Checks,
};
