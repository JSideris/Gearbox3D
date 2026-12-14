"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  parseYamlFrontmatter,
  compileMarkdown,
} = require("./generate-docs/markdown.cjs");
const {
  extractApiReference,
  filterApiReferencesAgainstRegistries,
} = require("./generate-docs/api-reference.cjs");
const {
  buildSearchDocuments,
  buildDocsManifest,
  buildGuidesBundle,
  buildLlmsTexts,
  writeDocsArtifacts,
} = require("./generate-docs/artifacts.cjs");

function collectGuideSourceFiles(repoRoot) {
  const fixed = [
    "docs/overview.md",
    "docs/architecture-wasm-memory.md",
    "docs/architecture-pipeline.md",
    "docs/roadmap.md",
  ];
  const guidesDir = path.join(repoRoot, "docs/guides");
  const guideFiles = fs
    .readdirSync(guidesDir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => `docs/guides/${f}`);
  return [...fixed, ...guideFiles];
}

async function generateDocsArtifacts({ repoRoot, outDir, nodeOutDir, metadata }) {
  const docsOutDir = path.join(outDir, "docs");
  fs.mkdirSync(docsOutDir, { recursive: true });

  // Import compiled SCENARIO_REGISTRY and BENCHMARK_WORKLOADS from dist/site-node/headless.mjs
  const headlessPath = path.join(nodeOutDir, "headless.mjs");
  const headlessMod = await import(pathToFileURL(headlessPath).href);
  const scenarios = Array.from(headlessMod.SCENARIO_REGISTRY.values());
  const workloads = Array.from(headlessMod.BENCHMARK_WORKLOADS || []);
  const validScenarioIds = new Set(scenarios.map((s) => s.id));
  const validWorkloadIds = new Set(workloads.map((w) => w.id));

  // 1. Pre-scan all 25 Markdown guides to build repo-path -> slug map
  const guideRelPaths = collectGuideSourceFiles(repoRoot);
  const rawGuides = guideRelPaths.map((relPath) => {
    const absPath = path.join(repoRoot, relPath);
    const raw = fs.readFileSync(absPath, "utf8");
    const parsed = parseYamlFrontmatter(raw);
    const slug = parsed.data.id || path.basename(relPath, ".md");
    return { relPath, absPath, raw, parsed, slug };
  });

  const slugByRepoPath = new Map();
  for (const g of rawGuides) {
    slugByRepoPath.set(g.relPath, g.slug);
  }

  // 2. Compile all 25 guides
  const compiledGuides = rawGuides.map((g) => {
    const d = g.parsed.data;
    const compiled = compileMarkdown(
      g.parsed.body,
      g.parsed.bodyStartLine,
      g.relPath,
      slugByRepoPath,
    );
    const examples = Array.isArray(d.examples)
      ? d.examples.filter((e) => e && e.id && validScenarioIds.has(e.id))
      : [];
    const benchmarks = Array.isArray(d.benchmarks)
      ? d.benchmarks.filter((b) => b && b.id && validWorkloadIds.has(b.id))
      : [];
    const apiRefs = Array.isArray(d.api) ? d.api.map(String) : [];

    return {
      id: g.slug,
      title: String(d.title || g.slug),
      section: String(d.section || "Getting Started"),
      order: Number(d.order ?? 99),
      summary: String(d.summary || ""),
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
      sourceFile: g.relPath,
      examples,
      benchmarks,
      api: apiRefs,
      toc: compiled.toc,
      snippets: compiled.snippets,
      html: compiled.html,
      plainText: compiled.plainText,
      rawMarkdown: g.parsed.body.trim(),
    };
  });

  compiledGuides.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  // 3. Extract TypeScript API Reference and filter stale registry references
  const apiRef = extractApiReference(repoRoot, metadata);
  const { apiMemberCount } = filterApiReferencesAgainstRegistries(
    apiRef,
    validScenarioIds,
    validWorkloadIds,
  );

  // 4. Assemble search index, manifest, guides bundle, and LLM text corpora
  const searchDocs = buildSearchDocuments({ compiledGuides, apiRef, scenarios });
  const manifest = buildDocsManifest({
    metadata,
    compiledGuides,
    apiRef,
    apiMemberCount,
    scenarioCount: scenarios.length,
  });
  const guidesOut = buildGuidesBundle({ manifest, compiledGuides });
  const { llmsLines, llmsFullLines } = buildLlmsTexts({
    manifest,
    sections: manifest.sections,
    compiledGuides,
    apiRef,
    scenarios,
  });

  // 5. Write all static files under dist/site/docs/
  writeDocsArtifacts({
    docsOutDir,
    manifest,
    guidesOut,
    apiRef,
    searchDocs,
    llmsLines,
    llmsFullLines,
  });

  return {
    guideCount: compiledGuides.length,
    apiSymbolCount: apiRef.symbols.length,
    apiMemberCount,
    searchDocCount: searchDocs.length,
  };
}

module.exports = {
  generateDocsArtifacts,
};
