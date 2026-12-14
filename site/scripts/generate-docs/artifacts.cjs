"use strict";

const fs = require("node:fs");
const path = require("node:path");

const SECTION_ORDER = [
  "Getting Started",
  "Conventions & Core",
  "Contacts, Constraints & Forces",
  "Architecture & Integration",
  "Diagnostics, Limits & Migration",
  "Status",
];

function buildSearchDocuments({ compiledGuides, apiRef, scenarios }) {
  const searchDocs = [];

  for (const g of compiledGuides) {
    const firstEx = g.examples[0]?.id;
    searchDocs.push({
      id: `guide:${g.id}`,
      targetId: g.id,
      kind: "guide",
      title: g.title,
      subtitle: g.section,
      summary: g.summary,
      tags: g.tags,
      headings: g.toc.map((t) => t.text),
      excerpt: g.plainText.slice(0, 320),
      href: `?doc=${encodeURIComponent(g.id)}`,
      exampleHref: firstEx
        ? `../examples/?scene=${encodeURIComponent(firstEx)}&preset=reference&seed=1`
        : undefined,
    });
  }

  for (const sym of apiRef.symbols) {
    const firstEx = sym.relatedScenarios?.[0];
    searchDocs.push({
      id: `api:${sym.id}`,
      targetId: sym.id,
      kind: "api",
      title: sym.name,
      shortName: sym.name,
      subtitle: `${sym.kind} · ${sym.group}`,
      signature: sym.signature.split("\n")[0].slice(0, 140),
      summary: sym.summary,
      tags: [sym.kind, sym.group.toLowerCase(), ...(sym.relatedGuides || [])],
      headings: [],
      excerpt: sym.summary,
      href: `?api=${encodeURIComponent(sym.id)}`,
      exampleHref: firstEx
        ? `../examples/?scene=${encodeURIComponent(firstEx)}&preset=reference&seed=1`
        : undefined,
    });

    if (Array.isArray(sym.members) && sym.kind === "class") {
      for (const m of sym.members) {
        if (m.kind === "constructor") continue;
        const mEx = m.relatedScenarios?.[0] || firstEx;
        searchDocs.push({
          id: `api:${m.id}`,
          targetId: m.id,
          kind: "api",
          title: m.qualifiedName,
          shortName: m.name,
          subtitle: `${m.kind} on ${sym.name}`,
          signature: m.signature.slice(0, 140),
          summary: m.summary,
          tags: [sym.name.toLowerCase(), m.name.toLowerCase(), m.kind],
          headings: [],
          excerpt: m.summary,
          href: `?api=${encodeURIComponent(m.id)}`,
          exampleHref: mEx
            ? `../examples/?scene=${encodeURIComponent(mEx)}&preset=reference&seed=1`
            : undefined,
        });
      }
    }
  }

  for (const sc of scenarios) {
    const href = `../examples/?scene=${encodeURIComponent(sc.id)}&preset=reference&seed=1`;
    searchDocs.push({
      id: `example:${sc.id}`,
      targetId: sc.id,
      kind: "example",
      title: sc.title,
      shortName: sc.id,
      subtitle: `Example · ${sc.category}`,
      summary: sc.summary,
      tags: [sc.category, ...sc.tags],
      headings: [],
      excerpt: sc.learningObjective,
      href,
      exampleHref: href,
    });
  }

  return searchDocs;
}

function buildDocsManifest({
  metadata,
  compiledGuides,
  apiRef,
  apiMemberCount,
  scenarioCount,
}) {
  const sections = SECTION_ORDER.map((sectionTitle) => ({
    title: sectionTitle,
    guideIds: compiledGuides
      .filter((g) => g.section === sectionTitle)
      .map((g) => g.id),
  })).filter((s) => s.guideIds.length > 0);

  return {
    schemaVersion: 1,
    version: `v${metadata.packageVersion}`,
    packageVersion: metadata.packageVersion,
    gitCommit: metadata.gitCommit,
    builtAt: metadata.builtAt,
    sections,
    guides: compiledGuides.map((g) => ({
      id: g.id,
      title: g.title,
      section: g.section,
      order: g.order,
      summary: g.summary,
      tags: g.tags,
      sourceFile: g.sourceFile,
      exampleCount: g.examples.length,
      snippetCount: g.snippets.length,
    })),
    apiSymbolCount: apiRef.symbols.length,
    apiMemberCount,
    scenarioCount,
    machineReadableFiles: [
      { label: "Docs Manifest (JSON)", href: "manifest.json" },
      { label: "Compiled Guides (JSON)", href: "guides.json" },
      { label: "Generated API Reference (JSON)", href: "api.json" },
      { label: "Search Index (JSON)", href: "search-index.json" },
      { label: "LLMs Summary Index (llms.txt)", href: "llms.txt" },
      { label: "Full Plain-Markdown Corpus (llms-full.txt)", href: "llms-full.txt" },
    ],
  };
}

function buildGuidesBundle({ manifest, compiledGuides }) {
  // Emit guides.json (omit rawMarkdown to keep browser JSON compact)
  return {
    schemaVersion: 1,
    version: manifest.version,
    gitCommit: manifest.gitCommit,
    guides: compiledGuides.map(({ rawMarkdown, ...rest }) => rest),
  };
}

function buildLlmsTexts({
  manifest,
  sections,
  compiledGuides,
  apiRef,
  scenarios,
}) {
  const effectiveSections = sections || manifest.sections;

  // Emit llms.txt & llms-full.txt (strictly relative URLs only!)
  const llmsLines = [
    `# Gearbox3D Documentation (${manifest.version})`,
    "",
    "> Web-first 3D rigid-body physics engine in C++17 / WebAssembly SIMD with a zero-copy TypeScript API.",
    "",
    "## Machine-Readable Artifacts",
    "- [Docs Manifest](manifest.json)",
    "- [Generated TypeScript API Reference](api.json)",
    "- [Search Index](search-index.json)",
    "- [Full Plain-Markdown Documentation Corpus](llms-full.txt)",
    "",
    "## Guides",
  ];
  for (const sec of effectiveSections) {
    llmsLines.push(`### ${sec.title}`);
    for (const gid of sec.guideIds) {
      const g = compiledGuides.find((x) => x.id === gid);
      if (g) {
        llmsLines.push(`- [${g.title}](index.html?doc=${g.id}): ${g.summary}`);
      }
    }
    llmsLines.push("");
  }
  llmsLines.push("## Key API Entry Points");
  for (const keySym of [
    "Gearbox3D",
    "World",
    "Body",
    "Fixture",
    "HingeJoint",
    "SpringJoint",
    "SliderJoint",
    "GearJoint",
    "ForceField",
    "Gearbox3DDebugRenderer",
    "SHAPES",
    "BODY_TYPES",
    "QUERY_FLAGS",
  ]) {
    const sym = apiRef.symbols.find((s) => s.id === keySym);
    if (sym) {
      llmsLines.push(`- [${sym.name}](index.html?api=${sym.id}): ${sym.summary}`);
    }
  }
  llmsLines.push("");
  llmsLines.push("## Flagship Interactive Showcases");
  for (const fId of [
    "marble-machine",
    "cargo-harbour",
    "vehicle-suspension",
    "wind-tunnel",
    "tower-crane",
    "earthquake-table",
  ]) {
    const sc = scenarios.find((s) => s.id === fId);
    if (sc) {
      llmsLines.push(
        `- [${sc.title}](../examples/?scene=${sc.id}&preset=reference&seed=1): ${sc.summary}`,
      );
    }
  }

  const llmsFullLines = [
    `# Gearbox3D Full Documentation Corpus (${manifest.version})`,
    "",
    `Git commit: ${manifest.gitCommit}`,
    "",
  ];
  for (const g of compiledGuides) {
    llmsFullLines.push(`<!-- guide:${g.id} source:${g.sourceFile} -->`);
    llmsFullLines.push(g.rawMarkdown);
    llmsFullLines.push("\n---\n");
  }
  llmsFullLines.push("# Generated TypeScript API Reference\n");
  for (const sym of apiRef.symbols) {
    llmsFullLines.push(`## ${sym.name} (${sym.kind} · ${sym.sourceFile}#L${sym.line})`);
    llmsFullLines.push("");
    llmsFullLines.push(sym.summary);
    llmsFullLines.push("");
    llmsFullLines.push("```ts");
    llmsFullLines.push(sym.signature);
    llmsFullLines.push("```");
    if (Array.isArray(sym.members) && sym.members.length > 0) {
      for (const m of sym.members) {
        llmsFullLines.push(`- \`${m.signature}\` — ${m.summary}`);
      }
    }
    llmsFullLines.push("");
  }

  return { llmsLines, llmsFullLines };
}

function writeDocsArtifacts({
  docsOutDir,
  manifest,
  guidesOut,
  apiRef,
  searchDocs,
  llmsLines,
  llmsFullLines,
}) {
  fs.writeFileSync(
    path.join(docsOutDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(docsOutDir, "guides.json"),
    JSON.stringify(guidesOut) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(docsOutDir, "api.json"),
    JSON.stringify(apiRef) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(docsOutDir, "search-index.json"),
    JSON.stringify({
      schemaVersion: 1,
      version: manifest.version,
      documents: searchDocs,
    }) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(docsOutDir, "llms.txt"),
    llmsLines.join("\n") + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(docsOutDir, "llms-full.txt"),
    llmsFullLines.join("\n") + "\n",
    "utf8",
  );
}

module.exports = {
  SECTION_ORDER,
  buildSearchDocuments,
  buildDocsManifest,
  buildGuidesBundle,
  buildLlmsTexts,
  writeDocsArtifacts,
};
