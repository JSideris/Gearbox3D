const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("esbuild");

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
for (const route of ["examples", "benchmarks", "docs"]) {
  copy(`${route}/index.html`, `${route}/index.html`);
}

// Bundled fonts & third-party licenses
for (const font of ["inter", "jetbrains-mono"]) {
  const base = "node_modules/@fontsource/" + font;
  copy(base + "/LICENSE", font + "-LICENSE.txt");
  for (const weight of font === "inter" ? [400, 600, 700, 800] : [500]) {
    copy(base + "/files/" + font + "-latin-" + weight + "-normal.woff2");
  }
}
copy("node_modules/three/LICENSE", "three-LICENSE.txt");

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
    builtAt: new Date().toISOString(),
  };
}

// Build-time scenario TypeScript source embedding plugin (offline, zero runtime fetches)
const scenarioSourcesPlugin = {
  name: "gearbox-scenario-sources",
  setup(build) {
    build.onResolve({ filter: /^virtual:scenario-sources$/ }, () => ({
      path: "virtual:scenario-sources",
      namespace: "gearbox-sources",
    }));

    build.onLoad(
      { filter: /.*/, namespace: "gearbox-sources" },
      () => {
        const scenariosDir = path.join(siteDir, "src", "scenarios");
        const sources = {};
        if (fs.existsSync(scenariosDir)) {
          walkScenarioTsFiles(scenariosDir, scenariosDir, sources);
        }
        return {
          contents: `export const SCENARIO_SOURCES = ${JSON.stringify(sources)};\n`,
          loader: "js",
        };
      },
    );
  },
};

// Build-time metadata & artifact hash plugin (shared across browser & headless Node)
const buildMetadataPlugin = {
  name: "gearbox-build-metadata",
  setup(build) {
    const metadata = computeBuildMetadata();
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

async function runBuilds() {
  // Bundled stylesheet (inlines site/styles/*.css into dist/site/style.css)
  await build({
    absWorkingDir: siteDir,
    entryPoints: ["style.css"],
    outfile: path.join(outDir, "style.css"),
    bundle: true,
    minify: true,
    external: ["*.woff2", "*.webp"],
  });

  // Browser ESM bundles with code-splitting across Home, Examples, Benchmarks, Docs
  await build({
    absWorkingDir: siteDir,
    entryPoints: {
      home: "src/pages/home.ts",
      examples: "src/pages/examples.ts",
      benchmarks: "src/pages/benchmarks.ts",
      docs: "src/pages/docs.ts",
    },
    outdir: assetsDir,
    format: "esm",
    splitting: true,
    bundle: true,
    minify: true,
    sourcemap: true,
    target: "es2022",
    chunkNames: "chunks/[name]-[hash]",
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
    plugins: [scenarioSourcesPlugin, buildMetadataPlugin],
  });
}

runBuilds().catch((err) => {
  console.error(err);
  process.exit(1);
});
