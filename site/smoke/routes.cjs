const assert = require("node:assert/strict");
const { ROUTES, attachErrorCollectors } = require("./harness.cjs");

async function runRouteSmokeChecks({ browser, origin, basePath }) {
  // 1. Existing Home checks + all 4 routes at 1440px and 390px
  for (const width of [1440, 390]) {
    // Home route full interactive check
    const homePage = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      const homeErrors = attachErrorCollectors(homePage);
      const homeThirdPartyReqs = [];
      homePage.on("request", (req) => {
        if (/rapier|jolt|cannon/i.test(req.url())) homeThirdPartyReqs.push(req.url());
      });
      const homeRes = await homePage.goto(`${origin}${basePath}/`);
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
    } finally {
      await homePage.close();
    }

    // Verify remaining 4 routes (Examples, Benchmarks, Compare, Docs) at both 1440px and 390px
    for (const { path: routePath, route } of ROUTES.slice(1)) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      try {
        const errors = attachErrorCollectors(page);
        const thirdPartyReqs = [];
        page.on("request", (req) => {
          if (/rapier|jolt|cannon/i.test(req.url())) thirdPartyReqs.push(req.url());
        });
        const res = await page.goto(`${origin}${basePath}${routePath}`);
        assert.equal(res.status(), 200, `Expected 200 for ${routePath}`);

        if (route === "examples") {
          await page.waitForFunction(() => Boolean(window.__gearboxSiteTest));
        } else if (route === "benchmarks") {
          await page.waitForFunction(
            () => (document.querySelectorAll("#bench-cap-body tr").length || 0) >= 15,
          );
        } else if (route === "compare") {
          await page.waitForFunction(
            () =>
              Boolean(window.__gearboxCompareTest) &&
              window.__gearboxCompareTest.getState().ready === true,
            { timeout: 25000 },
          );
        } else if (route === "research") {
          await page.waitForFunction(
            () =>
              Boolean(window.__gearboxResearchTest) &&
              window.__gearboxResearchTest.getState().ready === true,
          );
        } else if (route === "releases") {
          await page.waitForFunction(
            () =>
              Boolean(window.__gearboxReleasesTest) &&
              window.__gearboxReleasesTest.getState().ready === true,
          );
        }

        assert.equal(
          await page.getAttribute(
            `header nav a[data-route="${route}"]`,
            "aria-current",
          ),
          "page",
        );

        // Zero root-relative URLs in links/scripts/images/iframes
        const rootRelUrls = await page.evaluate(() => {
          const bad = [];
          for (const el of document.querySelectorAll("a[href], link[href], script[src], img[src], iframe[src]")) {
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
      } finally {
        await page.close();
      }
    }
  }
}

module.exports = {
  runRouteSmokeChecks,
};
