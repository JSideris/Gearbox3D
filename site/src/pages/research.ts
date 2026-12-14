import { initSiteNavigation, resolveSiteUrl } from "../shell/navigation.js";

interface VerifiedClaim {
  id: string;
  label: string;
  metricPath: string;
  observedValue: number;
  formattedValue: string;
  context: string;
  dataHref: string;
  methodologyHref: string;
  runnableHref: string;
}

interface RelatedLink {
  label: string;
  href: string;
}

interface ResearchArticle {
  id: string;
  title: string;
  topic: string;
  order: number;
  summary: string;
  tags: string[];
  methodologyAnchor: string;
  claims: VerifiedClaim[];
  experiments: RelatedLink[];
  benchmarks: RelatedLink[];
  guides: RelatedLink[];
  toc: Array<{ level: number; id: string; text: string }>;
  html: string;
}

interface ResearchArticlesBundle {
  schemaVersion: number;
  datasetCreatedAt: string;
  articles: ResearchArticle[];
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

initSiteNavigation("research");

let articles: ResearchArticle[] = [];
let activeArticleId = "";
let ready = false;
let disposed = false;

const navListEl = document.querySelector<HTMLElement>("#research-nav-list");
const articlePanelEl = document.querySelector<HTMLElement>(
  "#research-article-panel",
);

function getRequestedArticleId(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get("article")?.trim() || "";
}

function renderSidebar(): void {
  if (!navListEl) return;
  navListEl.innerHTML = articles
    .map((art) => {
      const isActive = art.id === activeArticleId;
      return `
        <a
          class="rr-nav-item${isActive ? " is-active" : ""}"
          data-article-id="${escapeHtml(art.id)}"
          href="?article=${encodeURIComponent(art.id)}"
          aria-current="${isActive ? "page" : "false"}"
        >
          <span class="rr-nav-topic">${escapeHtml(art.topic)}</span>
          <strong class="rr-nav-title">${escapeHtml(art.title)}</strong>
          <span class="rr-nav-meta">${art.claims.length} verified claims</span>
        </a>
      `;
    })
    .join("");
}

function renderRelatedGroup(
  heading: string,
  items: RelatedLink[],
  kind: string,
): string {
  if (!items || items.length === 0) return "";
  return `
    <div class="rr-related-group" data-related-kind="${escapeHtml(kind)}">
      <h3>${escapeHtml(heading)}</h3>
      <ul>
        ${items
          .map(
            (item) =>
              `<li><a href="${escapeHtml(resolveSiteUrl(item.href))}">${escapeHtml(item.label)} →</a></li>`,
          )
          .join("")}
      </ul>
    </div>
  `;
}

function renderActiveArticle(scrollHash = false): void {
  if (!articlePanelEl) return;
  const article = articles.find((a) => a.id === activeArticleId) ?? articles[0];
  if (!article) {
    articlePanelEl.innerHTML =
      '<p class="rr-loading">No research articles found.</p>';
    return;
  }
  activeArticleId = article.id;
  renderSidebar();

  const claimsHtml = article.claims
    .map(
      (claim) => `
        <div class="rr-claim-card" data-claim-id="${escapeHtml(claim.id)}">
          <div class="rr-claim-label">${escapeHtml(claim.label)}</div>
          <div class="rr-claim-value">${escapeHtml(claim.formattedValue)}</div>
          <p class="rr-claim-context">${escapeHtml(claim.context)}</p>
          <div class="rr-claim-links">
            <a data-claim-link="data" href="${escapeHtml(resolveSiteUrl(claim.dataHref))}">Data</a>
            <a data-claim-link="methodology" href="${escapeHtml(resolveSiteUrl(claim.methodologyHref))}">Methodology</a>
            <a data-claim-link="runnable" href="${escapeHtml(resolveSiteUrl(claim.runnableHref))}">Run Experiment →</a>
          </div>
        </div>
      `,
    )
    .join("");

  const tagsHtml = article.tags
    .map((t) => `<span class="rr-tag">${escapeHtml(t)}</span>`)
    .join("");

  articlePanelEl.innerHTML = `
    <header class="rr-article-head">
      <div class="rr-article-eyebrow">
        <span class="rr-topic-pill">${escapeHtml(article.topic)}</span>
        <span class="rr-article-id">${escapeHtml(article.id)}</span>
      </div>
      <h2 class="rr-article-title">${escapeHtml(article.title)}</h2>
      <p class="rr-article-summary">${escapeHtml(article.summary)}</p>
      <div class="rr-tags">${tagsHtml}</div>
    </header>

    <section class="rr-claims-strip" aria-label="Verified numerical claims">
      <div class="rr-section-label">Verified Dataset Claims (${article.claims.length})</div>
      <div class="rr-claims-grid">${claimsHtml}</div>
    </section>

    <section class="rr-article-body docs-prose">
      ${article.html}
    </section>

    <section class="rr-related-grid" aria-label="Runnable experiments, benchmarks, and guides">
      ${renderRelatedGroup("Runnable Experiments", article.experiments, "experiments")}
      ${renderRelatedGroup("Study Sweeps & Benchmarks", article.benchmarks, "benchmarks")}
      ${renderRelatedGroup("Documentation Guides", article.guides, "guides")}
    </section>
  `;

  if (scrollHash && window.location.hash) {
    const targetId = window.location.hash.slice(1);
    const target = document.getElementById(targetId);
    if (target) {
      target.scrollIntoView({ behavior: "auto" });
    }
  }
}

function openArticle(id: string, pushUrl = true): void {
  const match = articles.find((a) => a.id === id);
  if (!match) return;
  activeArticleId = match.id;
  if (pushUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("article", match.id);
    url.hash = "";
    window.history.pushState({ article: match.id }, "", url.toString());
  }
  renderActiveArticle(false);
}

const onNavClick = (ev: MouseEvent) => {
  const anchor = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
    "a[data-article-id]",
  );
  if (!anchor) return;
  if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  const id = anchor.dataset.articleId;
  if (!id) return;
  ev.preventDefault();
  openArticle(id, true);
};

const onPopState = () => {
  const req = getRequestedArticleId();
  if (req && articles.some((a) => a.id === req)) {
    activeArticleId = req;
    renderActiveArticle(true);
  }
};

navListEl?.addEventListener("click", onNavClick);
window.addEventListener("popstate", onPopState);

async function initResearchPage(): Promise<void> {
  try {
    const res = await fetch("articles.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bundle = (await res.json()) as ResearchArticlesBundle;
    articles = Array.isArray(bundle.articles) ? bundle.articles : [];
    const requested = getRequestedArticleId();
    activeArticleId =
      articles.find((a) => a.id === requested)?.id ?? articles[0]?.id ?? "";
    ready = true;
    renderActiveArticle(true);
  } catch (err) {
    console.error("Failed to load research articles:", err);
    if (articlePanelEl) {
      articlePanelEl.innerHTML =
        '<p class="rr-loading">Failed to load compiled research articles.</p>';
    }
  }
}

window.__gearboxResearchTest = {
  getState() {
    const active = articles.find((a) => a.id === activeArticleId);
    return {
      ready,
      articleCount: articles.length,
      activeArticleId,
      activeClaimCount: active?.claims.length ?? 0,
    };
  },
  openArticle(id: string) {
    openArticle(id, false);
  },
  getClaimAudit() {
    const rows: Array<{
      articleId: string;
      id: string;
      metricPath: string;
      observedValue: number;
      dataHref: string;
      methodologyHref: string;
      runnableHref: string;
    }> = [];
    for (const art of articles) {
      for (const claim of art.claims) {
        rows.push({
          articleId: art.id,
          id: claim.id,
          metricPath: claim.metricPath,
          observedValue: claim.observedValue,
          dataHref: claim.dataHref,
          methodologyHref: claim.methodologyHref,
          runnableHref: claim.runnableHref,
        });
      }
    }
    return rows;
  },
  dispose() {
    if (disposed) return;
    disposed = true;
    navListEl?.removeEventListener("click", onNavClick);
    window.removeEventListener("popstate", onPopState);
  },
};

void initResearchPage();
