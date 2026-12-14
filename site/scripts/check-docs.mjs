#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

function parseArgs(argv) {
  let outPath = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        return { error: "Missing path after --out" };
      }
      outPath = next;
      i++;
    } else if (arg === "--help" || arg === "-h") {
      return { help: true };
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
  }
  return { outPath };
}

function extractHrefsFromHtml(html) {
  const out = [];
  const re = /(?:href|src)=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push(m[1].replace(/&amp;/g, "&"));
  }
  return out;
}

function extractMarkdownLinks(md) {
  const stripped = md.replace(/```[\s\S]*?```/g, "");
  const out = [];
  const re = /\[[^\]]+\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    out.push(m[1].trim());
  }
  return out;
}

function validateSiteHref(href, contextLabel, ctx, failures) {
  if (!href || href.startsWith("#") || href.startsWith("mailto:")) return;
  if (/^https?:\/\//i.test(href)) return;
  if (href.startsWith("/")) {
    failures.push(`${contextLabel}: forbidden root-relative URL "${href}"`);
    return;
  }

  // Strip optional leading ../ or ./ or docs/ or index.html
  const [rawPath, rawHash] = href.split("#");
  const [pathOnly, queryStr] = rawPath.split("?");
  const params = new URLSearchParams(queryStr || "");

  if (params.has("doc")) {
    const slug = params.get("doc") || "";
    const guide = ctx.guideById.get(slug);
    if (!guide) {
      failures.push(`${contextLabel}: broken ?doc="${slug}" in "${href}"`);
      return;
    }
    if (rawHash) {
      const headingIds = ctx.headingIdsByGuide.get(slug) || new Set();
      if (!headingIds.has(rawHash)) {
        failures.push(
          `${contextLabel}: broken anchor "#${rawHash}" for guide "${slug}" in "${href}"`,
        );
      }
    }
    return;
  }

  if (params.has("api")) {
    const symId = params.get("api") || "";
    if (symId !== "index" && !ctx.validApiIds.has(symId)) {
      failures.push(`${contextLabel}: broken ?api="${symId}" in "${href}"`);
    }
    return;
  }

  if (pathOnly.includes("examples") && params.has("scene")) {
    const scId = params.get("scene") || "";
    const sc = ctx.scenarioById.get(scId);
    if (!sc) {
      failures.push(`${contextLabel}: unknown scenario "${scId}" in "${href}"`);
      return;
    }
    const preset = params.get("preset");
    if (preset && !sc.presets.some((p) => p.id === preset)) {
      failures.push(
        `${contextLabel}: unknown preset "${preset}" for scenario "${scId}" in "${href}"`,
      );
    }
    return;
  }

  if (pathOnly.includes("research") && params.has("article")) {
    const artId = params.get("article") || "";
    if (ctx.researchArticleIds && !ctx.researchArticleIds.has(artId)) {
      failures.push(
        `${contextLabel}: unknown research article "${artId}" in "${href}"`,
      );
    }
    return;
  }

  if (pathOnly.includes("releases")) {
    return;
  }

  if (pathOnly.includes("benchmarks") && params.has("workload")) {
    const wid = params.get("workload") || "";
    if (!ctx.validWorkloadIds.has(wid)) {
      failures.push(`${contextLabel}: unknown benchmark workload "${wid}" in "${href}"`);
    }
  }
}

async function loadPlaygroundDefaultSnippets(esbuild, tmpDir) {
  const presetsSrc = path.join(repoRoot, "site/src/docs/playground-presets.ts");
  const bundlePath = path.join(tmpDir, "playground-presets.mjs");
  await esbuild.build({
    entryPoints: [presetsSrc],
    outfile: bundlePath,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    logLevel: "silent",
  });
  const mod = await import(pathToFileURL(bundlePath).href);
  const snippets = [];
  for (const preset of mod.PLAYGROUND_PRESETS) {
    const defaults = mod.resolvePlaygroundParams(preset);
    snippets.push({
      id: `playground:${preset.id}`,
      source: `site/src/docs/playground-presets.ts#${preset.id}`,
      mode: "exec",
      code: preset.generateCode(defaults, "npm"),
    });
  }
  return snippets;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log("Usage: node site/scripts/check-docs.mjs [--out <report.json>]");
    process.exit(0);
  }
  if (parsed.error) {
    console.error(`Argument error: ${parsed.error}`);
    process.exit(2);
  }

  const distDocsDir = path.join(repoRoot, "dist/site/docs");
  const distJsPath = path.join(repoRoot, "dist/js/gearbox.js");
  const distDtsPath = path.join(repoRoot, "dist/js/gearbox.d.ts");
  const distWasmPath = path.join(repoRoot, "dist/wasm/gearbox3d-module-st.wasm");
  const headlessPath = path.join(repoRoot, "dist/site-node/headless.mjs");

  for (const reqPath of [
    distDocsDir,
    path.join(distDocsDir, "manifest.json"),
    path.join(distDocsDir, "guides.json"),
    path.join(distDocsDir, "api.json"),
    path.join(distDocsDir, "search-index.json"),
    path.join(distDocsDir, "llms.txt"),
    path.join(distDocsDir, "llms-full.txt"),
    distJsPath,
    distDtsPath,
    distWasmPath,
    headlessPath,
  ]) {
    if (!fs.existsSync(reqPath)) {
      console.error(`Missing required build artifact: ${reqPath}`);
      process.exit(2);
    }
  }

  const pkg = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
  );
  const expectedVersion = `v${pkg.version}`;

  const manifest = JSON.parse(
    fs.readFileSync(path.join(distDocsDir, "manifest.json"), "utf8"),
  );
  const guidesBundle = JSON.parse(
    fs.readFileSync(path.join(distDocsDir, "guides.json"), "utf8"),
  );
  const apiRef = JSON.parse(
    fs.readFileSync(path.join(distDocsDir, "api.json"), "utf8"),
  );
  const searchIndex = JSON.parse(
    fs.readFileSync(path.join(distDocsDir, "search-index.json"), "utf8"),
  );
  const llmsTxt = fs.readFileSync(path.join(distDocsDir, "llms.txt"), "utf8");
  const llmsFullTxt = fs.readFileSync(
    path.join(distDocsDir, "llms-full.txt"),
    "utf8",
  );

  const headlessMod = await import(pathToFileURL(headlessPath).href);
  const scenarioById = new Map(headlessMod.SCENARIO_REGISTRY);
  const validWorkloadIds = new Set(
    (headlessMod.BENCHMARK_WORKLOADS || []).map((w) => w.id),
  );
  const studiesBundlePath = path.join(repoRoot, "dist/site-node/studies.mjs");
  if (fs.existsSync(studiesBundlePath)) {
    const studiesMod = await import(pathToFileURL(studiesBundlePath).href);
    for (const w of studiesMod.ALL_BENCHMARK_WORKLOADS || []) {
      validWorkloadIds.add(w.id);
    }
  }
  const researchArticleIds = new Set();
  const researchArticlesJsonPath = path.join(
    repoRoot,
    "dist/site/research/articles.json",
  );
  if (fs.existsSync(researchArticlesJsonPath)) {
    const researchBundle = JSON.parse(
      fs.readFileSync(researchArticlesJsonPath, "utf8"),
    );
    for (const a of researchBundle.articles || []) {
      researchArticleIds.add(a.id);
    }
  }

  const guideById = new Map();
  const headingIdsByGuide = new Map();
  for (const g of guidesBundle.guides) {
    guideById.set(g.id, g);
    const ids = new Set();
    const hRe = /<h[1-4]\s+id="([^"]+)"/g;
    let hm;
    while ((hm = hRe.exec(g.html)) !== null) {
      ids.add(hm[1]);
    }
    headingIdsByGuide.set(g.id, ids);
  }

  const validApiIds = new Set();
  for (const s of apiRef.symbols) {
    validApiIds.add(s.id);
    if (Array.isArray(s.members)) {
      for (const m of s.members) validApiIds.add(m.id);
    }
  }

  const failures = [];
  const checks = {
    reconciliation: true,
    corpusAndSections: true,
    apiCoverage: true,
    linksAndAnchors: true,
    snippetTypecheck: true,
    snippetExecution: true,
    machineReadable: true,
  };

  // 1. Reconciliation Check
  const readmeText = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
  const roadmapText = fs.readFileSync(
    path.join(repoRoot, "docs/roadmap.md"),
    "utf8",
  );
  if (/wired as stubs/i.test(readmeText)) {
    checks.reconciliation = false;
    failures.push('README.md still contains outdated "wired as stubs" claim');
  }
  if (/currently provides \*\*Phase 0/i.test(roadmapText)) {
    checks.reconciliation = false;
    failures.push(
      'docs/roadmap.md still contains outdated "currently provides **Phase 0" claim',
    );
  }

  // 2. Corpus & Required Feature-Page Contract Check
  if (guidesBundle.guides.length !== 25) {
    checks.corpusAndSections = false;
    failures.push(
      `Expected 25 compiled guides in guides.json, got ${guidesBundle.guides.length}`,
    );
  }
  for (const g of guidesBundle.guides) {
    if (g.id === "roadmap") continue;
    const text = `${g.html} ${g.plainText}`;
    const required = [
      { label: "Defaults", re: /\bdefaults?\b/i },
      { label: "Units", re: /\bunits?\b/i },
      { label: "View Lifetimes / Lifecycle", re: /\b(view lifetimes?|lifecycle)\b/i },
      { label: "Common Mistakes", re: /common mistakes/i },
      { label: "Performance", re: /\bperformance\b/i },
    ];
    for (const r of required) {
      if (!r.re.test(text)) {
        checks.corpusAndSections = false;
        failures.push(`Guide "${g.id}" is missing required "${r.label}" section`);
      }
    }
    if (!Array.isArray(g.examples) || g.examples.length === 0) {
      checks.corpusAndSections = false;
      failures.push(`Guide "${g.id}" must include at least one live Example link`);
    }
  }

  // 3. API Reference Coverage Check
  const requiredClasses = [
    "Gearbox3D",
    "World",
    "Body",
    "Fixture",
    "BaseJoint",
    "HingeJoint",
    "BallSocketJoint",
    "DistanceJoint",
    "SpringJoint",
    "SliderJoint",
    "GearJoint",
    "ForceField",
    "BufferView",
    "RowView",
    "Gearbox3DDebugRenderer",
  ];
  const requiredConsts = [
    "SHAPES",
    "BODY_TYPES",
    "JOINT_TYPES",
    "QUERY_FLAGS",
    "FIXTURE_FLAGS",
    "EVENT_TYPES",
  ];
  for (const reqSym of [...requiredClasses, ...requiredConsts]) {
    if (!validApiIds.has(reqSym)) {
      checks.apiCoverage = false;
      failures.push(`API reference missing required symbol "${reqSym}"`);
    }
  }
  const lineCountCache = new Map();
  const checkSourceLoc = (sourceFile, line, label) => {
    const abs = path.join(repoRoot, sourceFile);
    if (!fs.existsSync(abs)) {
      checks.apiCoverage = false;
      failures.push(`${label}: source file does not exist: ${sourceFile}`);
      return;
    }
    let totalLines = lineCountCache.get(sourceFile);
    if (totalLines === undefined) {
      totalLines = fs.readFileSync(abs, "utf8").split(/\r?\n/).length;
      lineCountCache.set(sourceFile, totalLines);
    }
    if (line < 1 || line > totalLines) {
      checks.apiCoverage = false;
      failures.push(
        `${label}: line ${line} out of bounds for ${sourceFile} (${totalLines} lines)`,
      );
    }
  };
  for (const s of apiRef.symbols) {
    checkSourceLoc(s.sourceFile, s.line, `API ${s.id}`);
    for (const scId of s.relatedScenarios || []) {
      if (!scenarioById.has(scId)) {
        checks.apiCoverage = false;
        failures.push(`API ${s.id}: invalid relatedScenario "${scId}"`);
      }
    }
  }

  // 4. Link & Anchor Integrity + Zero Root-Relative URLs
  const linkCtx = {
    guideById,
    headingIdsByGuide,
    validApiIds,
    scenarioById,
    validWorkloadIds,
    researchArticleIds,
  };
  const linkFailuresBefore = failures.length;

  for (const htmlFile of [
    "dist/site/docs/index.html",
    "dist/site/index.html",
    "dist/site/research/index.html",
    "dist/site/releases/index.html",
  ]) {
    if (!fs.existsSync(path.join(repoRoot, htmlFile))) continue;
    const html = fs.readFileSync(path.join(repoRoot, htmlFile), "utf8");
    for (const href of extractHrefsFromHtml(html)) {
      validateSiteHref(href, htmlFile, linkCtx, failures);
    }
  }

  for (const g of guidesBundle.guides) {
    for (const href of extractHrefsFromHtml(g.html)) {
      validateSiteHref(href, `guide:${g.id}`, linkCtx, failures);
    }
    for (const ex of g.examples || []) {
      validateSiteHref(
        `../examples/?scene=${ex.id}&preset=reference&seed=1`,
        `guide:${g.id}:examples`,
        linkCtx,
        failures,
      );
    }
    for (const bm of g.benchmarks || []) {
      validateSiteHref(
        `../benchmarks/?workload=${bm.id}`,
        `guide:${g.id}:benchmarks`,
        linkCtx,
        failures,
      );
    }
    for (const apiSym of g.api || []) {
      validateSiteHref(`?api=${apiSym}`, `guide:${g.id}:api`, linkCtx, failures);
    }
  }

  for (const mf of manifest.machineReadableFiles || []) {
    validateSiteHref(mf.href, "manifest.json", linkCtx, failures);
  }
  for (const link of extractMarkdownLinks(llmsTxt)) {
    validateSiteHref(link, "llms.txt", linkCtx, failures);
  }
  for (const doc of searchIndex.documents || []) {
    validateSiteHref(doc.href, `search-index:${doc.id}`, linkCtx, failures);
    if (doc.exampleHref) {
      validateSiteHref(
        doc.exampleHref,
        `search-index:${doc.id}:example`,
        linkCtx,
        failures,
      );
    }
  }
  for (const [scId, sc] of scenarioById.entries()) {
    for (const dl of sc.docLinks || []) {
      validateSiteHref(dl.href, `scenario:${scId}:docLinks`, linkCtx, failures);
    }
  }

  // Verify repo-relative .md links in README.md and docs/**/*.md exist on disk
  const mdFiles = [
    "README.md",
    "docs/overview.md",
    "docs/architecture-pipeline.md",
    "docs/architecture-wasm-memory.md",
    "docs/roadmap.md",
    ...fs
      .readdirSync(path.join(repoRoot, "docs/guides"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => `docs/guides/${f}`),
  ];
  for (const relMd of mdFiles) {
    const raw = fs.readFileSync(path.join(repoRoot, relMd), "utf8");
    for (const rawLink of extractMarkdownLinks(raw)) {
      if (
        !rawLink ||
        rawLink.startsWith("#") ||
        /^https?:\/\//i.test(rawLink) ||
        rawLink.startsWith("mailto:")
      ) {
        continue;
      }
      if (rawLink.startsWith("/")) {
        failures.push(`${relMd}: forbidden root-relative Markdown link "${rawLink}"`);
        continue;
      }
      const [filePart] = rawLink.split("#");
      if (!filePart) continue;
      const resolved = path.resolve(repoRoot, path.dirname(relMd), filePart);
      if (!fs.existsSync(resolved)) {
        failures.push(`${relMd}: broken relative Markdown link "${rawLink}"`);
      }
    }
  }

  if (failures.length > linkFailuresBefore) {
    checks.linksAndAnchors = false;
  }

  // 5. Machine-Readable Outputs Check
  if (
    manifest.version !== expectedVersion ||
    apiRef.version !== expectedVersion ||
    searchIndex.version !== expectedVersion
  ) {
    checks.machineReadable = false;
    failures.push(
      `Version mismatch across docs outputs (expected ${expectedVersion}, got manifest=${manifest.version}, api=${apiRef.version}, search=${searchIndex.version})`,
    );
  }
  if (llmsTxt.trim().length < 200 || llmsFullTxt.trim().length < 5000) {
    checks.machineReadable = false;
    failures.push("llms.txt or llms-full.txt unexpectedly short");
  }
  for (const [name, content] of [
    ["llms.txt", llmsTxt],
    ["llms-full.txt", llmsFullTxt],
  ]) {
    const rootRel = content.match(/\]\(\/[^)]+\)/g);
    if (rootRel && rootRel.length > 0) {
      checks.machineReadable = false;
      failures.push(`${name}: contains root-relative links: ${rootRel.join(", ")}`);
    }
  }

  // 6. Executable Snippet Type-Check & Real-WASM Execution
  const ts = require(require.resolve("typescript", { paths: [repoRoot] }));
  const esbuild = require(require.resolve("esbuild", { paths: [repoRoot] }));
  const tmpDir = path.join(repoRoot, "dist/site-node/docs-snippet-check");
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  let totalSnippetsChecked = 0;
  let totalSnippetsExecuted = 0;

  try {
    const snippets = [];
    for (const g of guidesBundle.guides) {
      for (const s of g.snippets || []) {
        if (s.lang === "ts" && (s.mode === "exec" || s.mode === "compile")) {
          snippets.push({
            id: `guide:${g.id}#${s.index}`,
            source: `${g.sourceFile}:${s.line}`,
            mode: s.mode,
            code: s.code,
          });
        }
      }
    }

    const pgSnippets = await loadPlaygroundDefaultSnippets(esbuild, tmpDir);
    snippets.push(...pgSnippets);
    totalSnippetsChecked = snippets.length;

    // Write ephemeral .ts files and type-check all of them against dist/js/gearbox.d.ts
    const tsFiles = [];
    for (let i = 0; i < snippets.length; i++) {
      const s = snippets[i];
      const safeName = `snippet_${String(i).padStart(3, "0")}_${s.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.ts`;
      const absTs = path.join(tmpDir, safeName);
      // Wrap top-level await in an async function for compile check compatibility when needed
      fs.writeFileSync(absTs, s.code + "\nexport {};\n", "utf8");
      tsFiles.push({ snippet: s, absTs });
    }

    const program = ts.createProgram(
      tsFiles.map((f) => f.absTs),
      {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        baseUrl: repoRoot,
        paths: {
          gearbox3d: ["dist/js/gearbox.d.ts"],
        },
      },
    );

    const diagnostics = ts.getPreEmitDiagnostics(program);
    if (diagnostics.length > 0) {
      checks.snippetTypecheck = false;
      for (const d of diagnostics) {
        const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
        const fileLoc = d.file
          ? `${path.basename(d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}`
          : "tsconfig";
        failures.push(`Snippet tsc error (${fileLoc}): ${msg}`);
      }
    }

    // Create a Node WASM bootstrap shim mapping "gearbox3d" -> dist/js/gearbox.js + real ST WASM
    const shimPath = path.join(tmpDir, "gearbox3d-shim.mjs");
    const gearboxUrl = pathToFileURL(distJsPath).href;
    const wasmPathJson = JSON.stringify(distWasmPath);
    fs.writeFileSync(
      shimPath,
      [
        `import fs from "node:fs";`,
        `import gearbox, * as allExports from ${JSON.stringify(gearboxUrl)};`,
        `const wasmBytes = new Uint8Array(fs.readFileSync(${wasmPathJson}));`,
        `const origInit = gearbox.init.bind(gearbox);`,
        `gearbox.init = (opts = {}) => origInit({ ...opts, mode: "st", wasmBinary: opts.wasmBinary ?? wasmBytes });`,
        `export * from ${JSON.stringify(gearboxUrl)};`,
        `export default gearbox;`,
      ].join("\n") + "\n",
      "utf8",
    );

    // Transpile and execute every "exec" snippet against real compiled WASM!
    const shimUrl = pathToFileURL(shimPath).href;
    for (let i = 0; i < tsFiles.length; i++) {
      const { snippet } = tsFiles[i];
      if (snippet.mode !== "exec") continue;
      const rewritten = snippet.code.replace(
        /from\s+["']gearbox3d["']/g,
        `from ${JSON.stringify(shimUrl)}`,
      );
      const transformed = await esbuild.transform(rewritten, {
        loader: "ts",
        format: "esm",
        target: "node22",
      });
      const mjsPath = path.join(tmpDir, `exec_${String(i).padStart(3, "0")}.mjs`);
      fs.writeFileSync(mjsPath, transformed.code, "utf8");
      try {
        await import(pathToFileURL(mjsPath).href);
        totalSnippetsExecuted++;
      } catch (err) {
        checks.snippetExecution = false;
        failures.push(
          `Snippet execution failed (${snippet.id} @ ${snippet.source}): ${err?.message || String(err)}`,
        );
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const passed = failures.length === 0;
  const report = {
    schemaVersion: 1,
    passed,
    version: expectedVersion,
    checkedAt: new Date().toISOString(),
    counts: {
      guides: guidesBundle.guides.length,
      apiSymbols: apiRef.symbols.length,
      scenarios: scenarioById.size,
      workloads: validWorkloadIds.size,
      snippetsCompiled: totalSnippetsChecked,
      snippetsExecuted: totalSnippetsExecuted,
    },
    checks,
    failures,
  };

  if (parsed.outPath) {
    const outAbs = path.resolve(process.cwd(), parsed.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  if (passed) {
    console.log(
      `Docs check PASSED (${report.counts.guides} guides, ${report.counts.apiSymbols} API symbols, ${report.counts.snippetsCompiled} snippets compiled, ${report.counts.snippetsExecuted} executed against real WASM).`,
    );
    process.exit(0);
  } else {
    console.error(`Docs check FAILED with ${failures.length} error(s):`);
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
