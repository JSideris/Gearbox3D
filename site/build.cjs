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
          const files = fs
            .readdirSync(scenariosDir)
            .filter((f) => f.endsWith(".ts"))
            .sort();
          for (const file of files) {
            const absPath = path.join(scenariosDir, file);
            const relKey = `site/src/scenarios/${file}`;
            sources[relKey] = fs.readFileSync(absPath, "utf8");
          }
        }
        return {
          contents: `export const SCENARIO_SOURCES = ${JSON.stringify(sources)};\n`,
          loader: "js",
        };
      },
    );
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
    plugins: [scenarioSourcesPlugin],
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
    plugins: [scenarioSourcesPlugin],
  });
}

runBuilds().catch((err) => {
  console.error(err);
  process.exit(1);
});
