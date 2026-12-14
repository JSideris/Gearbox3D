import type {
  SearchDocument,
  SearchIndexV1,
  SearchResult,
  SearchScope,
} from "./types.js";

function normalizeToken(s: string): string {
  return s.toLowerCase().trim();
}

function splitCamelAndWords(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function scoreDocument(
  doc: SearchDocument,
  rawQuery: string,
  tokens: string[],
): number {
  const q = normalizeToken(rawQuery);
  if (!q) return 0;

  const titleLower = doc.title.toLowerCase();
  const shortLower = (doc.shortName ?? doc.targetId).toLowerCase();
  const sigLower = (doc.signature ?? "").toLowerCase();
  const summaryLower = doc.summary.toLowerCase();
  const excerptLower = doc.excerpt.toLowerCase();
  const tagsLower = doc.tags.map((t) => t.toLowerCase());
  const headingsLower = doc.headings.map((h) => h.toLowerCase());

  let score = 0;

  // Exact match on symbol shortName or full title
  if (shortLower === q || titleLower === q) {
    score += 220;
  } else if (shortLower.startsWith(q) || titleLower.startsWith(q)) {
    score += 140;
  } else if (shortLower.includes(q) || titleLower.includes(q)) {
    score += 95;
  }

  // Exact tag or heading match
  if (tagsLower.includes(q)) score += 70;
  if (headingsLower.some((h) => h.includes(q))) score += 55;
  if (sigLower.includes(q)) score += 50;
  if (summaryLower.includes(q)) score += 35;
  if (excerptLower.includes(q)) score += 18;

  // Token-level scoring (supports camelCase & multi-word queries like "hinge joint" or "buoyancy")
  const titleWords = splitCamelAndWords(`${doc.title} ${doc.shortName ?? ""}`);
  const bodyWords = `${titleLower} ${shortLower} ${sigLower} ${tagsLower.join(" ")} ${headingsLower.join(" ")} ${summaryLower} ${excerptLower}`;

  let matchedTokens = 0;
  for (const tok of tokens) {
    let tokScore = 0;
    if (shortLower === tok || titleLower === tok) {
      tokScore = 85;
    } else if (titleWords.some((w) => w === tok)) {
      tokScore = 52;
    } else if (titleWords.some((w) => w.startsWith(tok))) {
      tokScore = 38;
    } else if (shortLower.includes(tok) || titleLower.includes(tok)) {
      tokScore = 30;
    } else if (tagsLower.some((t) => t.includes(tok))) {
      tokScore = 24;
    } else if (headingsLower.some((h) => h.includes(tok))) {
      tokScore = 20;
    } else if (sigLower.includes(tok)) {
      tokScore = 18;
    } else if (bodyWords.includes(tok)) {
      tokScore = 10;
    }
    if (tokScore > 0) {
      matchedTokens++;
      score += tokScore;
    }
  }

  // Require all tokens to match somewhere for multi-word queries
  if (tokens.length > 1 && matchedTokens < tokens.length) {
    return 0;
  }

  // Slight tie-breaker bonus for concise top-level API symbols & guides
  if (score > 0) {
    if (doc.kind === "api" && !doc.title.includes(".")) score += 6;
    if (doc.kind === "guide") score += 4;
  }
  return score;
}

export function searchDocsIndex(
  index: SearchIndexV1 | SearchDocument[],
  query: string,
  scope: SearchScope = "all",
  limit = 24,
): SearchResult[] {
  const docs = Array.isArray(index) ? index : index.documents;
  const trimmed = query.trim();
  if (!trimmed) return [];

  const tokens = normalizeToken(trimmed)
    .split(/[^a-z0-9_.-]+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: SearchResult[] = [];
  for (const doc of docs) {
    if (scope !== "all" && doc.kind !== scope) continue;
    const score = scoreDocument(doc, trimmed, tokens);
    if (score <= 0) continue;
    scored.push({
      id: doc.targetId,
      targetId: doc.targetId,
      kind: doc.kind,
      title: doc.title,
      subtitle: doc.subtitle,
      signature: doc.signature,
      excerpt: doc.summary || doc.excerpt,
      href: doc.href,
      exampleHref: doc.exampleHref,
      score,
    });
  }

  scored.sort(
    (a, b) => b.score - a.score || a.title.localeCompare(b.title),
  );
  return scored.slice(0, limit);
}
