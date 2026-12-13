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

async function test() {
  let embeddedServer = null;
  let browser = null;
  let origin = BASE_ORIGIN;
  try {
    if (process.env.SMOKE_AUTO_SERVE === "1") {
      const distSite = path.resolve(__dirname, "../dist/site");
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

    console.log("All multi-route desktop/mobile Playwright smoke & parity tests PASSED!");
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
