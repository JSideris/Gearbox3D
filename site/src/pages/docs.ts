import { PLAYGROUND_PRESETS } from "../docs/playground-presets.js";
import { searchDocsIndex } from "../docs/search.js";
import type {
  ApiMemberEntry,
  ApiReferenceV1,
  ApiSymbolEntry,
  CompiledGuide,
  CompiledGuidesBundle,
  DocsManifestV1,
  SearchIndexV1,
  SearchResult,
  SearchScope,
} from "../docs/types.js";
import type { TrackedResourceCounts } from "../renderer/types.js";
import { initSiteNavigation, resolveSiteUrl } from "../shell/navigation.js";
import { DocsPlaygroundView } from "./docs/playground-view.js";

const REPO_BLOB_BASE = "https://github.com/JSideris/Gearbox3D/blob/master/";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function fetchJson<T>(relPath: string): Promise<T> {
  const res = await fetch(resolveSiteUrl(relPath));
  if (!res.ok) {
    throw new Error(`Failed to fetch ${relPath}: HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

class DocsPortalApp {
  private manifest!: DocsManifestV1;
  private guides: CompiledGuide[] = [];
  private guideById = new Map<string, CompiledGuide>();
  private apiRef!: ApiReferenceV1;
  private symbolById = new Map<string, ApiSymbolEntry>();
  private memberOwnerById = new Map<
    string,
    { symbol: ApiSymbolEntry; member: ApiMemberEntry }
  >();
  private searchIndex!: SearchIndexV1;

  private ready = false;
  private view: "guide" | "api" | "playground" = "guide";
  private activeId = "overview";
  private playground: DocsPlaygroundView | null = null;
  private searchResults: SearchResult[] = [];
  private activeSearchIdx = -1;
  private disposed = false;

  private readonly cleanupFns: Array<() => void> = [];

  private readonly searchInput =
    document.querySelector<HTMLInputElement>("#docs-search");
  private readonly searchScopeSel =
    document.querySelector<HTMLSelectElement>("#docs-search-scope");
  private readonly searchResultsEl = document.querySelector<HTMLElement>(
    "#docs-search-results",
  );
  private readonly versionBadge = document.querySelector<HTMLElement>(
    "#docs-version-badge",
  );
  private readonly sidebar =
    document.querySelector<HTMLElement>("#docs-sidebar");
  private readonly backdrop =
    document.querySelector<HTMLElement>("#docs-backdrop");
  private readonly toggleNavBtn =
    document.querySelector<HTMLButtonElement>("#docs-toggle-nav");
  private readonly closeNavBtn =
    document.querySelector<HTMLButtonElement>("#docs-close-nav");
  private readonly navGuidesEl =
    document.querySelector<HTMLElement>("#docs-nav-guides");
  private readonly navApiEl =
    document.querySelector<HTMLElement>("#docs-nav-api");
  private readonly navPlaygroundEl = document.querySelector<HTMLElement>(
    "#docs-nav-playground",
  );
  private readonly navMachineEl =
    document.querySelector<HTMLElement>("#docs-nav-machine");
  private readonly contentEl =
    document.querySelector<HTMLElement>("#docs-content");
  private readonly tocEl = document.querySelector<HTMLElement>("#docs-toc");

  private addTrackedListener(
    target: EventTarget | null,
    event: string,
    handler: EventListenerOrEventListenerObject,
  ): void {
    if (!target) return;
    target.addEventListener(event, handler);
    this.cleanupFns.push(() => target.removeEventListener(event, handler));
  }

  async init(): Promise<void> {
    initSiteNavigation("docs");

    const [manifest, guidesBundle, apiRef, searchIndex] = await Promise.all([
      fetchJson<DocsManifestV1>("docs/manifest.json"),
      fetchJson<CompiledGuidesBundle>("docs/guides.json"),
      fetchJson<ApiReferenceV1>("docs/api.json"),
      fetchJson<SearchIndexV1>("docs/search-index.json"),
    ]);

    if (this.disposed) return;

    this.manifest = manifest;
    this.guides = guidesBundle.guides;
    for (const g of this.guides) {
      this.guideById.set(g.id, g);
    }

    this.apiRef = apiRef;
    for (const sym of apiRef.symbols) {
      this.symbolById.set(sym.id, sym);
      if (sym.members) {
        for (const m of sym.members) {
          this.memberOwnerById.set(m.id, { symbol: sym, member: m });
        }
      }
    }
    this.searchIndex = searchIndex;

    if (this.versionBadge) {
      this.versionBadge.textContent = manifest.version;
    }

    this.renderSidebar();
    this.bindGlobalEvents();
    this.ready = true;
    this.exposeTestHook();

    await this.routeFromUrl(false);
  }

  private renderSidebar(): void {
    if (this.navGuidesEl) {
      this.navGuidesEl.innerHTML = this.manifest.sections
        .map((sec) => {
          const items = sec.guideIds
            .map((gid) => {
              const g = this.guideById.get(gid);
              if (!g) return "";
              return `<li><a class="docs-nav-link" data-nav-doc="${escapeHtml(g.id)}" href="?doc=${encodeURIComponent(g.id)}">${escapeHtml(g.title)}</a></li>`;
            })
            .join("");
          return `<div class="docs-nav-section-title">${escapeHtml(sec.title)}</div><ul class="docs-nav-list">${items}</ul>`;
        })
        .join("");
    }

    if (this.navApiEl) {
      const grouped = this.apiRef.groups
        .map((grp) => {
          const syms = this.apiRef.symbols.filter((s) => s.group === grp);
          if (syms.length === 0) return "";
          const items = syms
            .slice(0, 20)
            .map(
              (s) =>
                `<li><a class="docs-nav-link" data-nav-api="${escapeHtml(s.id)}" href="?api=${encodeURIComponent(s.id)}">${escapeHtml(s.name)}</a></li>`,
            )
            .join("");
          return `<div class="docs-nav-section-title">${escapeHtml(grp)}</div><ul class="docs-nav-list">${items}</ul>`;
        })
        .join("");
      this.navApiEl.innerHTML =
        `<ul class="docs-nav-list"><li><a class="docs-nav-link" data-nav-api="index" href="?api=index">All API Symbols (${this.apiRef.symbols.length})</a></li></ul>` +
        grouped;
    }

    if (this.navPlaygroundEl) {
      const items = PLAYGROUND_PRESETS.map(
        (p) =>
          `<li><a class="docs-nav-link" data-nav-pg="${escapeHtml(p.id)}" href="?playground=${encodeURIComponent(p.id)}">${escapeHtml(p.title)}</a></li>`,
      ).join("");
      this.navPlaygroundEl.innerHTML = `<div class="docs-nav-section-title">Parameter Playground</div><ul class="docs-nav-list">${items}</ul>`;
    }

    if (this.navMachineEl) {
      const items = this.manifest.machineReadableFiles
        .map(
          (f) =>
            `<li><a class="docs-nav-link" href="${escapeHtml(f.href)}">${escapeHtml(f.label)}</a></li>`,
        )
        .join("");
      this.navMachineEl.innerHTML = `<div class="docs-nav-section-title">Machine-Readable</div><ul class="docs-nav-list">${items}</ul>`;
    }
  }

  private setDrawerOpen(open: boolean): void {
    if (!this.sidebar || !this.backdrop || !this.toggleNavBtn) return;
    this.sidebar.classList.toggle("open", open);
    this.backdrop.hidden = !open;
    this.toggleNavBtn.setAttribute("aria-expanded", String(open));
  }

  private bindGlobalEvents(): void {
    this.addTrackedListener(this.toggleNavBtn, "click", () => {
      const isOpen = this.sidebar?.classList.contains("open") ?? false;
      this.setDrawerOpen(!isOpen);
    });
    this.addTrackedListener(this.closeNavBtn, "click", () => {
      this.setDrawerOpen(false);
    });
    this.addTrackedListener(this.backdrop, "click", () => {
      this.setDrawerOpen(false);
    });

    // Quick jump pills
    for (const btn of document.querySelectorAll<HTMLButtonElement>(
      "[data-docs-jump]",
    )) {
      this.addTrackedListener(btn, "click", () => {
        const target = btn.dataset.docsJump;
        if (target === "guides") {
          this.openGuide("overview", true);
        } else if (target === "api") {
          this.openApi("index", true);
        } else if (target === "playground") {
          void this.openPlayground(PLAYGROUND_PRESETS[0].id, true);
        }
      });
    }

    // Intercept in-docs ?doc= / ?api= / ?playground= links for instant SPA transitions
    this.addTrackedListener(document, "click", (ev) => {
      const target = ev.target as HTMLElement | null;
      const link = target?.closest("a") as HTMLAnchorElement | null;
      if (!link) return;
      const rawHref = link.getAttribute("href");
      if (!rawHref || !rawHref.startsWith("?")) return;
      const me = ev as MouseEvent;
      if (me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
      ev.preventDefault();
      this.hideSearchResults();
      this.setDrawerOpen(false);
      const [qs, hash] = rawHref.split("#");
      const params = new URLSearchParams(qs);
      if (params.has("doc")) {
        this.openGuide(params.get("doc") || "overview", true, hash);
      } else if (params.has("api")) {
        this.openApi(params.get("api") || "index", true);
      } else if (params.has("playground")) {
        void this.openPlayground(
          params.get("playground") || PLAYGROUND_PRESETS[0].id,
          true,
        );
      }
    });

    // Live search
    const runSearchUi = () => {
      const q = this.searchInput?.value ?? "";
      const scope = (this.searchScopeSel?.value as SearchScope) ?? "all";
      if (!q.trim()) {
        this.hideSearchResults();
        return;
      }
      this.searchResults = searchDocsIndex(this.searchIndex, q, scope, 20);
      this.activeSearchIdx = this.searchResults.length > 0 ? 0 : -1;
      this.renderSearchDropdown();
    };

    this.addTrackedListener(this.searchInput, "input", runSearchUi);
    this.addTrackedListener(this.searchScopeSel, "change", runSearchUi);
    this.addTrackedListener(this.searchInput, "focus", () => {
      if (this.searchInput?.value.trim()) runSearchUi();
    });

    this.addTrackedListener(this.searchInput, "keydown", (ev) => {
      const ke = ev as KeyboardEvent;
      if (ke.key === "Escape") {
        this.hideSearchResults();
        this.searchInput?.blur();
      } else if (ke.key === "ArrowDown") {
        if (this.searchResults.length > 0) {
          ke.preventDefault();
          this.activeSearchIdx =
            (this.activeSearchIdx + 1) % this.searchResults.length;
          this.renderSearchDropdown();
        }
      } else if (ke.key === "ArrowUp") {
        if (this.searchResults.length > 0) {
          ke.preventDefault();
          this.activeSearchIdx =
            (this.activeSearchIdx - 1 + this.searchResults.length) %
            this.searchResults.length;
          this.renderSearchDropdown();
        }
      } else if (ke.key === "Enter" && this.activeSearchIdx >= 0) {
        const hit = this.searchResults[this.activeSearchIdx];
        if (hit) {
          ke.preventDefault();
          this.navigateToSearchResult(hit);
        }
      }
    });

    // Keyboard shortcut: "/" or Cmd/Ctrl+K focuses search
    this.addTrackedListener(window, "keydown", (ev) => {
      const ke = ev as KeyboardEvent;
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select";
      if ((ke.key === "/" && !inField) || ((ke.metaKey || ke.ctrlKey) && ke.key.toLowerCase() === "k")) {
        ke.preventDefault();
        this.searchInput?.focus();
        this.searchInput?.select();
      }
    });

    // Close search dropdown on outside click
    this.addTrackedListener(document, "click", (ev) => {
      const target = ev.target as Node | null;
      if (
        this.searchResultsEl &&
        !this.searchResultsEl.hidden &&
        target &&
        !this.searchResultsEl.contains(target) &&
        target !== this.searchInput &&
        target !== this.searchScopeSel
      ) {
        this.hideSearchResults();
      }
    });

    this.addTrackedListener(window, "popstate", () => {
      void this.routeFromUrl(false);
    });
  }

  private hideSearchResults(): void {
    if (this.searchResultsEl) {
      this.searchResultsEl.hidden = true;
    }
    this.activeSearchIdx = -1;
  }

  private navigateToSearchResult(hit: SearchResult): void {
    this.hideSearchResults();
    if (hit.kind === "guide") {
      this.openGuide(hit.targetId, true);
    } else if (hit.kind === "api") {
      this.openApi(hit.targetId, true);
    } else {
      window.location.href = hit.href;
    }
  }

  private renderSearchDropdown(): void {
    if (!this.searchResultsEl) return;
    if (this.searchResults.length === 0) {
      this.searchResultsEl.innerHTML = `<div class="docs-search-row"><span class="docs-search-row-excerpt">No matching guides, API symbols, or examples.</span></div>`;
      this.searchResultsEl.hidden = false;
      return;
    }

    this.searchResultsEl.innerHTML = this.searchResults
      .map((hit, idx) => {
        const activeCls = idx === this.activeSearchIdx ? " active" : "";
        const kindBadge = `<span class="docs-kind-badge docs-kind-${hit.kind}">${hit.kind}</span>`;
        const sigHtml = hit.signature
          ? `<div class="docs-search-row-sig">${escapeHtml(hit.signature)}</div>`
          : "";
        const exAction =
          hit.kind !== "example" && hit.exampleHref
            ? `<a href="${escapeHtml(hit.exampleHref)}">Open Example →</a>`
            : "";
        return `
          <div class="docs-search-row${activeCls}" role="option" aria-selected="${idx === this.activeSearchIdx}">
            <div class="docs-search-row-head">
              <a class="docs-search-row-title" href="${escapeHtml(hit.href)}">${escapeHtml(hit.title)}</a>
              ${kindBadge}
            </div>
            ${sigHtml}
            <div class="docs-search-row-excerpt">${escapeHtml(hit.excerpt.slice(0, 140))}</div>
            <div class="docs-search-row-actions">
              <a href="${escapeHtml(hit.href)}">Open ${hit.kind === "api" ? "API" : hit.kind === "guide" ? "Guide" : "Scenario"} →</a>
              ${exAction}
            </div>
          </div>
        `;
      })
      .join("");
    this.searchResultsEl.hidden = false;
  }

  private updateUrl(query: string, push: boolean, hash?: string): void {
    if (!push) return;
    const next = `${query}${hash ? `#${hash}` : ""}`;
    try {
      window.history.pushState(null, "", next);
    } catch {
      // ignore in restricted contexts
    }
  }

  private syncNavHighlights(): void {
    for (const el of document.querySelectorAll<HTMLElement>(".docs-nav-link")) {
      el.removeAttribute("aria-current");
    }
    if (this.view === "guide") {
      document
        .querySelector(`[data-nav-doc="${CSS.escape(this.activeId)}"]`)
        ?.setAttribute("aria-current", "page");
    } else if (this.view === "api") {
      const topId = this.activeId.includes(".")
        ? this.activeId.split(".")[0]
        : this.activeId;
      document
        .querySelector(`[data-nav-api="${CSS.escape(topId)}"]`)
        ?.setAttribute("aria-current", "page");
    } else if (this.view === "playground") {
      document
        .querySelector(`[data-nav-pg="${CSS.escape(this.activeId)}"]`)
        ?.setAttribute("aria-current", "page");
    }
    for (const pill of document.querySelectorAll<HTMLButtonElement>(
      "[data-docs-jump]",
    )) {
      const target = pill.dataset.docsJump;
      const pressed =
        (target === "guides" && this.view === "guide") ||
        (target === "api" && this.view === "api") ||
        (target === "playground" && this.view === "playground");
      pill.setAttribute("aria-pressed", String(pressed));
    }
  }

  private disposePlaygroundIfMounted(): void {
    if (this.playground) {
      this.playground.dispose();
      this.playground = null;
    }
  }

  private async routeFromUrl(push: boolean): Promise<void> {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (q && this.searchInput) {
      this.searchInput.value = q;
      this.searchResults = searchDocsIndex(this.searchIndex, q, "all", 20);
      this.renderSearchDropdown();
    }
    if (params.has("playground")) {
      await this.openPlayground(
        params.get("playground") || PLAYGROUND_PRESETS[0].id,
        push,
      );
      return;
    }
    if (params.has("api")) {
      this.openApi(params.get("api") || "index", push);
      return;
    }
    const slug = params.get("doc") || "overview";
    const hash = window.location.hash.replace(/^#/, "") || undefined;
    this.openGuide(slug, push, hash);
  }

  openGuide(slug: string, push = true, anchor?: string): void {
    this.hideSearchResults();
    this.disposePlaygroundIfMounted();
    const guide = this.guideById.get(slug) ?? this.guides[0];
    if (!guide || !this.contentEl) return;

    this.view = "guide";
    this.activeId = guide.id;
    this.updateUrl(`?doc=${encodeURIComponent(guide.id)}`, push, anchor);
    this.syncNavHighlights();

    const idx = this.guides.findIndex((g) => g.id === guide.id);
    const prevGuide = idx > 0 ? this.guides[idx - 1] : null;
    const nextGuide = idx < this.guides.length - 1 ? this.guides[idx + 1] : null;

    const actionChips: string[] = [];
    for (const ex of guide.examples) {
      actionChips.push(
        `<a class="docs-action-chip docs-action-chip-primary" href="../examples/?scene=${encodeURIComponent(ex.id)}&amp;preset=reference&amp;seed=1">Run: ${escapeHtml(ex.label)} →</a>`,
      );
      actionChips.push(
        `<a class="docs-action-chip" href="../examples/?scene=${encodeURIComponent(ex.id)}&amp;tab=source">Source: ${escapeHtml(ex.id)}</a>`,
      );
    }
    for (const bm of guide.benchmarks) {
      actionChips.push(
        `<a class="docs-action-chip" href="../benchmarks/?workload=${encodeURIComponent(bm.id)}">Benchmark: ${escapeHtml(bm.label)}</a>`,
      );
    }
    for (const sym of guide.api.slice(0, 4)) {
      actionChips.push(
        `<a class="docs-action-chip" href="?api=${encodeURIComponent(sym)}">API: ${escapeHtml(sym)}</a>`,
      );
    }

    const tagsHtml = guide.tags
      .map((t) => `<span class="docs-tag">${escapeHtml(t)}</span>`)
      .join("");

    this.contentEl.innerHTML = `
      <div class="docs-breadcrumbs">
        <span>${escapeHtml(guide.section)}</span>
        <span>/</span>
        <span>${escapeHtml(this.manifest.version)}</span>
        <span>·</span>
        <a href="${escapeHtml(REPO_BLOB_BASE + guide.sourceFile)}" target="_blank" rel="noopener noreferrer">${escapeHtml(guide.sourceFile)} ↗</a>
      </div>
      <div class="docs-tags">${tagsHtml}</div>
      ${actionChips.length > 0 ? `<div class="docs-action-strip">${actionChips.join("")}</div>` : ""}
      <div class="docs-article-body">${guide.html}</div>
      <nav class="docs-pager" aria-label="Guide pagination">
        ${prevGuide ? `<a class="docs-btn" href="?doc=${encodeURIComponent(prevGuide.id)}">← ${escapeHtml(prevGuide.title)}</a>` : `<span></span>`}
        ${nextGuide ? `<a class="docs-btn" href="?doc=${encodeURIComponent(nextGuide.id)}">${escapeHtml(nextGuide.title)} →</a>` : `<span></span>`}
      </nav>
    `;

    // Bind copy buttons on rendered snippets
    for (const btn of this.contentEl.querySelectorAll<HTMLButtonElement>(
      "[data-copy-snippet]",
    )) {
      const sIdx = Number(btn.dataset.copySnippet);
      const snippet = guide.snippets[sIdx];
      if (!snippet) continue;
      btn.onclick = () => {
        navigator.clipboard?.writeText(snippet.code).catch(() => {});
        const orig = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      };
    }

    if (this.tocEl) {
      if (guide.toc.length > 0) {
        this.tocEl.innerHTML =
          `<div class="docs-toc-title">On This Page</div>` +
          guide.toc
            .map(
              (item) =>
                `<a class="toc-l${item.level}" href="#${escapeHtml(item.id)}">${escapeHtml(item.text)}</a>`,
            )
            .join("");
      } else {
        this.tocEl.innerHTML = "";
      }
    }

    if (anchor) {
      document.getElementById(anchor)?.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }

  openApi(symbolOrMemberId: string, push = true): void {
    this.hideSearchResults();
    this.disposePlaygroundIfMounted();
    if (!this.contentEl) return;

    this.view = "api";
    this.activeId = symbolOrMemberId || "index";
    this.updateUrl(`?api=${encodeURIComponent(this.activeId)}`, push);
    this.syncNavHighlights();

    if (this.activeId === "index") {
      this.renderApiDirectory();
      return;
    }

    // Resolve top-level symbol or Class.member
    let sym = this.symbolById.get(this.activeId);
    let focusedMember: ApiMemberEntry | null = null;
    if (!sym) {
      const hit = this.memberOwnerById.get(this.activeId);
      if (hit) {
        sym = hit.symbol;
        focusedMember = hit.member;
      }
    }
    if (!sym) {
      this.renderApiDirectory();
      return;
    }

    const activeEntry = focusedMember ?? sym;
    const primaryExample =
      activeEntry.relatedScenarios[0] ?? sym.relatedScenarios[0];
    const primaryGuide =
      activeEntry.relatedGuides[0] ?? sym.relatedGuides[0];
    const primaryBenchmark =
      activeEntry.relatedBenchmarks[0] ?? sym.relatedBenchmarks[0];

    const actionChips: string[] = [];
    if (primaryExample) {
      actionChips.push(
        `<a class="docs-action-chip docs-action-chip-primary" data-api-example-link href="../examples/?scene=${encodeURIComponent(primaryExample)}&amp;preset=reference&amp;seed=1">Open Working Example →</a>`,
      );
      actionChips.push(
        `<a class="docs-action-chip" href="../examples/?scene=${encodeURIComponent(primaryExample)}&amp;tab=source">View Example Source</a>`,
      );
    }
    if (primaryGuide) {
      actionChips.push(
        `<a class="docs-action-chip" href="?doc=${encodeURIComponent(primaryGuide)}">Related Guide: ${escapeHtml(primaryGuide)}</a>`,
      );
    }
    if (primaryBenchmark) {
      actionChips.push(
        `<a class="docs-action-chip" href="../benchmarks/?workload=${encodeURIComponent(primaryBenchmark)}">Benchmark: ${escapeHtml(primaryBenchmark)}</a>`,
      );
    }
    actionChips.push(
      `<a class="docs-action-chip" href="?api=index">All API Symbols</a>`,
    );

    const focusedBanner = focusedMember
      ? `
        <section class="docs-api-member highlighted" id="${escapeHtml(focusedMember.id)}">
          <div class="docs-breadcrumbs">
            <span>Focused Member</span>
            <span>·</span>
            <a href="${escapeHtml(`${REPO_BLOB_BASE}${focusedMember.sourceFile}#L${focusedMember.line}`)}" target="_blank" rel="noopener noreferrer">${escapeHtml(focusedMember.sourceFile)}#L${focusedMember.line} ↗</a>
          </div>
          <code class="docs-api-member-sig">${escapeHtml(focusedMember.signature)}</code>
          <p>${escapeHtml(focusedMember.summary)}</p>
          ${focusedMember.defaults ? `<p><strong>Defaults:</strong> <code>${escapeHtml(focusedMember.defaults)}</code></p>` : ""}
          ${focusedMember.units ? `<p><strong>Units:</strong> ${escapeHtml(focusedMember.units)}</p>` : ""}
        </section>
      `
      : "";

    const membersHtml =
      sym.members && sym.members.length > 0
        ? `
          <h2>Public Members (${sym.members.length})</h2>
          ${sym.members
            .map((m) => {
              const isFocus = focusedMember?.id === m.id;
              const mEx = m.relatedScenarios[0];
              return `
                <section class="docs-api-member${isFocus ? " highlighted" : ""}" id="${escapeHtml(m.id)}">
                  <div class="docs-breadcrumbs">
                    <span>${escapeHtml(m.kind)}</span>
                    <span>·</span>
                    <a href="?api=${encodeURIComponent(m.id)}">${escapeHtml(m.qualifiedName)}</a>
                    <span>·</span>
                    <a href="${escapeHtml(`${REPO_BLOB_BASE}${m.sourceFile}#L${m.line}`)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.sourceFile)}#L${m.line} ↗</a>
                  </div>
                  <code class="docs-api-member-sig">${escapeHtml(m.signature)}</code>
                  <p>${escapeHtml(m.summary)}</p>
                  ${m.defaults ? `<p><strong>Defaults:</strong> <code>${escapeHtml(m.defaults)}</code></p>` : ""}
                  ${m.units ? `<p><strong>Units:</strong> ${escapeHtml(m.units)}</p>` : ""}
                  ${
                    mEx
                      ? `<div class="docs-search-row-actions"><a href="../examples/?scene=${encodeURIComponent(mEx)}&amp;preset=reference&amp;seed=1">Open Working Example (${escapeHtml(mEx)}) →</a></div>`
                      : ""
                  }
                </section>
              `;
            })
            .join("")}
        `
        : "";

    this.contentEl.innerHTML = `
      <div class="docs-breadcrumbs">
        <a href="?api=index">API Reference</a>
        <span>/</span>
        <span>${escapeHtml(sym.group)}</span>
        <span>/</span>
        <span>${escapeHtml(this.apiRef.version)}</span>
      </div>
      <h1>${escapeHtml(focusedMember ? focusedMember.qualifiedName : sym.name)}</h1>
      <p class="docs-lead">${escapeHtml(activeEntry.summary)}</p>
      <div class="docs-action-strip">${actionChips.join("")}</div>

      <div class="docs-api-meta-grid">
        <div><strong>Kind:</strong> <code>${escapeHtml(activeEntry.kind)}</code></div>
        <div><strong>Source:</strong> <a href="${escapeHtml(`${REPO_BLOB_BASE}${activeEntry.sourceFile}#L${activeEntry.line}`)}" target="_blank" rel="noopener noreferrer">${escapeHtml(activeEntry.sourceFile)}#L${activeEntry.line} ↗</a></div>
        ${activeEntry.defaults ? `<div><strong>Defaults:</strong> <code>${escapeHtml(activeEntry.defaults)}</code></div>` : ""}
        ${activeEntry.units ? `<div><strong>Units:</strong> ${escapeHtml(activeEntry.units)}</div>` : ""}
      </div>

      ${focusedBanner}

      <h2>Declaration Signature</h2>
      <div class="docs-code-block">
        <div class="docs-code-head"><span class="docs-code-lang">TYPESCRIPT</span><span class="docs-code-badge docs-code-badge-compile">Generated from ${escapeHtml(sym.sourceFile)}</span></div>
        <pre><code>${escapeHtml(sym.signature)}</code></pre>
      </div>

      ${membersHtml}
    `;

    if (this.tocEl) {
      const tocMembers = (sym.members ?? []).slice(0, 28);
      this.tocEl.innerHTML =
        `<div class="docs-toc-title">${escapeHtml(sym.name)} Members</div>` +
        tocMembers
          .map(
            (m) =>
              `<a href="#${escapeHtml(m.id)}">${escapeHtml(m.name)}</a>`,
          )
          .join("");
    }

    if (focusedMember) {
      document.getElementById(focusedMember.id)?.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }

  private renderApiDirectory(): void {
    if (!this.contentEl) return;
    const sections = this.apiRef.groups
      .map((grp) => {
        const syms = this.apiRef.symbols.filter((s) => s.group === grp);
        if (syms.length === 0) return "";
        const cards = syms
          .map(
            (s) => `
              <a class="docs-api-card" href="?api=${encodeURIComponent(s.id)}">
                <div class="docs-search-row-head">
                  <strong>${escapeHtml(s.name)}</strong>
                  <span class="docs-kind-badge docs-kind-api">${escapeHtml(s.kind)}</span>
                </div>
                <span class="docs-search-row-excerpt">${escapeHtml(s.summary)}</span>
                <span class="docs-search-row-sig">${escapeHtml(s.sourceFile)}#L${s.line}</span>
              </a>
            `,
          )
          .join("");
        return `<h2 id="group-${escapeHtml(grp.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}">${escapeHtml(grp)} (${syms.length})</h2><div class="docs-api-grid">${cards}</div>`;
      })
      .join("");

    this.contentEl.innerHTML = `
      <div class="docs-breadcrumbs">
        <span>Generated API Reference</span>
        <span>·</span>
        <span>${escapeHtml(this.apiRef.version)}</span>
        <span>·</span>
        <span>${this.apiRef.symbols.length} public exports</span>
      </div>
      <h1>TypeScript API Reference</h1>
      <p class="docs-lead">
        Extracted directly from <code>typescript/src/gearbox.ts</code> via the TypeScript Compiler API at build time, with source line links and direct working examples.
      </p>
      <div class="docs-action-strip">
        <a class="docs-action-chip" href="api.json">Download api.json</a>
        <a class="docs-action-chip" href="llms.txt">llms.txt</a>
        <a class="docs-action-chip" href="llms-full.txt">llms-full.txt</a>
      </div>
      ${sections}
    `;

    if (this.tocEl) {
      this.tocEl.innerHTML =
        `<div class="docs-toc-title">API Groups</div>` +
        this.apiRef.groups
          .map(
            (grp) =>
              `<a href="#group-${escapeHtml(grp.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}">${escapeHtml(grp)}</a>`,
          )
          .join("");
    }
    window.scrollTo(0, 0);
  }

  async openPlayground(presetId: string, push = true): Promise<void> {
    this.hideSearchResults();
    if (!this.contentEl) return;
    this.view = "playground";
    this.activeId = presetId;
    this.updateUrl(`?playground=${encodeURIComponent(presetId)}`, push);
    this.syncNavHighlights();

    if (this.tocEl) {
      this.tocEl.innerHTML =
        `<div class="docs-toc-title">Playground Presets</div>` +
        PLAYGROUND_PRESETS.map(
          (p) =>
            `<a href="?playground=${encodeURIComponent(p.id)}">${escapeHtml(p.title)}</a>`,
        ).join("");
    }

    if (!this.playground) {
      this.playground = new DocsPlaygroundView({
        container: this.contentEl,
        onSelectPreset: (nextId) => {
          void this.openPlayground(nextId, true);
        },
        onOpenGuide: (slug) => {
          this.openGuide(slug, true);
        },
      });
    }
    await this.playground.mount(presetId);
    window.scrollTo(0, 0);
  }

  getResourceCounts(): TrackedResourceCounts {
    const pg = this.playground
      ? this.playground.getResourceCounts()
      : { geometries: 0, materials: 0, textures: 0, listeners: 0, observers: 0 };
    return {
      ...pg,
      listeners: pg.listeners + this.cleanupFns.length,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.disposePlaygroundIfMounted();
    for (const fn of this.cleanupFns) {
      fn();
    }
    this.cleanupFns.length = 0;
  }

  private exposeTestHook(): void {
    window.__gearboxDocsTest = {
      getState: () => ({
        ready: this.ready,
        version: this.manifest.version,
        view: this.view,
        activeId: this.activeId,
        guideCount: this.guides.length,
        apiSymbolCount: this.apiRef.symbols.length,
        playgroundPresetId: this.playground?.getPresetId() ?? null,
        playgroundStep: this.playground?.getStep() ?? 0,
      }),
      search: (query, scope = "all") =>
        searchDocsIndex(this.searchIndex, query, scope, 24).map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          href: r.href,
          exampleHref: r.exampleHref,
        })),
      openGuide: (slug) => this.openGuide(slug, true),
      openApi: (symbolId) => this.openApi(symbolId, true),
      openPlayground: (presetId) => this.openPlayground(presetId, true),
      setPlaygroundParam: (key, value) => {
        this.playground?.setParam(key, value);
      },
      stepPlayground: (steps) =>
        this.playground
          ? this.playground.stepMany(steps)
          : { step: 0, readouts: {}, code: "" },
      getResourceCounts: () => this.getResourceCounts(),
      dispose: () => this.dispose(),
    };
  }
}

const app = new DocsPortalApp();
app.init().catch((err) => {
  console.error("Failed to initialize Docs portal:", err);
  const el = document.querySelector<HTMLElement>("#docs-content");
  if (el) {
    el.innerHTML = `<p class="docs-callout">Failed to load documentation artifacts: ${escapeHtml(String(err))}</p>`;
  }
});
