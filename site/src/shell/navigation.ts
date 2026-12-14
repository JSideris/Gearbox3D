export type SiteRoute =
  | "home"
  | "examples"
  | "benchmarks"
  | "compare"
  | "docs"
  | "research"
  | "releases";

const ROUTE_PATHS: Record<SiteRoute, string> = {
  home: "",
  examples: "examples/",
  benchmarks: "benchmarks/",
  compare: "compare/",
  docs: "docs/",
  research: "research/",
  releases: "releases/",
};

/**
 * Returns the relative root prefix declared by <meta name="gearbox-site-root">
 * ("." on root index.html, ".." on subroute pages).
 */
export function getSiteRoot(): string {
  if (typeof document === "undefined") return ".";
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="gearbox-site-root"]',
  );
  const raw = meta?.content?.trim() || ".";
  return raw.replace(/\/+$/, "") || ".";
}

/**
 * Resolves a site-internal path strictly as a relative URL (never root-relative "/..."),
 * so every link works identically under "/" and "/Gearbox3D/".
 */
export function resolveSiteUrl(relativePath: string): string {
  if (/^https?:\/\//i.test(relativePath) || relativePath.startsWith("#")) {
    return relativePath;
  }
  const clean = relativePath.replace(/^\/+/, "").replace(/^\.\//, "");
  const root = getSiteRoot();
  if (!clean) {
    return root === "." ? "./" : `${root}/`;
  }
  return root === "." ? clean : `${root}/${clean}`;
}

/**
 * Wires shared header navigation links and marks the active route with aria-current="page".
 */
export function initSiteNavigation(activeRoute: SiteRoute): void {
  if (typeof document === "undefined") return;

  const navLinks = document.querySelectorAll<HTMLAnchorElement>(
    "header nav a[data-route]",
  );
  for (const link of navLinks) {
    const route = link.dataset.route as SiteRoute | undefined;
    if (!route || !(route in ROUTE_PATHS)) continue;
    link.href = resolveSiteUrl(ROUTE_PATHS[route]);
    if (route === activeRoute) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  for (const brand of document.querySelectorAll<HTMLAnchorElement>(
    "a.brand[data-home-link]",
  )) {
    brand.href = resolveSiteUrl("");
  }
}

/**
 * Wires declarative [data-copy="<selector>"] buttons with accessible clipboard feedback.
 */
export function initCopyButtons(): void {
  if (typeof document === "undefined") return;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-copy]",
  )) {
    const feedback =
      button.id === "copy" ? button : document.createElement("span");
    if (feedback !== button) button.append(feedback);
    feedback.setAttribute("aria-live", "polite");
    const initial = feedback.textContent ?? "";
    let timer: ReturnType<typeof setTimeout> | undefined;

    button.onclick = async () => {
      const selector = button.dataset.copy;
      if (!selector) return;
      const target = document.querySelector(selector);
      if (!target) return;
      const text = target.textContent ?? "";
      try {
        await navigator.clipboard.writeText(text);
        feedback.textContent = "Copied!";
      } catch {
        window.getSelection()?.selectAllChildren(target);
        feedback.textContent = "Selected";
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        feedback.textContent = initial;
      }, 1800);
    };
  }
}
