"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  parseYamlFrontmatter,
  compileMarkdown,
} = require("./generate-docs/markdown.cjs");

function resolveDotPath(obj, dotPath) {
  if (!dotPath || typeof dotPath !== "string") return undefined;
  const parts = dotPath.split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur) && /^\d+$/.test(part)) {
      cur = cur[Number(part)];
    } else if (typeof cur === "object" && part in cur) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function assertRelativeHref(href, label) {
  if (typeof href !== "string" || !href.trim()) {
    throw new Error(`${label}: missing required href`);
  }
  const clean = href.trim();
  if (clean.startsWith("/")) {
    throw new Error(`${label}: forbidden root-relative URL "${clean}"`);
  }
  return clean;
}

function formatMetricValue(value, spec) {
  const fmt = spec.format || {};
  const kind = fmt.kind || (spec.decimals === 0 ? "integer" : "fixed");
  const prefix = fmt.prefix ?? spec.prefix ?? "";
  const suffix = fmt.suffix ?? spec.suffix ?? spec.unit ?? "";
  const decimals = fmt.decimals ?? spec.decimals ?? 2;

  let body;
  if (kind === "integer") {
    body = Math.round(value).toLocaleString("en-US");
  } else {
    body = Number(value).toFixed(decimals);
  }
  return `${prefix}${body}${suffix}`;
}

function resolveClaimRecord(rawClaim, dataset, contextLabel) {
  const id = String(rawClaim.id || "").trim();
  const label = String(rawClaim.label || "").trim();
  const metricPath = String(rawClaim.metricPath || "").trim();
  if (!id || !label || !metricPath) {
    throw new Error(
      `${contextLabel}: claim missing id, label, or metricPath (${JSON.stringify(rawClaim)})`,
    );
  }
  const val = resolveDotPath(dataset, metricPath);
  if (typeof val !== "number" || !Number.isFinite(val)) {
    throw new Error(
      `${contextLabel}: claim "${id}" metricPath "${metricPath}" did not resolve to a finite number (got ${JSON.stringify(val)})`,
    );
  }

  const dataHref = assertRelativeHref(
    rawClaim.dataHref,
    `${contextLabel}:${id}:dataHref`,
  );
  const methodologyHref = assertRelativeHref(
    rawClaim.methodologyHref,
    `${contextLabel}:${id}:methodologyHref`,
  );
  const runnableHref = assertRelativeHref(
    rawClaim.runnableHref,
    `${contextLabel}:${id}:runnableHref`,
  );

  return {
    id,
    label,
    metricPath,
    observedValue: val,
    formattedValue: formatMetricValue(val, rawClaim),
    context: String(rawClaim.context || "").trim(),
    dataHref,
    methodologyHref,
    runnableHref,
  };
}

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  return {
    bytes: buf.length,
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
  };
}

function generateResearchAndReleasesArtifacts({
  repoRoot,
  siteDir,
  outDir,
  metadata,
}) {
  // 1. Copy reference study datasets into dist/site/data/studies/
  const studiesSrcDir = path.join(siteDir, "data", "studies");
  const refJsonSrc = path.join(studiesSrcDir, "reference-dataset.json");
  const refCsvSrc = path.join(studiesSrcDir, "reference-dataset.csv");

  if (!fs.existsSync(refJsonSrc) || !fs.existsSync(refCsvSrc)) {
    throw new Error(
      `Missing reference study dataset in ${studiesSrcDir}. Run "npm run studies:site -- --out site/data/studies/reference-dataset.json --csv site/data/studies/reference-dataset.csv" first.`,
    );
  }

  const studiesOutDir = path.join(outDir, "data", "studies");
  fs.mkdirSync(studiesOutDir, { recursive: true });
  fs.copyFileSync(refJsonSrc, path.join(studiesOutDir, "reference-dataset.json"));
  fs.copyFileSync(refCsvSrc, path.join(studiesOutDir, "reference-dataset.csv"));

  const dataset = JSON.parse(fs.readFileSync(refJsonSrc, "utf8"));

  // 2. Compile Home measured findings (site/data/home-claims.json -> dist/site/data/home-findings.json)
  const homeClaimsPath = path.join(siteDir, "data", "home-claims.json");
  const rawHomeClaims = JSON.parse(fs.readFileSync(homeClaimsPath, "utf8"));
  const resolvedHomeClaims = (rawHomeClaims.claims || []).map((c) =>
    resolveClaimRecord(c, dataset, "home-claims"),
  );
  if (resolvedHomeClaims.length === 0) {
    throw new Error("site/data/home-claims.json must define at least one claim");
  }

  const homeFindings = {
    schemaVersion: 1,
    datasetCreatedAt: dataset.createdAt || metadata.builtAt,
    datasetSeed: dataset.seed ?? 1,
    datasetTrials: dataset.trials ?? 1,
    claims: resolvedHomeClaims,
  };
  fs.writeFileSync(
    path.join(outDir, "data", "home-findings.json"),
    JSON.stringify(homeFindings, null, 2) + "\n",
    "utf8",
  );

  // 3. Compile Research articles (docs/research/*.md -> dist/site/research/{manifest,articles}.json)
  const researchSrcDir = path.join(repoRoot, "docs", "research");
  const researchFiles = fs
    .readdirSync(researchSrcDir)
    .filter((f) => f.endsWith(".md"))
    .sort();

  const slugByRepoPath = new Map();
  const articles = [];

  for (const fileName of researchFiles) {
    const absPath = path.join(researchSrcDir, fileName);
    const relPath = `docs/research/${fileName}`;
    const raw = fs.readFileSync(absPath, "utf8");
    const { data: fm, body, bodyStartLine } = parseYamlFrontmatter(raw);
    const id = String(fm.id || path.basename(fileName, ".md")).trim();
    const compiled = compileMarkdown(body, bodyStartLine, relPath, slugByRepoPath);

    const claims = (Array.isArray(fm.claims) ? fm.claims : []).map((c) =>
      resolveClaimRecord(c, dataset, `research:${id}`),
    );
    if (claims.length === 0) {
      throw new Error(`Research article "${id}" must bind at least one verified claim`);
    }

    const methodologyAnchor = String(fm.methodologyAnchor || "methodology").trim();
    const headingIds = new Set(compiled.toc.map((t) => t.id));
    if (!headingIds.has(methodologyAnchor)) {
      throw new Error(
        `Research article "${id}" missing heading matching methodologyAnchor "#${methodologyAnchor}"`,
      );
    }

    const normalizeLinks = (arr, kind) =>
      (Array.isArray(arr) ? arr : []).map((item, idx) => ({
        label: String(item.label || "").trim(),
        href: assertRelativeHref(item.href, `research:${id}:${kind}[${idx}]`),
      }));

    articles.push({
      id,
      title: String(fm.title || id).trim(),
      topic: String(fm.topic || "Research").trim(),
      order: Number(fm.order ?? 99),
      summary: String(fm.summary || "").trim(),
      tags: Array.isArray(fm.tags) ? fm.tags.map((t) => String(t)) : [],
      methodologyAnchor,
      sourceFile: relPath,
      claims,
      experiments: normalizeLinks(fm.experiments, "experiments"),
      benchmarks: normalizeLinks(fm.benchmarks, "benchmarks"),
      guides: normalizeLinks(fm.guides, "guides"),
      toc: compiled.toc,
      html: compiled.html,
    });
  }

  articles.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  const researchOutDir = path.join(outDir, "research");
  fs.mkdirSync(researchOutDir, { recursive: true });

  const researchManifest = {
    schemaVersion: 1,
    generatedAt: metadata.builtAt,
    datasetCreatedAt: dataset.createdAt || metadata.builtAt,
    articleCount: articles.length,
    totalClaimCount: articles.reduce((sum, a) => sum + a.claims.length, 0),
    articles: articles.map((a) => ({
      id: a.id,
      title: a.title,
      topic: a.topic,
      order: a.order,
      summary: a.summary,
      tags: a.tags,
      claimCount: a.claims.length,
      href: `research/?article=${encodeURIComponent(a.id)}`,
    })),
  };

  fs.writeFileSync(
    path.join(researchOutDir, "manifest.json"),
    JSON.stringify(researchManifest, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(researchOutDir, "articles.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        generatedAt: metadata.builtAt,
        datasetCreatedAt: dataset.createdAt || metadata.builtAt,
        articles,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  // 4. Compile Releases manifest with real byte sizes & SHA-256 checksums
  const releasesSrcPath = path.join(siteDir, "data", "releases.json");
  const rawReleases = JSON.parse(fs.readFileSync(releasesSrcPath, "utf8"));
  const limitationsHref = assertRelativeHref(
    rawReleases.limitationsHref,
    "releases:limitationsHref",
  );

  const downloads = (rawReleases.downloads || []).map((dl) => {
    const filePath = assertRelativeHref(
      dl.filePath,
      `releases:download:${dl.id}`,
    );
    const absTarget = path.join(outDir, filePath);
    const exists = fs.existsSync(absTarget);
    const info = exists
      ? sha256File(absTarget)
      : { bytes: 0, sha256: "missing" };
    return {
      id: String(dl.id),
      label: String(dl.label),
      description: String(dl.description || ""),
      href: filePath,
      format: String(dl.format || ""),
      bytes: info.bytes,
      sha256: info.sha256,
      available: exists,
    };
  });

  const comparisons = (rawReleases.comparisons || []).map((cmp) => ({
    id: String(cmp.id),
    label: String(cmp.label),
    description: String(cmp.description || ""),
    href: assertRelativeHref(cmp.href, `releases:comparison:${cmp.id}`),
  }));

  const releasesOutDir = path.join(outDir, "releases");
  fs.mkdirSync(releasesOutDir, { recursive: true });

  const releasesManifest = {
    schemaVersion: 1,
    generatedAt: metadata.builtAt,
    packageVersion: metadata.packageVersion,
    gitCommit: metadata.gitCommit,
    toolchain: metadata.toolchain,
    limitationsHref,
    releases: rawReleases.releases || [],
    downloads,
    comparisons,
  };

  fs.writeFileSync(
    path.join(releasesOutDir, "manifest.json"),
    JSON.stringify(releasesManifest, null, 2) + "\n",
    "utf8",
  );

  return {
    homeClaimCount: resolvedHomeClaims.length,
    researchArticleCount: articles.length,
    researchClaimCount: researchManifest.totalClaimCount,
    releaseDownloadCount: downloads.length,
  };
}

module.exports = {
  generateResearchAndReleasesArtifacts,
  resolveDotPath,
};
