const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function test() {
  const browser = await chromium.launch({
    args: ["--enable-unsafe-swiftshader"],
  });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => {
        if (!response.ok()) errors.push(response.url());
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      await page.goto("http://127.0.0.1:8872/Gearbox3D/");
      await page.waitForFunction(
        () => document.querySelector("#status").textContent !== "Loading",
      );
      await page.screenshot({
        path: "dist/preview-" + width + ".png",
        fullPage: true,
      });
      assert.deepEqual(errors, []);
      assert.equal(await page.textContent("#status"), "Live");
      assert.equal(await page.textContent("#stats"), "27 bodies");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.match(
        await page.textContent("pre code"),
        /^import engine from "gearbox3d";/,
      );
      await page.click("#standalone");
      assert.equal(await page.getAttribute("#package", "href"), "gearbox3d.js");
      await page.click("#npm");
      assert.equal(
        await page.getAttribute("#package", "href"),
        "https://www.npmjs.com/package/gearbox3d",
      );
      await page.click("#pause");
      assert.equal(await page.textContent("#status"), "Paused");
      await page.click("#gravity");
      assert.equal(await page.getAttribute("#gravity", "aria-pressed"), "true");
      await page.click("#reset");
      assert.equal(
        await page.getAttribute("#gravity", "aria-pressed"),
        "false",
      );
      await page.locator(".cards button").nth(1).click();
      assert.equal(await page.textContent("#stats"), "36 bodies");
      await page.selectOption("select", { index: 2 });
      assert.equal(await page.textContent("#stats"), "45 bodies");
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#lab.big").count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
