const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { build, version: esbuildVersion } = require("esbuild");
const { generateDocsArtifacts } = require("./scripts/generate-docs.cjs");
const {
  generateResearchAndReleasesArtifacts,
} = require("./scripts/generate-research-and-releases.cjs");

const siteDir = __dirname;
const repoRoot = path.resolve(siteDir, "..");
const outDir = path.resolve(repoRoot, "dist/site");
const assetsDir = path.join(outDir, "assets");
const nodeOutDir = path.resolve(repoRoot, "dist/site-node");

process.chdir(siteDir);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });
fs.mkdirSync(nodeOutDir, { recursive: true });

function copy(from, to = path.basename(from)) {
  const dest = path.join(outDir, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(from, dest);
}

function copyPackageLicense(pkgDirRel, outName) {
  const candidates = [
    "LICENSE",
    "LICENSE.txt",
    "LICENSE.md",
    "LICENSE-APACHE",
    "LICENSE-MIT",
  ];
  for (const cand of candidates) {
    const abs = path.join(siteDir, pkgDirRel, cand);
    if (fs.existsSync(abs)) {
      copy(abs, outName);
      return;
    }
  }
  throw new Error(`No license file found in ${pkgDirRel} for ${outName}`);
}

// Root static assets & standalone WASM bundle (relative URLs from all routes)
for (const name of [
  "index.html",
  "mark.svg",
  "zero.webp",
  "tower.webp",
  "drop.webp",
  "../dist/standalone/gearbox3d.js",
]) {
  copy(name);
}

// Multi-route static HTML entrypoints (HTTP 200 under / and /Gearbox3D/)
for (const route of [
  "examples",
  "benchmarks",
  "compare",
  "docs",
  "research",
  "releases",
]) {
  copy(`${route}/index.html`, `${route}/index.html`);
}
copy("compare/runtime-host.html", "compare/runtime-host.html");

// Bundled fonts & third-party licenses
for (const font of ["inter", "jetbrains-mono"]) {
  const base = "node_modules/@fontsource/" + font;
  copy(base + "/LICENSE", font + "-LICENSE.txt");
  for (const weight of font === "inter" ? [400, 600, 700, 800] : [500]) {
    copy(base + "/files/" + font + "-latin-" + weight + "-normal.woff2");
  }
}
copy("node_modules/three/LICENSE", "three-LICENSE.txt");
copyPackageLicense(
  "node_modules/@dimforge/rapier3d-compat",
  "rapier-LICENSE.txt",
);
copyPackageLicense("node_modules/jolt-physics", "jolt-LICENSE.txt");
copyPackageLicense("node_modules/cannon-es", "cannon-es-LICENSE.txt");

function walkScenarioTsFiles(dir, baseDir, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkScenarioTsFiles(abs, baseDir, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      const relPosix = path.relative(baseDir, abs).split(path.sep).join("/");
      out[`site/src/scenarios/${relPosix}`] = fs.readFileSync(abs, "utf8");
    }
  }
}

function readGitCommitSafe(rootDir) {
  try {
    const dotGit = path.join(rootDir, ".git");
    if (!fs.existsSync(dotGit)) return "unknown";
    let gitDir = dotGit;
    const stat = fs.statSync(dotGit);
    if (stat.isFile()) {
      const text = fs.readFileSync(dotGit, "utf8").trim();
      const match = /^gitdir:\s*(.+)$/i.exec(text);
      if (!match) return "unknown";
      gitDir = path.resolve(rootDir, match[1].trim());
    }
    const headPath = path.join(gitDir, "HEAD");
    if (!fs.existsSync(headPath)) return "unknown";
    const headContent = fs.readFileSync(headPath, "utf8").trim();
    if (/^[0-9a-f]{7,40}$/i.test(headContent)) {
      return headContent;
    }
    const refMatch = /^ref:\s*(.+)$/i.exec(headContent);
    if (!refMatch) return "unknown";
    const refRel = refMatch[1].trim();

    // Direct ref in gitDir
    const directRef = path.join(gitDir, refRel);
    if (fs.existsSync(directRef)) {
      return fs.readFileSync(directRef, "utf8").trim() || "unknown";
    }

    // Common dir for git worktrees
    let commonDir = gitDir;
    const commonDirFile = path.join(gitDir, "commondir");
    if (fs.existsSync(commonDirFile)) {
      commonDir = path.resolve(
        gitDir,
        fs.readFileSync(commonDirFile, "utf8").trim(),
      );
    }
    const commonRef = path.join(commonDir, refRel);
    if (fs.existsSync(commonRef)) {
      return fs.readFileSync(commonRef, "utf8").trim() || "unknown";
    }
    const packedRefs = path.join(commonDir, "packed-refs");
    if (fs.existsSync(packedRefs)) {
      const lines = fs.readFileSync(packedRefs, "utf8").split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith("#") || line.startsWith("^")) continue;
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 2 && parts[1] === refRel) {
          return parts[0];
        }
      }
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

function sha256File(absPath) {
  try {
    if (!fs.existsSync(absPath)) return "missing";
    const buf = fs.readFileSync(absPath);
    return crypto.createHash("sha256").update(buf).digest("hex");
  } catch {
    return "missing";
  }
}

function readThirdPartyEngineMeta(packageName, entrypoint, assetRelPath) {
  const pkgDir = path.join(siteDir, "node_modules", packageName);
  let version = "unknown";
  let license = "unknown";
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"),
    );
    if (typeof pkg.version === "string") version = pkg.version;
    if (typeof pkg.license === "string") license = pkg.license;
  } catch {
    // fallback
  }
  return {
    packageName,
    version,
    license,
    entrypoint,
    bundleSha256: sha256File(path.join(pkgDir, assetRelPath)),
  };
}

function computeBuildMetadata() {
  let packageVersion = "0.0.0";
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
    );
    if (typeof pkg.version === "string") packageVersion = pkg.version;
  } catch {
    // fallback
  }
  const scalarStandalonePath = path.join(outDir, "gearbox3d-scalar.js");
  const scalarStandaloneSha256 = sha256File(scalarStandalonePath);
  return {
    packageVersion,
    gitCommit: readGitCommitSafe(repoRoot),
    wasmStSha256: sha256File(
      path.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm"),
    ),
    wasmMtSha256: sha256File(
      path.join(repoRoot, "dist/wasm/gearbox3d-module-mt.wasm"),
    ),
    standaloneSha256: sha256File(
      path.join(repoRoot, "dist/standalone/gearbox3d.js"),
    ),
    wasmScalarSha256: sha256File(
      path.join(repoRoot, "dist/wasm/gearbox3d-module-scalar.wasm"),
    ),
    scalarStandaloneSha256,
    scalarBundleAvailable: scalarStandaloneSha256 !== "missing",
    builtAt: new Date().toISOString(),
    toolchain: `emscripten+esbuild@${esbuildVersion}`,
    engines: {
      rapier3d: readThirdPartyEngineMeta(
        "@dimforge/rapier3d-compat",
        "@dimforge/rapier3d-compat",
        "dist/rapier.mjs",
      ),
      jolt: readThirdPartyEngineMeta(
        "jolt-physics",
        "jolt-physics/wasm-compat",
        "dist/jolt-physics.wasm-compat.js",
      ),
      "cannon-es": readThirdPartyEngineMeta(
        "cannon-es",
        "cannon-es",
        "dist/cannon-es.js",
      ),
    },
  };
}

async function buildScalarStandaloneIfAvailable() {
  const scalarJsPath = path.join(
    repoRoot,
    "dist/wasm/gearbox3d-module-scalar.js",
  );
  const scalarWasmPath = path.join(
    repoRoot,
    "dist/wasm/gearbox3d-module-scalar.wasm",
  );
  if (!fs.existsSync(scalarJsPath) || !fs.existsSync(scalarWasmPath)) {
    return false;
  }

  const scalarWasmBase64 = fs.readFileSync(scalarWasmPath).toString("base64");
  const scalarEntryPath = path.join(repoRoot, "typescript/src/cdn.ts");
  const scalarOutPath = path.join(outDir, "gearbox3d-scalar.js");

  const scalarGlueAliasPlugin = {
    name: "gearbox-scalar-glue-alias",
    setup(pluginBuild) {
      pluginBuild.onResolve(
        { filter: /gearbox3d-module-(st|mt)\.js$/ },
        () => ({ path: scalarJsPath }),
      );
    },
  };

  await build({
    absWorkingDir: repoRoot,
    entryPoints: [scalarEntryPath],
    outfile: scalarOutPath,
    bundle: true,
    format: "iife",
    globalName: "gearbox3dStandalone",
    platform: "browser",
    minify: true,
    sourcemap: true,
    external: ["module"],
    define: {
      __WASM_ST_BASE64__: JSON.stringify(scalarWasmBase64),
      __WASM_MT_PATCH_BASE64__: "undefined",
      "import.meta.url": "globalThis.location.href",
    },
    loader: {
      ".ts": "ts",
    },
    plugins: [scalarGlueAliasPlugin],
  });
  return true;
}

function emitBaselinesManifest(metadata) {
  const manifestSrcPath = path.join(siteDir, "baselines/manifest.json");
  const raw = JSON.parse(fs.readFileSync(manifestSrcPath, "utf8"));
  const baselinesOutDir = path.join(outDir, "baselines");
  fs.mkdirSync(baselinesOutDir, { recursive: true });

  // Optional pinned baseline bundle from site/baselines/pinned-baseline.js or env var
  const envBaseline = process.env.GEARBOX_BASELINE_BUNDLE?.trim();
  const localPinnedSrc = path.join(siteDir, "baselines/pinned-baseline.js");
  const pinnedDest = path.join(baselinesOutDir, "pinned-baseline.js");
  if (envBaseline) {
    const resolvedEnv = path.resolve(repoRoot, envBaseline);
    if (fs.existsSync(resolvedEnv)) {
      fs.copyFileSync(resolvedEnv, pinnedDest);
    }
  } else if (fs.existsSync(localPinnedSrc)) {
    fs.copyFileSync(localPinnedSrc, pinnedDest);
  }

  const entries = (raw.entries || []).map((entry) => {
    // Resolve bundleUrl relative to dist/site/compare/ (e.g. "../gearbox3d.js")
    const targetAbs = path.resolve(outDir, "compare", entry.bundleUrl);
    const exists =
      targetAbs.startsWith(outDir + path.sep) && fs.existsSync(targetAbs);
    const bundleSha256 = exists ? sha256File(targetAbs) : "missing";
    let wasmSha256 = "unknown";
    if (entry.id === "current-simd") {
      wasmSha256 = metadata.wasmStSha256;
    } else if (entry.id === "current-scalar") {
      wasmSha256 = metadata.wasmScalarSha256;
    } else if (exists) {
      wasmSha256 = bundleSha256;
    }
    return {
      ...entry,
      available: exists,
      bundleSha256,
      wasmSha256,
      unavailableReason: exists
        ? undefined
        : entry.unavailableReason || "Bundle artifact not present in dist/site.",
    };
  });

  const manifestOut = {
    schemaVersion: raw.schemaVersion ?? 1,
    generatedAt: metadata.builtAt,
    gitCommit: metadata.gitCommit,
    packageVersion: metadata.packageVersion,
    entries,
  };
  fs.writeFileSync(
    path.join(baselinesOutDir, "manifest.json"),
    JSON.stringify(manifestOut, null, 2) + "\n",
    "utf8",
  );
}

// Build-time scenario TypeScript source embedding plugin (offline, zero runtime fetches)
const scenarioSourcesPlugin = {
  name: "gearbox-scenario-sources",
  setup(build) {
    build.onResolve({ filter: /^virtual:scenario-sources$/ }, () => ({
      path: "virtual:scenario-sources",
      namespace: "gearbox-sources",
    }));

    build.onLoad({ filter: /.*/, namespace: "gearbox-sources" }, () => {
      const scenariosDir = path.join(siteDir, "src", "scenarios");
      const sources = {};
      if (fs.existsSync(scenariosDir)) {
        walkScenarioTsFiles(scenariosDir, scenariosDir, sources);
      }
      return {
        contents: `export const SCENARIO_SOURCES = ${JSON.stringify(sources)};\n`,
        loader: "js",
      };
    });
  },
};

// Build-time metadata & artifact hash plugin (shared across browser & headless Node)
function createBuildMetadataPlugin(metadata) {
  return {
    name: "gearbox-build-metadata",
    setup(build) {
      build.onResolve({ filter: /^virtual:build-metadata$/ }, () => ({
        path: "virtual:build-metadata",
        namespace: "gearbox-metadata",
      }));
      build.onLoad({ filter: /.*/, namespace: "gearbox-metadata" }, () => ({
        contents: `export const BUILD_METADATA = ${JSON.stringify(metadata)};\n`,
        loader: "js",
      }));
    },
  };
}

// Node-only externalization for third-party WASM compat modules so dist/site-node/headless.mjs
// stays fast to load and resolves them lazily from site/node_modules regardless of CWD.
const nodeThirdPartyResolvePlugin = {
  name: "gearbox-node-third-party-resolve",
  setup(build) {
    const map = {
      "@dimforge/rapier3d-compat":
        "../../site/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs",
      "jolt-physics/wasm-compat":
        "../../site/node_modules/jolt-physics/dist/jolt-physics.wasm-compat.js",
      "cannon-es":
        "../../site/node_modules/cannon-es/dist/cannon-es.js",
    };
    build.onResolve(
      { filter: /^(@dimforge\/rapier3d-compat|jolt-physics\/wasm-compat|cannon-es)$/ },
      (args) => ({
        path: map[args.path],
        external: true,
      }),
    );
  },
};

async function runBuilds() {
  // Optional diagnostic scalar WASM standalone bundle (must run before metadata hashing)
  await buildScalarStandaloneIfAvailable();

  const metadata = computeBuildMetadata();
  emitBaselinesManifest(metadata);
  const buildMetadataPlugin = createBuildMetadataPlugin(metadata);

  // Bundled stylesheet (inlines site/styles/*.css into dist/site/style.css)
  await build({
    absWorkingDir: siteDir,
    entryPoints: ["style.css"],
    outfile: path.join(outDir, "style.css"),
    bundle: true,
    minify: true,
    external: ["*.woff2", "*.webp"],
  });

  // Browser ESM bundles with code-splitting across Home, Examples, Benchmarks, Compare, Docs
  await build({
    absWorkingDir: siteDir,
    entryPoints: {
      home: "src/pages/home.ts",
      examples: "src/pages/examples.ts",
      benchmarks: "src/pages/benchmarks.ts",
      compare: "src/pages/compare.ts",
      "compare-runtime": "src/pages/compare-runtime.ts",
      docs: "src/pages/docs.ts",
      research: "src/pages/research.ts",
      releases: "src/pages/releases.ts",
    },
    outdir: assetsDir,
    format: "esm",
    splitting: true,
    bundle: true,
    minify: true,
    sourcemap: true,
    target: "es2022",
    chunkNames: "chunks/[name]-[hash]",
    external: ["node:module", "node:fs", "node:path", "node:url", "node:crypto"],
    plugins: [scenarioSourcesPlugin, buildMetadataPlugin],
  });

  // Node headless bundle compiled from the exact same TypeScript sources
  await build({
    absWorkingDir: siteDir,
    entryPoints: ["src/runner/headless-entry.ts"],
    outfile: path.join(nodeOutDir, "headless.mjs"),
    platform: "node",
    format: "esm",
    bundle: true,
    sourcemap: true,
    target: "node22",
    plugins: [
      scenarioSourcesPlugin,
      buildMetadataPlugin,
      nodeThirdPartyResolvePlugin,
    ],
  });

  // Dedicated Phase 7 Node studies bundle (keeps dist/site-node/headless.mjs at exact 74 exports)
  await build({
    absWorkingDir: siteDir,
    entryPoints: ["src/studies/headless-studies-entry.ts"],
    outfile: path.join(nodeOutDir, "studies.mjs"),
    platform: "node",
    format: "esm",
    bundle: true,
    sourcemap: true,
    target: "node22",
    plugins: [
      scenarioSourcesPlugin,
      buildMetadataPlugin,
      nodeThirdPartyResolvePlugin,
    ],
  });

  // Generate compiled Markdown guides, TypeScript API reference, search index & llms.txt
  // Runs after dist/site-node/headless.mjs so SCENARIO_REGISTRY & BENCHMARK_WORKLOADS
  // are imported directly as the single source of truth.
  await generateDocsArtifacts({
    repoRoot,
    outDir,
    nodeOutDir,
    metadata,
  });

  // Generate Phase 7 studies dataset copies, measured home findings, research articles & releases manifest
  generateResearchAndReleasesArtifacts({
    repoRoot,
    siteDir,
    outDir,
    nodeOutDir,
    metadata,
  });
}

runBuilds().catch((err) => {
  console.error(err);
  process.exit(1);
});
