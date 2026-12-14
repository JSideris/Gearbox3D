const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const BASE_ORIGIN = "http://127.0.0.1:8872";
const BASE_PATH = "/Gearbox3D";
const ROUTES = [
  { path: "/", route: "home" },
  { path: "/examples/", route: "examples" },
  { path: "/benchmarks/", route: "benchmarks" },
  { path: "/docs/", route: "docs" },
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function startEmbeddedServer(distSiteDir, port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", BASE_ORIGIN);
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (!pathname.startsWith(BASE_PATH)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      let rel = pathname.slice(BASE_PATH.length) || "/";
      if (rel.endsWith("/")) rel += "index.html";
      const filePath = path.resolve(distSiteDir, "." + rel);
      if (!filePath.startsWith(distSiteDir)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function runHeadlessReferenceSevenBox() {
  const headlessUrl = pathToFileURL(
    path.resolve(__dirname, "../dist/site-node/headless.mjs"),
  ).href;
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

function attachErrorCollectors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (!response.ok()) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

function assertCssBundleIntegrity(distSiteDir) {
  const stylePath = path.join(distSiteDir, "style.css");
  assert.ok(fs.existsSync(stylePath), "Expected bundled dist/site/style.css to exist");
  const css = fs.readFileSync(stylePath, "utf8");
  assert.ok(css.trim().length > 0, "Expected bundled dist/site/style.css to be non-empty");
  assert.equal(
    /@import\b/i.test(css),
    false,
    "Bundled dist/site/style.css must not contain unbundled @import directives",
  );

  const referencedAssets = new Set();
  const urlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;
  let match;
  while ((match = urlPattern.exec(css)) !== null) {
    const rawUrl = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!rawUrl || rawUrl.startsWith("data:")) continue;
    assert.equal(
      rawUrl.startsWith("/"),
      false,
      `Root-relative url() found in dist/site/style.css: ${rawUrl}`,
    );
    assert.equal(
      rawUrl.startsWith("../"),
      false,
      `Parent-relative url() found in dist/site/style.css: ${rawUrl}`,
    );
    const cleanTarget = rawUrl.split(/[?#]/)[0];
    const resolved = path.resolve(distSiteDir, cleanTarget);
    assert.ok(
      resolved.startsWith(distSiteDir + path.sep) && fs.existsSync(resolved),
      `Missing asset referenced by dist/site/style.css: ${rawUrl}`,
    );
    referencedAssets.add(cleanTarget);
  }

  for (const expectedAsset of [
    "inter-latin-400-normal.woff2",
    "inter-latin-600-normal.woff2",
    "inter-latin-700-normal.woff2",
    "inter-latin-800-normal.woff2",
    "jetbrains-mono-latin-500-normal.woff2",
    "zero.webp",
  ]) {
    assert.ok(
      referencedAssets.has(expectedAsset),
      `Expected dist/site/style.css to reference ${expectedAsset}`,
    );
  }
}

async function test() {
  let embeddedServer = null;
  let browser = null;
  let origin = BASE_ORIGIN;
  try {
    const distSite = path.resolve(__dirname, "../dist/site");
    assertCssBundleIntegrity(distSite);

    if (process.env.SMOKE_AUTO_SERVE === "1") {
      embeddedServer = await startEmbeddedServer(distSite, 0);
      const addr = embeddedServer.address();
      origin = `http://127.0.0.1:${addr.port}`;
    }

    const headlessRef = await runHeadlessReferenceSevenBox();
    assert.equal(
      headlessRef.summary.allInvariantsPassed,
      true,
      "Headless seven-box-stack reference invariants must pass",
    );

    browser = await chromium.launch({
      args: ["--enable-unsafe-swiftshader"],
    });
    // 1. Existing Home checks + all 4 routes at 1440px and 390px
    for (const width of [1440, 390]) {
      // Home route full interactive check
      const homePage = await browser.newPage({ viewport: { width, height: 900 } });
      const homeErrors = attachErrorCollectors(homePage);
      const homeRes = await homePage.goto(`${origin}${BASE_PATH}/`);
      assert.equal(homeRes.status(), 200);

      await homePage.waitForFunction(
        () => document.querySelector("#status")?.textContent !== "Loading",
      );
      await homePage.screenshot({
        path: "dist/preview-" + width + ".png",
        fullPage: true,
      });
      assert.deepEqual(homeErrors, []);
      assert.equal(await homePage.textContent("#status"), "Live");
      assert.equal(await homePage.textContent("#stats"), "27 bodies");
      assert.ok(
        await homePage.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `Home overflowed horizontally at width ${width}`,
      );
      assert.equal(
        await homePage.getAttribute('header nav a[data-route="home"]', "aria-current"),
        "page",
      );
      assert.match(
        await homePage.textContent("pre code"),
        /^import engine from "gearbox3d";/,
      );
      await homePage.click("#standalone");
      assert.equal(await homePage.getAttribute("#package", "href"), "gearbox3d.js");
      await homePage.click("#npm");
      assert.equal(
        await homePage.getAttribute("#package", "href"),
        "https://www.npmjs.com/package/gearbox3d",
      );
      await homePage.click("#pause");
      assert.equal(await homePage.textContent("#status"), "Paused");
      await homePage.click("#gravity");
      assert.equal(await homePage.getAttribute("#gravity", "aria-pressed"), "true");
      await homePage.click("#reset");
      assert.equal(
        await homePage.getAttribute("#gravity", "aria-pressed"),
        "false",
      );
      await homePage.locator(".cards button").nth(1).click();
      assert.equal(await homePage.textContent("#stats"), "36 bodies");
      await homePage.selectOption("select", { index: 2 });
      assert.equal(await homePage.textContent("#stats"), "45 bodies");
      await homePage.keyboard.press("Escape");
      assert.equal(await homePage.locator("#lab.big").count(), 0);
      assert.deepEqual(homeErrors, []);
      await homePage.close();

      // Verify remaining 3 routes (Examples, Benchmarks, Docs) at both 1440px and 390px
      for (const { path: routePath, route } of ROUTES.slice(1)) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = attachErrorCollectors(page);
        const res = await page.goto(`${origin}${BASE_PATH}${routePath}`);
        assert.equal(res.status(), 200, `Expected 200 for ${routePath}`);

        if (route === "examples") {
          await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));
        } else if (route === "benchmarks") {
          await page.waitForFunction(
            () => (document.querySelectorAll("#bench-cap-body tr").length || 0) >= 15,
          );
        }

        assert.equal(
          await page.getAttribute(
            `header nav a[data-route="${route}"]`,
            "aria-current",
          ),
          "page",
        );

        // Zero root-relative URLs in links/scripts/images
        const rootRelUrls = await page.evaluate(() => {
          const bad = [];
          for (const el of document.querySelectorAll("a[href], link[href], script[src], img[src]")) {
            const attr = el.getAttribute("href") || el.getAttribute("src") || "";
            if (attr.startsWith("/")) bad.push(attr);
          }
          return bad;
        });
        assert.deepEqual(rootRelUrls, [], `Root-relative URLs found on ${routePath}`);

        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          `Route ${routePath} overflowed horizontally at width ${width}`,
        );
        assert.deepEqual(errors, [], `Errors on ${routePath} @ ${width}px`);
        await page.close();
      }
    }

    // 2. Unknown ?scene= query fallback on /examples/
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = attachErrorCollectors(page);
      const res = await page.goto(
        `${origin}${BASE_PATH}/examples/?scene=nonexistent-demo`,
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
      await page.close();
    }

    // 3. Phase 1 Exit Check: Browser vs. Headless Parity on seven-box-stack (300 steps),
    //    mode switching without step reset, telemetry/CSV export, and zero-leak disposal
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = attachErrorCollectors(page);
      const res = await page.goto(
        `${origin}${BASE_PATH}/examples/?scene=seven-box-stack&preset=reference&seed=1`,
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
      await page.close();
    }

    // 4. Phase 2 E2E: Deep-link + offline embedded source, sidebar search/category,
    //    playback (+1/+10/+100, speed, randomize seed, reset), body inspector swap-and-pop + chart pin,
    //    live editing/tools, charts zoom + events log, fullscreen + Escape
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = attachErrorCollectors(page);
      const res = await page.goto(
        `${origin}${BASE_PATH}/examples/?scene=spinning-oblique-bounce&preset=reference&seed=1&mode=interactive&tab=source`,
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

      // Full 13-scenario catalogue switch & bounded GPU resources + zero-leak disposal
      const allIds = await page.evaluate(() =>
        window.__gearboxSiteTest.listScenarioIds(),
      );
      assert.equal(allIds.length, 13, "Expected all 13 scenarios registered");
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
        `Expected bounded geometries after cycling all 13 scenes, got ${JSON.stringify(finalRcBeforeDispose)}`,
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
      await page.close();
    }

    // 5. Mobile drawers & zero horizontal overflow at 390x900
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
      const errors = attachErrorCollectors(page);
      const res = await page.goto(
        `${origin}${BASE_PATH}/examples/?scene=interactive-sandbox`,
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
      await page.close();
    }

    console.log("All multi-route desktop/mobile Playwright smoke, parity & Phase 2 E2E tests PASSED!");
  } finally {
    if (browser) await browser.close();
    if (embeddedServer) {
      await new Promise((resolve) => embeddedServer.close(resolve));
    }
  }
}

test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
