const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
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

function assertPhase4BuildIsolation(distSiteDir) {
  for (const lic of ["rapier-LICENSE.txt", "jolt-LICENSE.txt"]) {
    const licPath = path.join(distSiteDir, lic);
    assert.ok(fs.existsSync(licPath), `Expected license artifact dist/site/${lic}`);
    assert.ok(
      fs.readFileSync(licPath, "utf8").trim().length > 100,
      `Expected non-empty license artifact dist/site/${lic}`,
    );
  }

  const chunksDir = path.join(distSiteDir, "assets", "chunks");
  assert.ok(fs.existsSync(chunksDir), "Expected dist/site/assets/chunks/ directory");
  const chunkFiles = fs.readdirSync(chunksDir).filter((f) => f.endsWith(".js"));
  assert.ok(
    chunkFiles.some((f) => /rapier/i.test(f)),
    `Expected lazy Rapier chunk under dist/site/assets/chunks/, found: ${chunkFiles.join(", ")}`,
  );
  assert.ok(
    chunkFiles.some((f) => /jolt/i.test(f)),
    `Expected lazy Jolt chunk under dist/site/assets/chunks/, found: ${chunkFiles.join(", ")}`,
  );

  for (const entry of ["home.js", "examples.js", "docs.js"]) {
    const content = fs.readFileSync(
      path.join(distSiteDir, "assets", entry),
      "utf8",
    );
    assert.equal(
      /rapier|jolt/i.test(content),
      false,
      `Bundle ${entry} must never reference Rapier or Jolt chunks`,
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
    assertPhase4BuildIsolation(distSite);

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
      const homeThirdPartyReqs = [];
      homePage.on("request", (req) => {
        if (/rapier|jolt/i.test(req.url())) homeThirdPartyReqs.push(req.url());
      });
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
      assert.deepEqual(
        homeThirdPartyReqs,
        [],
        `Home route must never fetch Rapier/Jolt chunks: ${homeThirdPartyReqs.join(", ")}`,
      );
      await homePage.close();

      // Verify remaining 3 routes (Examples, Benchmarks, Docs) at both 1440px and 390px
      for (const { path: routePath, route } of ROUTES.slice(1)) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = attachErrorCollectors(page);
        const thirdPartyReqs = [];
        page.on("request", (req) => {
          if (/rapier|jolt/i.test(req.url())) thirdPartyReqs.push(req.url());
        });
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
        assert.deepEqual(
          thirdPartyReqs,
          [],
          `Route ${routePath} @ ${width}px must not eagerly load Rapier/Jolt chunks: ${thirdPartyReqs.join(", ")}`,
        );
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

      // Full 32-scenario catalogue switch & bounded GPU resources + zero-leak disposal
      const allIds = await page.evaluate(() =>
        window.__gearboxSiteTest.listScenarioIds(),
      );
      assert.equal(allIds.length, 32, `Expected all 32 scenarios registered, got ${allIds.length}`);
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

    // 6. Phase 3 Exit Check: Controlled failure -> pause on first failure -> visual rewind & replay
    //    -> opt-in diagnostic overlays -> export compact ?repro= URL & ReproReportV1 JSON
    //    -> exact reproduction in fresh browser page AND headless Node CLI + warning/non-repro checks
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = attachErrorCollectors(page);
      const res = await page.goto(
        `${origin}${BASE_PATH}/examples/?scene=seven-box-stack&preset=reference&seed=1`,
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
      const exported = await page.evaluate(() => ({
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
      await page.close();

      // Fresh browser page at exported compact ?repro=... URL reproduces exact same failure!
      const freshPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
      await freshPage.close();

      // Reproduce the exact browser-exported ReproReportV1 JSON in headless Node CLI!
      const sandboxDir = path.resolve(__dirname, "../.decomposer/sandbox");
      fs.mkdirSync(sandboxDir, { recursive: true });
      const reproFile = path.join(sandboxDir, "smoke-browser-repro.json");
      fs.writeFileSync(reproFile, JSON.stringify(exported.report, null, 2), "utf8");
      try {
        const cli = spawnSync(
          process.execPath,
          [path.resolve(__dirname, "run-scenario.mjs"), "--repro", reproFile],
          { cwd: path.resolve(__dirname, ".."), encoding: "utf8" },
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

    // 7. Phase 4 Exit Check: 3-Engine Capability Matrix, License Links, Lazy Load,
    //    12-Benchmark Suite Execution, Disclosed Settings Inspector, Failure/Unsupported Exclusion,
    //    Raw JSON/CSV Exports & Synchronized Visual Comparison with Zero-Leak Disposal
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = attachErrorCollectors(page);
      const eagerThirdParty = [];
      let suiteStarted = false;
      page.on("request", (req) => {
        if (!suiteStarted && /rapier|jolt/i.test(req.url())) {
          eagerThirdParty.push(req.url());
        }
      });

      const res = await page.goto(`${origin}${BASE_PATH}/benchmarks/`);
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
      assert.deepEqual(capInfo.engines, ["gearbox3d", "rapier3d", "jolt"]);
      assert.ok(capInfo.licenseHrefs.includes("../rapier-LICENSE.txt"));
      assert.ok(capInfo.licenseHrefs.includes("../jolt-LICENSE.txt"));

      // Confirm both static license files resolve HTTP 200 under /Gearbox3D/
      for (const lic of ["rapier-LICENSE.txt", "jolt-LICENSE.txt"]) {
        const licRes = await page.request.get(`${origin}${BASE_PATH}/${lic}`);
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
      await page.close();
    }

    console.log("All multi-route desktop/mobile Playwright smoke, parity, Phase 2, Phase 3 & Phase 4 E2E tests PASSED!");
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
