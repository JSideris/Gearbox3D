const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { attachErrorCollectors } = require("./harness.cjs");

async function runHeadlessReferenceSevenBox(headlessBundlePath) {
  const headlessUrl = pathToFileURL(headlessBundlePath).href;
  const mod = await import(headlessUrl);
  const { engine } = await mod.loadNodeEngine({ mode: "st" });
  const scenario = mod.getScenario("seven-box-stack");
  const runner = new mod.ScenarioRunner(engine, scenario, {
    presetId: "reference",
    seed: 1,
    telemetryConfig: { maxSamples: Infinity },
  });
  runner.init();
  const summary = runner.stepMany(300);
  const bodies = runner.getBodyStates();
  runner.dispose();
  return { summary, bodies };
}

async function runUnknownSceneFallbackCheck({ browser, origin, basePath }) {
  // 2. Unknown ?scene= query fallback on /examples/
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const res = await page.goto(
      `${origin}${basePath}/examples/?scene=nonexistent-demo`,
    );
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));
    const bannerHidden = await page.evaluate(
      () => document.querySelector("#ex-banner")?.hidden,
    );
    assert.equal(bannerHidden, false, "Expected fallback banner for unknown scene");
    const activeId = await page.evaluate(() => window.__gearboxSiteTest.scenarioId);
    assert.equal(activeId, "seven-box-stack");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function runPhase1ParityAndDisposalCheck({ browser, origin, basePath, headlessRef }) {
  // 3. Phase 1 Exit Check: Browser vs. Headless Parity on seven-box-stack (300 steps),
  //    mode switching without step reset, telemetry/CSV export, and zero-leak disposal
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const res = await page.goto(
      `${origin}${basePath}/examples/?scene=seven-box-stack&preset=reference&seed=1`,
    );
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));

    const browserResult = await page.evaluate(() =>
      window.__gearboxSiteTest.stepTo(300),
    );
    assert.equal(browserResult.step, 300);
    assert.ok(
      browserResult.invariants.length >= 4 &&
        browserResult.invariants.every((inv) => inv.passed),
      `Browser invariants failed: ${JSON.stringify(browserResult.invariants)}`,
    );

    // Compare key scalar measurements within 1e-5 (expected exact 0 match on ST WASM)
    const headM = headlessRef.summary.finalMeasurements;
    const browM = browserResult.measurements;
    let maxDiff = 0;
    for (const key of ["topY", "maxLateralDriftM", "topSpeedMps", "totalEnergyJ"]) {
      const diff = Math.abs(browM[key] - headM[key]);
      if (diff > maxDiff) maxDiff = diff;
      assert.ok(
        diff <= 1e-5,
        `Parity mismatch for ${key}: browser=${browM[key]}, headless=${headM[key]}, diff=${diff}`,
      );
    }

    // Compare per-box (x, y, z) across all 7 stack boxes
    const headById = new Map(headlessRef.bodies.map((b) => [b.id, b]));
    for (let id = 10; id <= 16; id++) {
      const hb = headById.get(id);
      const bb = browserResult.bodies.find((b) => b.id === id);
      assert.ok(hb && bb, `Missing box id ${id} in parity comparison`);
      for (const axis of ["x", "y", "z"]) {
        const d = Math.abs(bb[axis] - hb[axis]);
        if (d > maxDiff) maxDiff = d;
        assert.ok(
          d <= 1e-5,
          `Body ${id}.${axis} parity mismatch: browser=${bb[axis]}, headless=${hb[axis]}`,
        );
      }
    }
    console.log(
      `Browser vs. Headless parity PASSED (seven-box-stack @ step 300, maxDiff=${maxDiff})`,
    );

    // Mode switching without resetting step count
    for (const mode of ["showcase", "interactive", "debug", "showcase"]) {
      await page.click(`[data-mode="${mode}"]`);
      const info = await page.evaluate(() => ({
        mode: window.__gearboxSiteTest.getMode(),
        step: window.__gearboxSiteTest.getStep(),
      }));
      assert.equal(info.mode, mode);
      assert.equal(
        info.step,
        300,
        `Switching to mode ${mode} must not reset step count`,
      );
    }

    // Telemetry & CSV checks
    const telemetryInfo = await page.evaluate(() => ({
      summary: window.__gearboxSiteTest.getTelemetrySummary(),
      csv: window.__gearboxSiteTest.getCsv(),
    }));
    assert.ok(telemetryInfo.summary.sampleCount >= 300);
    assert.ok(telemetryInfo.summary.wasmHeapBytes > 0);
    assert.ok(telemetryInfo.summary.worldEstimatedBytes > 0);
    assert.ok(telemetryInfo.summary.renderMeanMs >= 0);
    const csvLines = telemetryInfo.csv.trim().split("\n");
    assert.ok(csvLines.length >= 301);
    assert.ok(
      csvLines[0].startsWith(
        "step,sim_time_s,physics_ms,render_ms,fps,wasm_heap_bytes,world_bytes,",
      ),
    );

    // Switch scenarios 3 times and assert bounded resources + zero leaks on dispose
    const countsBefore = await page.evaluate(() =>
      window.__gearboxSiteTest.getResourceCounts(),
    );
    for (const nextId of ["zero-gravity", "box-tower", "sphere-drop"]) {
      await page.evaluate((id) => window.__gearboxSiteTest.selectScenario(id), nextId);
    }
    const countsAfterSwitches = await page.evaluate(() =>
      window.__gearboxSiteTest.getResourceCounts(),
    );
    assert.ok(
      countsAfterSwitches.geometries <= countsBefore.geometries + 2,
      `Unexpected geometry leak across scenario switches: before=${JSON.stringify(countsBefore)}, after=${JSON.stringify(countsAfterSwitches)}`,
    );

    const countsAfterDispose = await page.evaluate(() => {
      window.__gearboxSiteTest.dispose();
      return window.__gearboxSiteTest.getResourceCounts();
    });
    assert.deepEqual(countsAfterDispose, {
      geometries: 0,
      materials: 0,
      textures: 0,
      listeners: 0,
      observers: 0,
    });

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function runPhase2WorkbenchAndCatalogueCheck({ browser, origin, basePath }) {
  // 4. Phase 2 E2E: Deep-link + offline embedded source, sidebar search/category,
  //    playback (+1/+10/+100, speed, randomize seed, reset), body inspector swap-and-pop + chart pin,
  //    live editing/tools, charts zoom + events log, fullscreen + Escape
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const res = await page.goto(
      `${origin}${basePath}/examples/?scene=spinning-oblique-bounce&preset=reference&seed=1&mode=interactive&tab=source`,
    );
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));

    // Verify deep-link applied and embedded TypeScript source visible offline
    const deepInfo = await page.evaluate(() => ({
      scenarioId: window.__gearboxSiteTest.scenarioId,
      presetId: window.__gearboxSiteTest.presetId,
      seed: window.__gearboxSiteTest.seed,
      mode: window.__gearboxSiteTest.getMode(),
      sourceVisible: !document.querySelector("#ex-tab-source")?.hidden,
      sourceText: document.querySelector("#ex-source-code")?.textContent || "",
    }));
    assert.equal(deepInfo.scenarioId, "spinning-oblique-bounce");
    assert.equal(deepInfo.presetId, "reference");
    assert.equal(deepInfo.seed, 1);
    assert.equal(deepInfo.mode, "interactive");
    assert.equal(deepInfo.sourceVisible, true);
    assert.match(deepInfo.sourceText, /spinningObliqueBounceScenario/);

    // Sidebar search & category filter -> select glider
    await page.click('.cat-pill[data-category="aerodynamics"]');
    await page.fill("#ex-search", "glider");
    await page.click('.scenario-item[data-scenario-id="glider"]');
    assert.equal(
      await page.evaluate(() => window.__gearboxSiteTest.scenarioId),
      "glider",
    );
    await page.fill("#ex-search", "");
    await page.click('.cat-pill[data-category="all"]');

    // Playback & step controls (+1, +10, +100, speed, randomize seed, reset)
    await page.click("#ex-reset");
    if ((await page.textContent("#ex-play"))?.trim() === "Pause") {
      await page.click("#ex-play");
    }
    const s0 = await page.evaluate(() => window.__gearboxSiteTest.getStep());
    await page.click("#ex-step1");
    assert.equal(await page.evaluate(() => window.__gearboxSiteTest.getStep()), s0 + 1);
    await page.click("#ex-step10");
    assert.equal(await page.evaluate(() => window.__gearboxSiteTest.getStep()), s0 + 11);
    await page.click("#ex-step100");
    assert.equal(await page.evaluate(() => window.__gearboxSiteTest.getStep()), s0 + 111);

    await page.selectOption("#ex-speed", "0.25");
    await page.selectOption("#ex-speed", "2");
    await page.selectOption("#ex-speed", "1");

    const seedBefore = await page.evaluate(() => window.__gearboxSiteTest.seed);
    await page.click("#ex-randomize-seed");
    const afterRand = await page.evaluate(() => ({
      seed: window.__gearboxSiteTest.seed,
      step: window.__gearboxSiteTest.getStep(),
    }));
    assert.notEqual(afterRand.seed, seedBefore, "Randomize Seed must change seed");
    assert.equal(afterRand.step, 0, "Randomize Seed must reset to step 0");

    // Body inspector, swap-and-pop removal, chart pinning & Timeline tab on interactive-sandbox
    await page.click('.scenario-item[data-scenario-id="interactive-sandbox"]');
    if ((await page.textContent("#ex-play"))?.trim() === "Pause") {
      await page.click("#ex-play");
    }
    await page.click("#ex-step10");
    await page.selectOption("#ex-body-select", "10");
    const slot10Before = await page.evaluate(
      () => window.__gearboxSiteTest.inspectBody(10)?.slotIndex,
    );
    assert.equal(typeof slot10Before, "number");
    assert.match(await page.textContent('[data-r="massKe"]'), /kg/);
    assert.match(await page.textContent('[data-r="inertia"]'), /\(/);

    // Pin y metric to chart
    await page.click('[data-pin-metric="y"]');
    await page.click('[data-tab="charts"]');
    const chartHasPinned = await page.evaluate(
      () => Boolean(document.querySelector('[data-series-key="body:10.y"]')),
    );
    assert.equal(chartHasPinned, true, "Pinned metric body:10.y must appear in Charts tab");

    // Zoom & reset zoom
    await page.click("#ex-chart-zoom-in");
    await page.click("#ex-chart-zoom-reset");

    // Remove body #10 via inspector -> verify removed notice + surviving #11 inspectable
    await page.click("#ex-insp-remove");
    assert.equal(
      await page.locator("#ex-body-removed").count(),
      1,
      "Removing selected body #10 must show removed notice",
    );
    await page.selectOption("#ex-body-select", "11");
    assert.equal(
      await page.evaluate(() => window.__gearboxSiteTest.inspectBody(11)?.stableId),
      11,
    );

    // Verify Timeline tab lists removeBody action
    await page.click('[data-tab="timeline"]');
    const timelineText = await page.textContent("#ex-timeline-body");
    assert.match(timelineText || "", /removeBody/);

    // Live editing & tools: Duplicate, Off-Center Impulse, Spawn, Gravity, Water, Camera Preset, Follow, Fullscreen
    await page.click("#ex-insp-duplicate");
    await page.click("#ex-insp-impulse");
    if ((await page.textContent("#ex-play"))?.trim() === "Pause") {
      await page.click("#ex-play");
    }
    await page.click("#ex-spawn-now");
    await page.click('[data-insp-tab="world"]');
    await page.fill("#ex-grav-y", "-4.5");
    await page.click("#ex-apply-gravity");
    await page.click("#ex-apply-water");

    await page.selectOption("#ex-camera-preset", { index: 1 });
    await page.click("#ex-follow");
    assert.equal(await page.getAttribute("#ex-follow", "aria-pressed"), "true");

    await page.click("#ex-fullscreen");
    assert.equal(await page.locator("#ex-workbench.is-fullscreen").count(), 1);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#ex-workbench.is-fullscreen").count(), 0);

    // Events tab records collision / sleep events
    await page.click("#ex-step10");
    await page.click('[data-tab="events"]');
    const eventsCount = await page.evaluate(
      () => window.__gearboxSiteTest.getEvents().length,
    );
    assert.ok(eventsCount > 0, "Expected physics events recorded in Events tab");

    // Full 32-scenario catalogue switch & bounded GPU resources + zero-leak disposal
    const allIds = await page.evaluate(() =>
      window.__gearboxSiteTest.listScenarioIds(),
    );
    assert.ok(
      allIds.length >= 34,
      `Expected >= 34 scenarios registered, got ${allIds.length}`,
    );
    const maxGeomsSeen = [];
    for (const id of allIds) {
      await page.evaluate((scId) => {
        window.__gearboxSiteTest.selectScenario(scId);
        window.__gearboxSiteTest.stepTo(10);
      }, id);
      const rc = await page.evaluate(() =>
        window.__gearboxSiteTest.getResourceCounts(),
      );
      maxGeomsSeen.push(rc.geometries);
    }
    // Return to seven-box-stack and assert geometries match baseline (no monotonic leak)
    await page.evaluate(() => window.__gearboxSiteTest.selectScenario("seven-box-stack"));
    const finalRcBeforeDispose = await page.evaluate(() =>
      window.__gearboxSiteTest.getResourceCounts(),
    );
    assert.ok(
      finalRcBeforeDispose.geometries <= 12,
      `Expected bounded geometries after cycling all 32 scenes, got ${JSON.stringify(finalRcBeforeDispose)}`,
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

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function runMobileDrawersCheck({ browser, origin, basePath }) {
  // 5. Mobile drawers & zero horizontal overflow at 390x900
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  try {
    const errors = attachErrorCollectors(page);
    const res = await page.goto(
      `${origin}${basePath}/examples/?scene=interactive-sandbox`,
    );
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));

    const assertNoOverflow = async (label) => {
      const ok = await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      );
      assert.ok(ok, `Mobile overflowed horizontally (${label})`);
    };

    await assertNoOverflow("initial");
    await page.click("#ex-toggle-sidebar");
    assert.equal(await page.locator("#ex-sidebar.is-open").count(), 1);
    await assertNoOverflow("sidebar-open");
    await page.click("#ex-close-sidebar");
    assert.equal(await page.locator("#ex-sidebar.is-open").count(), 0);

    await page.click("#ex-toggle-inspector");
    assert.equal(await page.locator("#ex-inspector.is-open").count(), 1);
    await assertNoOverflow("inspector-open");
    await page.click("#ex-close-inspector");
    assert.equal(await page.locator("#ex-inspector.is-open").count(), 0);
    await assertNoOverflow("drawers-closed");

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function runExamplesWorkbenchChecks(ctx) {
  await runUnknownSceneFallbackCheck(ctx);
  await runPhase1ParityAndDisposalCheck(ctx);
  await runPhase2WorkbenchAndCatalogueCheck(ctx);
  await runMobileDrawersCheck(ctx);
}

module.exports = {
  runHeadlessReferenceSevenBox,
  runExamplesWorkbenchChecks,
};
