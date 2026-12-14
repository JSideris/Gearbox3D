const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const BASE_ORIGIN = "http://127.0.0.1:8872";
const BASE_PATH = "/Gearbox3D";
const ROUTES = [
  { path: "/", route: "home" },
  { path: "/examples/", route: "examples" },
  { path: "/benchmarks/", route: "benchmarks" },
  { path: "/compare/", route: "compare" },
  { path: "/docs/", route: "docs" },
  { path: "/research/", route: "research" },
  { path: "/releases/", route: "releases" },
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
  ".csv": "text/csv; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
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
  for (const lic of [
    "rapier-LICENSE.txt",
    "jolt-LICENSE.txt",
    "cannon-es-LICENSE.txt",
  ]) {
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
  assert.ok(
    chunkFiles.some((f) => /cannon/i.test(f)),
    `Expected lazy Cannon-es chunk under dist/site/assets/chunks/, found: ${chunkFiles.join(", ")}`,
  );

  for (const entry of [
    "home.js",
    "examples.js",
    "docs.js",
    "compare.js",
    "compare-runtime.js",
    "research.js",
    "releases.js",
  ]) {
    const content = fs.readFileSync(
      path.join(distSiteDir, "assets", entry),
      "utf8",
    );
    assert.equal(
      /rapier|jolt|cannon/i.test(content),
      false,
      `Bundle ${entry} must never reference Rapier, Jolt, or Cannon-es chunks`,
    );
  }
}

function assertPhase5BuildArtifacts(distSiteDir) {
  for (const rel of [
    "compare/index.html",
    "compare/runtime-host.html",
    "baselines/manifest.json",
    "gearbox3d-scalar.js",
    "assets/compare.js",
    "assets/compare-runtime.js",
  ]) {
    const abs = path.join(distSiteDir, rel);
    assert.ok(fs.existsSync(abs), `Expected Phase 5 build artifact dist/site/${rel}`);
  }

  const hostHtml = fs.readFileSync(
    path.join(distSiteDir, "compare/runtime-host.html"),
    "utf8",
  );
  assert.equal(
    /(?:src|href)=["']\//.test(hostHtml),
    false,
    "compare/runtime-host.html must not contain root-relative URLs",
  );

  const manifest = JSON.parse(
    fs.readFileSync(path.join(distSiteDir, "baselines/manifest.json"), "utf8"),
  );
  assert.ok(Array.isArray(manifest.entries) && manifest.entries.length >= 3);
  const simdEntry = manifest.entries.find((e) => e.id === "current-simd");
  const scalarEntry = manifest.entries.find((e) => e.id === "current-scalar");
  assert.ok(simdEntry?.available, "Expected current-simd entry available in baselines/manifest.json");
  assert.ok(scalarEntry?.available, "Expected current-scalar entry available in baselines/manifest.json");
  assert.notEqual(
    simdEntry.wasmSha256,
    scalarEntry.wasmSha256,
    "Expected distinct SIMD and Scalar WASM SHA-256 hashes in baselines/manifest.json",
  );
}

function assertPhase6BuildArtifacts(distSiteDir) {
  for (const rel of [
    "docs/index.html",
    "docs/manifest.json",
    "docs/guides.json",
    "docs/api.json",
    "docs/search-index.json",
    "docs/llms.txt",
    "docs/llms-full.txt",
    "assets/docs.js",
  ]) {
    const abs = path.join(distSiteDir, rel);
    assert.ok(fs.existsSync(abs), `Expected Phase 6 build artifact dist/site/${rel}`);
    assert.ok(
      fs.statSync(abs).size > 0,
      `Expected non-empty Phase 6 build artifact dist/site/${rel}`,
    );
  }

  const manifest = JSON.parse(
    fs.readFileSync(path.join(distSiteDir, "docs/manifest.json"), "utf8"),
  );
  assert.equal(manifest.guides.length, 25, "Expected 25 guides in docs/manifest.json");
  assert.ok(manifest.scenarioCount >= 34, "Expected >= 34 scenarios in docs/manifest.json");
  assert.ok(manifest.apiSymbolCount >= 100, "Expected generated API symbols in docs/manifest.json");

  const docsHtml = fs.readFileSync(path.join(distSiteDir, "docs/index.html"), "utf8");
  assert.equal(
    /(?:src|href)=["']\//.test(docsHtml),
    false,
    "docs/index.html must not contain root-relative URLs",
  );
}

function assertPhase7BuildArtifacts(distSiteDir) {
  for (const rel of [
    "research/index.html",
    "research/manifest.json",
    "research/articles.json",
    "releases/index.html",
    "releases/manifest.json",
    "data/home-findings.json",
    "data/studies/reference-dataset.json",
    "data/studies/reference-dataset.csv",
    "assets/research.js",
    "assets/releases.js",
    "cannon-es-LICENSE.txt",
  ]) {
    const abs = path.join(distSiteDir, rel);
    assert.ok(fs.existsSync(abs), `Expected Phase 7 build artifact dist/site/${rel}`);
    assert.ok(
      fs.statSync(abs).size > 0,
      `Expected non-empty Phase 7 build artifact dist/site/${rel}`,
    );
  }

  for (const htmlRel of ["research/index.html", "releases/index.html"]) {
    const html = fs.readFileSync(path.join(distSiteDir, htmlRel), "utf8");
    assert.equal(
      /(?:src|href)=["']\//.test(html),
      false,
      `${htmlRel} must not contain root-relative URLs`,
    );
  }

  const researchManifest = JSON.parse(
    fs.readFileSync(path.join(distSiteDir, "research/manifest.json"), "utf8"),
  );
  assert.equal(researchManifest.articleCount, 6, "Expected 6 research articles");

  const homeFindings = JSON.parse(
    fs.readFileSync(path.join(distSiteDir, "data/home-findings.json"), "utf8"),
  );
  assert.ok(homeFindings.claims.length >= 4, "Expected measured home findings");
}

module.exports = {
  BASE_ORIGIN,
  BASE_PATH,
  ROUTES,
  MIME_TYPES,
  startEmbeddedServer,
  attachErrorCollectors,
  assertCssBundleIntegrity,
  assertPhase4BuildIsolation,
  assertPhase5BuildArtifacts,
  assertPhase6BuildArtifacts,
  assertPhase7BuildArtifacts,
};
