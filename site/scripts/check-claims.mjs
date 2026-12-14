#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");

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

function validateRelativeTarget(href, label, ctx, failures) {
  if (typeof href !== "string" || !href.trim()) {
    failures.push(`${label}: empty href`);
    return;
  }
  const clean = href.trim();
  if (clean.startsWith("/")) {
    failures.push(`${label}: forbidden root-relative URL "${clean}"`);
    return;
  }
  if (/^https?:\/\//i.test(clean)) return;

  const [rawPath, hashPart] = clean.split("#");
  const [pathOnly, queryStr] = rawPath.split("?");
  const params = new URLSearchParams(queryStr || "");

  if (pathOnly.startsWith("data/")) {
    const abs = path.join(ctx.distSiteDir, pathOnly);
    if (!fs.existsSync(abs)) {
      failures.push(`${label}: missing data file "${pathOnly}"`);
    }
    return;
  }

  if (pathOnly.startsWith("examples/")) {
    const scId = params.get("scene");
    if (scId) {
      const sc = ctx.scenarioById.get(scId);
      if (!sc) {
        failures.push(`${label}: unknown scenario "${scId}" in "${clean}"`);
        return;
      }
      const preset = params.get("preset");
      if (preset && !sc.presets.some((p) => p.id === preset)) {
        failures.push(
          `${label}: unknown preset "${preset}" for scenario "${scId}" in "${clean}"`,
        );
      }
    }
    return;
  }

  if (pathOnly.startsWith("benchmarks/")) {
    const studyId = params.get("study");
    if (studyId && !ctx.validStudyIds.has(studyId)) {
      failures.push(`${label}: unknown study "${studyId}" in "${clean}"`);
    }
    const wid = params.get("workload");
    if (wid && !ctx.validWorkloadIds.has(wid)) {
      failures.push(`${label}: unknown workload "${wid}" in "${clean}"`);
    }
    return;
  }

  if (pathOnly.startsWith("docs/")) {
    const slug = params.get("doc");
    if (slug && !ctx.guideById.has(slug)) {
      failures.push(`${label}: unknown guide "${slug}" in "${clean}"`);
    }
    return;
  }

  if (pathOnly.startsWith("research/")) {
    const artId = params.get("article");
    if (artId) {
      const art = ctx.articleById.get(artId);
      if (!art) {
        failures.push(`${label}: unknown research article "${artId}" in "${clean}"`);
        return;
      }
      if (hashPart) {
        const anchors = ctx.articleAnchors.get(artId) || new Set();
        if (!anchors.has(hashPart)) {
          failures.push(
            `${label}: broken anchor "#${hashPart}" in research article "${artId}"`,
          );
        }
      }
    }
    return;
  }

  if (pathOnly.startsWith("compare/")) {
    const scId = params.get("scene");
    if (scId && !ctx.scenarioById.has(scId)) {
      failures.push(`${label}: unknown compare scenario "${scId}" in "${clean}"`);
    }
    return;
  }

  if (pathOnly.startsWith("releases/")) {
    return;
  }

  const absFallback = path.join(ctx.distSiteDir, pathOnly);
  if (!fs.existsSync(absFallback)) {
    failures.push(`${label}: unresolved relative target "${clean}"`);
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log("Usage: node site/scripts/check-claims.mjs [--out <report.json>]");
    process.exit(0);
  }
  if (parsed.error) {
    console.error(`Argument error: ${parsed.error}`);
    process.exit(2);
  }

  const distSiteDir = path.join(repoRoot, "dist/site");
  const datasetPath = path.join(distSiteDir, "data/studies/reference-dataset.json");
  const homeFindingsPath = path.join(distSiteDir, "data/home-findings.json");
  const researchArticlesPath = path.join(distSiteDir, "research/articles.json");
  const releasesManifestPath = path.join(distSiteDir, "releases/manifest.json");
  const guidesPath = path.join(distSiteDir, "docs/guides.json");
  const headlessPath = path.join(repoRoot, "dist/site-node/headless.mjs");
  const studiesBundlePath = path.join(repoRoot, "dist/site-node/studies.mjs");

  for (const reqPath of [
    datasetPath,
    homeFindingsPath,
    researchArticlesPath,
    releasesManifestPath,
    guidesPath,
    headlessPath,
    studiesBundlePath,
  ]) {
    if (!fs.existsSync(reqPath)) {
      console.error(`Missing required build artifact: ${reqPath}`);
      process.exit(2);
    }
  }

  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  const homeFindings = JSON.parse(fs.readFileSync(homeFindingsPath, "utf8"));
  const researchBundle = JSON.parse(fs.readFileSync(researchArticlesPath, "utf8"));
  const releasesManifest = JSON.parse(fs.readFileSync(releasesManifestPath, "utf8"));
  const guidesBundle = JSON.parse(fs.readFileSync(guidesPath, "utf8"));

  const headlessMod = await import(pathToFileURL(headlessPath).href);
  const studiesMod = await import(pathToFileURL(studiesBundlePath).href);

  const scenarioById = new Map(headlessMod.SCENARIO_REGISTRY);
  const guideById = new Map(guidesBundle.guides.map((g) => [g.id, g]));
  const articleById = new Map(researchBundle.articles.map((a) => [a.id, a]));
  const articleAnchors = new Map();
  for (const a of researchBundle.articles) {
    const set = new Set((a.toc || []).map((t) => t.id));
    const re = /<h[1-4]\s+id="([^"]+)"/g;
    let m;
    while ((m = re.exec(a.html || "")) !== null) {
      set.add(m[1]);
    }
    articleAnchors.set(a.id, set);
  }

  const validStudyIds = new Set([
    ...(studiesMod.ACCURACY_STUDY_DEFINITIONS || []).map((s) => s.id),
    ...(studiesMod.SCALING_STUDY_DEFINITIONS || []).map((s) => s.id),
    "simd-parity",
    "krb-ablation",
  ]);

  const validWorkloadIds = new Set([
    ...(headlessMod.BENCHMARK_WORKLOADS || []).map((w) => w.id),
    ...(studiesMod.ALL_BENCHMARK_WORKLOADS || []).map((w) => w.id),
  ]);

  const ctx = {
    distSiteDir,
    scenarioById,
    guideById,
    articleById,
    articleAnchors,
    validStudyIds,
    validWorkloadIds,
  };

  const failures = [];
  let totalClaimsVerified = 0;

  function auditClaim(claim, scope) {
    totalClaimsVerified++;
    const actual = resolveDotPath(dataset, claim.metricPath);
    if (typeof actual !== "number" || !Number.isFinite(actual)) {
      failures.push(
        `${scope}:${claim.id}: metricPath "${claim.metricPath}" did not resolve to a finite number`,
      );
    } else if (Math.abs(actual - claim.observedValue) > 1e-12) {
      failures.push(
        `${scope}:${claim.id}: observedValue (${claim.observedValue}) disagrees with reference-dataset.json (${actual})`,
      );
    }
    validateRelativeTarget(claim.dataHref, `${scope}:${claim.id}:dataHref`, ctx, failures);
    validateRelativeTarget(
      claim.methodologyHref,
      `${scope}:${claim.id}:methodologyHref`,
      ctx,
      failures,
    );
    validateRelativeTarget(
      claim.runnableHref,
      `${scope}:${claim.id}:runnableHref`,
      ctx,
      failures,
    );
  }

  // 1. Audit Home findings
  if (!Array.isArray(homeFindings.claims) || homeFindings.claims.length === 0) {
    failures.push("home-findings.json has no claims");
  } else {
    for (const c of homeFindings.claims) {
      auditClaim(c, "home");
    }
  }

  // 2. Audit all 6 Research articles
  if (!Array.isArray(researchBundle.articles) || researchBundle.articles.length !== 6) {
    failures.push(
      `Expected 6 compiled research articles, got ${researchBundle.articles?.length ?? 0}`,
    );
  }
  for (const art of researchBundle.articles || []) {
    if (!Array.isArray(art.claims) || art.claims.length === 0) {
      failures.push(`research:${art.id}: article has zero claims`);
    }
    for (const c of art.claims || []) {
      auditClaim(c, `research:${art.id}`);
    }
    for (const ex of art.experiments || []) {
      validateRelativeTarget(ex.href, `research:${art.id}:experiment`, ctx, failures);
    }
    for (const bm of art.benchmarks || []) {
      validateRelativeTarget(bm.href, `research:${art.id}:benchmark`, ctx, failures);
    }
    for (const g of art.guides || []) {
      validateRelativeTarget(g.href, `research:${art.id}:guide`, ctx, failures);
    }
  }

  // 3. Audit Releases downloads (SHA-256 & byte sizes) & comparison links
  validateRelativeTarget(
    releasesManifest.limitationsHref,
    "releases:limitationsHref",
    ctx,
    failures,
  );
  let verifiedDownloads = 0;
  for (const dl of releasesManifest.downloads || []) {
    if (!dl.href || dl.href.startsWith("/")) {
      failures.push(`releases:download:${dl.id}: invalid href "${dl.href}"`);
      continue;
    }
    const abs = path.join(distSiteDir, dl.href);
    if (!dl.available || !fs.existsSync(abs)) {
      failures.push(`releases:download:${dl.id}: artifact missing on disk (${dl.href})`);
      continue;
    }
    const buf = fs.readFileSync(abs);
    const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
    if (buf.length !== dl.bytes) {
      failures.push(
        `releases:download:${dl.id}: byte size mismatch (manifest=${dl.bytes}, actual=${buf.length})`,
      );
    }
    if (actualSha !== dl.sha256) {
      failures.push(
        `releases:download:${dl.id}: SHA-256 mismatch (manifest=${dl.sha256}, actual=${actualSha})`,
      );
    }
    verifiedDownloads++;
  }
  for (const cmp of releasesManifest.comparisons || []) {
    validateRelativeTarget(cmp.href, `releases:comparison:${cmp.id}`, ctx, failures);
  }

  const passed = failures.length === 0;
  const report = {
    schemaVersion: 1,
    passed,
    checkedAt: new Date().toISOString(),
    counts: {
      homeClaims: homeFindings.claims?.length ?? 0,
      researchArticles: researchBundle.articles?.length ?? 0,
      totalClaimsVerified,
      verifiedDownloads,
      comparisonLinks: releasesManifest.comparisons?.length ?? 0,
    },
    failures,
  };

  if (parsed.outPath) {
    const outAbs = path.resolve(process.cwd(), parsed.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  if (passed) {
    console.log(
      `Claims & provenance check PASSED (${report.counts.homeClaims} home claims, ${report.counts.researchArticles} research articles, ${report.counts.totalClaimsVerified} total verified claims, ${report.counts.verifiedDownloads} SHA-256 verified downloads).`,
    );
    process.exit(0);
  } else {
    console.error(`Claims check FAILED with ${failures.length} error(s):`);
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
