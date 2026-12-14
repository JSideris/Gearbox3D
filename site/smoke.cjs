const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const {
  BASE_ORIGIN,
  BASE_PATH,
  startEmbeddedServer,
  assertCssBundleIntegrity,
  assertPhase4BuildIsolation,
  assertPhase5BuildArtifacts,
  assertPhase6BuildArtifacts,
  assertPhase7BuildArtifacts,
} = require("./smoke/harness.cjs");
const { runRouteSmokeChecks } = require("./smoke/routes.cjs");
const {
  runHeadlessReferenceSevenBox,
  runExamplesWorkbenchChecks,
} = require("./smoke/examples-workbench.cjs");
const { runReproDiagnosticsChecks } = require("./smoke/repro-diagnostics.cjs");
const { runBenchmarksChecks } = require("./smoke/benchmarks.cjs");
const { runCompareAndSweepChecks } = require("./smoke/compare-and-sweeps.cjs");
const { runDocsAndFlagshipsChecks } = require("./smoke/docs-and-flagships.cjs");
const { runPhase7Checks } = require("./smoke/phase7-studies-research-releases.cjs");

const siteDir = __dirname;
const repoRoot = path.resolve(siteDir, "..");
const paths = {
  siteDir,
  repoRoot,
  distSiteDir: path.resolve(repoRoot, "dist/site"),
  headlessBundlePath: path.resolve(repoRoot, "dist/site-node/headless.mjs"),
  runScenarioScriptPath: path.resolve(siteDir, "run-scenario.mjs"),
  sandboxDir: path.resolve(repoRoot, ".decomposer/sandbox"),
};

async function runSmoke() {
  let embeddedServer = null;
  let browser = null;
  let origin = BASE_ORIGIN;
  try {
    assertCssBundleIntegrity(paths.distSiteDir);
    assertPhase4BuildIsolation(paths.distSiteDir);
    assertPhase5BuildArtifacts(paths.distSiteDir);
    assertPhase6BuildArtifacts(paths.distSiteDir);
    assertPhase7BuildArtifacts(paths.distSiteDir);

    if (process.env.SMOKE_AUTO_SERVE === "1") {
      embeddedServer = await startEmbeddedServer(paths.distSiteDir, 0);
      const addr = embeddedServer.address();
      origin = `http://127.0.0.1:${addr.port}`;
    }

    const headlessRef = await runHeadlessReferenceSevenBox(
      paths.headlessBundlePath,
    );
    assert.equal(
      headlessRef.summary.allInvariantsPassed,
      true,
      "Headless seven-box-stack reference invariants must pass",
    );

    browser = await chromium.launch({
      args: ["--enable-unsafe-swiftshader"],
    });

    await runRouteSmokeChecks({ browser, origin, basePath: BASE_PATH });
    await runExamplesWorkbenchChecks({
      browser,
      origin,
      basePath: BASE_PATH,
      headlessRef,
    });
    await runReproDiagnosticsChecks({
      browser,
      origin,
      basePath: BASE_PATH,
      paths,
    });
    await runBenchmarksChecks({ browser, origin, basePath: BASE_PATH });
    await runCompareAndSweepChecks({
      browser,
      origin,
      basePath: BASE_PATH,
      paths,
    });
    await runDocsAndFlagshipsChecks({
      browser,
      origin,
      basePath: BASE_PATH,
    });
    await runPhase7Checks({
      browser,
      origin,
      basePath: BASE_PATH,
    });

    console.log(
      "All multi-route desktop/mobile Playwright smoke, parity, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6 & Phase 7 E2E tests PASSED!",
    );
  } finally {
    if (browser) await browser.close();
    if (embeddedServer) {
      await new Promise((resolve) => embeddedServer.close(resolve));
    }
  }
}

module.exports = {
  runSmoke,
};

if (require.main === module) {
  runSmoke().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
