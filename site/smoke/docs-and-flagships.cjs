const assert = require("node:assert/strict");
const { attachErrorCollectors } = require("./harness.cjs");

async function runDocsAndFlagshipsChecks({ browser, origin, basePath }) {
  // 1. Desktop Docs portal: search -> API detail -> open working example -> playground -> disposal + machine-readable HTTP 200
  const docsPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(docsPage);
    const thirdPartyReqs = [];
    docsPage.on("request", (req) => {
      if (/rapier|jolt/i.test(req.url())) thirdPartyReqs.push(req.url());
    });

    const res = await docsPage.goto(`${origin}${basePath}/docs/`);
    assert.equal(res.status(), 200);
    await docsPage.waitForFunction(
      () =>
        Boolean(window.__gearboxDocsTest) &&
        window.__gearboxDocsTest.getState().ready === true,
      { timeout: 20000 },
    );

    const initState = await docsPage.evaluate(() =>
      window.__gearboxDocsTest.getState(),
    );
    assert.equal(initState.guideCount, 25, "Expected 25 guides in Docs portal");
    assert.ok(
      initState.apiSymbolCount >= 100,
      `Expected generated API symbols, got ${initState.apiSymbolCount}`,
    );

    // Verify machine-readable artifacts return HTTP 200 under /Gearbox3D/docs/
    for (const rel of [
      "manifest.json",
      "guides.json",
      "api.json",
      "search-index.json",
      "llms.txt",
      "llms-full.txt",
    ]) {
      const fetchStatus = await docsPage.evaluate(async (file) => {
        const r = await fetch(file);
        const text = await r.text();
        return { status: r.status, len: text.length };
      }, rel);
      assert.equal(fetchStatus.status, 200, `Expected HTTP 200 for docs/${rel}`);
      assert.ok(fetchStatus.len > 50, `Expected non-empty docs/${rel}`);
    }

    // Search public API symbols via UI input + hook
    for (const sym of ["createHingeJoint", "setBuoyancy", "queryRadiusBatch"]) {
      const hits = await docsPage.evaluate(
        (q) => window.__gearboxDocsTest.search(q, "api"),
        sym,
      );
      assert.ok(hits.length > 0, `Expected API search hits for ${sym}`);
      assert.ok(
        hits[0].title.includes(sym),
        `Expected top hit for ${sym}, got ${hits[0].title}`,
      );
      assert.ok(
        hits[0].exampleHref && hits[0].exampleHref.includes("../examples/?scene="),
        `Expected working example link on ${sym}`,
      );
    }

    // Type into #docs-search, navigate to World.createHingeJoint, verify signature + source ref + working example link
    await docsPage.fill("#docs-search", "createHingeJoint");
    await docsPage.waitForSelector("#docs-search-results:not([hidden])");
    await docsPage.evaluate(() =>
      window.__gearboxDocsTest.openApi("World.createHingeJoint"),
    );
    const apiText = await docsPage.textContent("#docs-content");
    assert.ok(
      apiText && apiText.includes("createHingeJoint"),
      "Expected createHingeJoint signature in API view",
    );
    assert.ok(
      apiText && apiText.includes("typescript/src/world.ts#L"),
      "Expected typescript/src/world.ts source line reference",
    );
    const exampleHref = await docsPage.getAttribute(
      "[data-api-example-link]",
      "href",
    );
    assert.ok(
      exampleHref && exampleHref.startsWith("../examples/?scene="),
      `Expected relative working example href, got ${exampleHref}`,
    );

    // Click working example link from API reference and verify Examples opens cleanly
    await Promise.all([
      docsPage.waitForURL((u) => u.pathname.endsWith(`${basePath}/examples/`)),
      docsPage.click("[data-api-example-link]"),
    ]);
    await docsPage.waitForFunction(() => Boolean(window.__gearboxSiteTest), {
      timeout: 20000,
    });
    assert.ok(
      docsPage.url().includes(`${basePath}/examples/?scene=`),
      `Expected Examples route after clicking API working example, got ${docsPage.url()}`,
    );

    // Return to Docs and test Parameter-Driven Playground live slider + code update + zero-leak disposal
    await docsPage.goto(`${origin}${basePath}/docs/?playground=free-fall-bounce`);
    await docsPage.waitForFunction(
      () =>
        Boolean(window.__gearboxDocsTest) &&
        window.__gearboxDocsTest.getState().ready === true &&
        window.__gearboxDocsTest.getState().playgroundPresetId === "free-fall-bounce",
      { timeout: 20000 },
    );
    const beforePg = await docsPage.evaluate(() =>
      window.__gearboxDocsTest.stepPlayground(5),
    );
    assert.ok(beforePg.step >= 5);
    assert.ok(beforePg.code.includes("restitution: 0.95"));

    await docsPage.evaluate(() => {
      window.__gearboxDocsTest.setPlaygroundParam("restitution", 0.4);
      window.__gearboxDocsTest.setPlaygroundParam("hasKrb", false);
    });
    const afterPg = await docsPage.evaluate(() =>
      window.__gearboxDocsTest.stepPlayground(10),
    );
    assert.ok(afterPg.code.includes("restitution: 0.4"));
    assert.ok(afterPg.code.includes("world.setHasKrb(false)"));

    // Switch to buoyancy-float preset & verify zero horizontal overflow
    await docsPage.evaluate(() =>
      window.__gearboxDocsTest.openPlayground("buoyancy-float"),
    );
    const buoyStep = await docsPage.evaluate(() =>
      window.__gearboxDocsTest.stepPlayground(20),
    );
    assert.ok(Number.isFinite(buoyStep.readouts.submergedFraction));
    assert.ok(
      await docsPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Docs playground overflowed horizontally at 1440px",
    );

    // Zero-leak disposal (idempotent)
    const countsAfterDispose = await docsPage.evaluate(() => {
      window.__gearboxDocsTest.dispose();
      window.__gearboxDocsTest.dispose();
      return window.__gearboxDocsTest.getResourceCounts();
    });
    assert.deepEqual(countsAfterDispose, {
      geometries: 0,
      materials: 0,
      textures: 0,
      listeners: 0,
      observers: 0,
    });

    assert.deepEqual(errors, [], `Docs desktop errors: ${errors.join("; ")}`);
    assert.deepEqual(
      thirdPartyReqs,
      [],
      `Docs route must never fetch Rapier/Jolt: ${thirdPartyReqs.join(", ")}`,
    );
  } finally {
    await docsPage.close();
  }

  // 2. Mobile 390x900 Docs drawer + zero horizontal overflow across Guide, API & Playground
  const mobileDocs = await browser.newPage({ viewport: { width: 390, height: 900 } });
  try {
    const errors = attachErrorCollectors(mobileDocs);
    await mobileDocs.goto(`${origin}${basePath}/docs/`);
    await mobileDocs.waitForFunction(
      () =>
        Boolean(window.__gearboxDocsTest) &&
        window.__gearboxDocsTest.getState().ready === true,
      { timeout: 20000 },
    );

    await mobileDocs.click("#docs-toggle-nav");
    assert.equal(
      await mobileDocs.getAttribute("#docs-toggle-nav", "aria-expanded"),
      "true",
    );
    await mobileDocs.click("#docs-close-nav");
    assert.equal(
      await mobileDocs.getAttribute("#docs-toggle-nav", "aria-expanded"),
      "false",
    );
    assert.ok(
      await mobileDocs.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Docs Guide view overflowed horizontally at 390px",
    );

    await mobileDocs.evaluate(() => window.__gearboxDocsTest.openApi("World"));
    assert.ok(
      await mobileDocs.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Docs API view overflowed horizontally at 390px",
    );

    await mobileDocs.evaluate(() =>
      window.__gearboxDocsTest.openPlayground("spatial-raycast"),
    );
    assert.ok(
      await mobileDocs.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Docs Playground view overflowed horizontally at 390px",
    );
    await mobileDocs.evaluate(() => window.__gearboxDocsTest.dispose());
    assert.deepEqual(errors, [], `Mobile Docs errors: ${errors.join("; ")}`);
  } finally {
    await mobileDocs.close();
  }

  // 3. Benchmarks deep-link (?workload=spring-lattice)
  const benchPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(benchPage);
    await benchPage.goto(`${origin}${basePath}/benchmarks/?workload=spring-lattice`);
    await benchPage.waitForFunction(
      () => (document.querySelectorAll("#bench-cap-body tr").length || 0) >= 15,
    );
    const selectedFilter = await benchPage.inputValue("#bench-workload-filter");
    assert.equal(
      selectedFilter,
      "spring-lattice",
      `Expected ?workload=spring-lattice to pre-select filter, got ${selectedFilter}`,
    );
    assert.deepEqual(errors, []);
  } finally {
    await benchPage.close();
  }

  // 4. Launch both flagship demonstrations directly from Home (#flagships) into Examples
  for (const flagship of [
    { id: "marble-machine", bodyId: 10, sourceToken: "marbleMachineScenario" },
    { id: "cargo-harbour", bodyId: 10, sourceToken: "cargoHarbourScenario" },
  ]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      const errors = attachErrorCollectors(page);
      const thirdPartyReqs = [];
      page.on("request", (req) => {
        if (/rapier|jolt/i.test(req.url())) thirdPartyReqs.push(req.url());
      });

      await page.goto(`${origin}${basePath}/`);
      const launchSel = `[data-flagship-launch="${flagship.id}"]`;
      await page.waitForSelector(launchSel);

      await Promise.all([
        page.waitForURL((u) => u.pathname.endsWith(`${basePath}/examples/`)),
        page.click(launchSel),
      ]);
      await page.waitForFunction(
        (expectedId) =>
          Boolean(window.__gearboxSiteTest) &&
          window.__gearboxSiteTest.scenarioId === expectedId,
        flagship.id,
        { timeout: 25000 },
      );

      // Step flagship & inspect live body + offline embedded source
      const stepped = await page.evaluate((bid) => {
        const res = window.__gearboxSiteTest.stepTo(60);
        const body = window.__gearboxSiteTest.inspectBody?.(bid);
        return { step: res.step, hasBody: Boolean(body), measurements: res.measurements };
      }, flagship.bodyId);
      assert.equal(stepped.step, 60);
      assert.equal(stepped.hasBody, true, `Expected body ${flagship.bodyId} inspectable in ${flagship.id}`);

      // Verify offline embedded TypeScript source in Source tab
      await page.click('[data-tab="source"]');
      const sourceText = await page.textContent("#ex-tab-source");
      assert.ok(
        sourceText && sourceText.includes(flagship.sourceToken),
        `Expected offline embedded source for ${flagship.id} to contain ${flagship.sourceToken}`,
      );

      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `Flagship ${flagship.id} overflowed horizontally at 1440px`,
      );

      const disposedCounts = await page.evaluate(() => {
        window.__gearboxSiteTest.dispose();
        return window.__gearboxSiteTest.getResourceCounts();
      });
      assert.deepEqual(disposedCounts, {
        geometries: 0,
        materials: 0,
        textures: 0,
        listeners: 0,
        observers: 0,
      });

      assert.deepEqual(errors, [], `Flagship ${flagship.id} errors: ${errors.join("; ")}`);
      assert.deepEqual(
        thirdPartyReqs,
        [],
        `Flagship ${flagship.id} must not fetch Rapier/Jolt`,
      );
    } finally {
      await page.close();
    }
  }
}

module.exports = {
  runDocsAndFlagshipsChecks,
};
