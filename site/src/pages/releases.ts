import { initSiteNavigation, resolveSiteUrl } from "../shell/navigation.js";

interface ReleaseDownloadEntry {
  id: string;
  label: string;
  description: string;
  href: string;
  format: string;
  bytes: number;
  sha256: string;
  available: boolean;
}

interface ReleaseComparisonEntry {
  id: string;
  label: string;
  description: string;
  href: string;
}

interface ReleaseNoteEntry {
  version: string;
  tag: string;
  date: string;
  status: string;
  summary: string;
  highlights: string[];
  knownLimitations: string[];
}

interface ReleasesManifest {
  schemaVersion: number;
  generatedAt: string;
  packageVersion: string;
  gitCommit: string;
  toolchain: string;
  limitationsHref: string;
  releases: ReleaseNoteEntry[];
  downloads: ReleaseDownloadEntry[];
  comparisons: ReleaseComparisonEntry[];
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

initSiteNavigation("releases");

let manifest: ReleasesManifest | null = null;
let ready = false;

const provenanceBarEl = document.querySelector<HTMLElement>(
  "#releases-provenance-bar",
);
const downloadsBodyEl = document.querySelector<HTMLElement>(
  "#releases-downloads-body",
);
const compareGridEl = document.querySelector<HTMLElement>(
  "#releases-compare-grid",
);
const changelogListEl = document.querySelector<HTMLElement>(
  "#releases-changelog-list",
);

function renderReleases(data: ReleasesManifest): void {
  if (provenanceBarEl) {
    provenanceBarEl.innerHTML = `
      <div class="rr-prov-grid">
        <div><span>Package</span><strong>v${escapeHtml(data.packageVersion)}</strong></div>
        <div><span>Git Commit</span><code>${escapeHtml(data.gitCommit.slice(0, 12))}</code></div>
        <div><span>Toolchain</span><code>${escapeHtml(data.toolchain)}</code></div>
        <div><span>Built At</span><code>${escapeHtml(data.generatedAt)}</code></div>
      </div>
    `;
  }

  if (downloadsBodyEl) {
    downloadsBodyEl.innerHTML = data.downloads
      .map((dl) => {
        const resolvedHref = resolveSiteUrl(dl.href);
        const shaShort =
          dl.sha256 && dl.sha256 !== "missing"
            ? `${dl.sha256.slice(0, 16)}…${dl.sha256.slice(-8)}`
            : "unavailable";
        return `
          <tr data-download-id="${escapeHtml(dl.id)}">
            <td>
              <div class="rr-dl-title">${escapeHtml(dl.label)}</div>
              <div class="rr-dl-desc">${escapeHtml(dl.description)}</div>
            </td>
            <td><code>${escapeHtml(dl.format)}</code></td>
            <td>${escapeHtml(formatBytes(dl.bytes))}</td>
            <td><code class="rr-sha" title="${escapeHtml(dl.sha256)}">${escapeHtml(shaShort)}</code></td>
            <td>
              ${
                dl.available
                  ? `<a class="pill-btn btn-xs" href="${escapeHtml(resolvedHref)}" download>Download ↓</a>`
                  : `<span class="rr-muted">Unavailable</span>`
              }
            </td>
          </tr>
        `;
      })
      .join("");
  }

  if (compareGridEl) {
    compareGridEl.innerHTML = data.comparisons
      .map(
        (cmp) => `
          <article class="rr-compare-card" data-compare-id="${escapeHtml(cmp.id)}">
            <h3>${escapeHtml(cmp.label)}</h3>
            <p>${escapeHtml(cmp.description)}</p>
            <a class="btn primary rr-compact-btn" href="${escapeHtml(resolveSiteUrl(cmp.href))}">Launch in Compare →</a>
          </article>
        `,
      )
      .join("");
  }

  if (changelogListEl) {
    const limHref = resolveSiteUrl(data.limitationsHref);
    changelogListEl.innerHTML = data.releases
      .map(
        (rel) => `
          <article class="rr-release-card" data-release-version="${escapeHtml(rel.version)}">
            <div class="rr-release-head">
              <div>
                <span class="rr-topic-pill">${escapeHtml(rel.status)}</span>
                <h3>Gearbox3D ${escapeHtml(rel.tag)}</h3>
              </div>
              <span class="rr-release-date">${escapeHtml(rel.date)}</span>
            </div>
            <p class="rr-release-summary">${escapeHtml(rel.summary)}</p>
            <div class="rr-release-cols">
              <div>
                <h4>Highlights</h4>
                <ul>
                  ${rel.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}
                </ul>
              </div>
              <div>
                <h4>Known Limitations</h4>
                <ul>
                  ${rel.knownLimitations.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}
                </ul>
                <a class="rr-inline-link" href="${escapeHtml(limHref)}">Read full limitations documentation →</a>
              </div>
            </div>
          </article>
        `,
      )
      .join("");
  }
}

async function initReleasesPage(): Promise<void> {
  try {
    const res = await fetch("manifest.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    manifest = (await res.json()) as ReleasesManifest;
    ready = true;
    renderReleases(manifest);
  } catch (err) {
    console.error("Failed to load releases manifest:", err);
    if (provenanceBarEl) {
      provenanceBarEl.textContent = "Failed to load releases manifest.";
    }
  }
}

window.__gearboxReleasesTest = {
  getState() {
    return {
      ready,
      releaseCount: manifest?.releases.length ?? 0,
      latestVersion: manifest?.releases[0]?.version ?? "",
      downloadCount: manifest?.downloads.length ?? 0,
      comparisonCount: manifest?.comparisons.length ?? 0,
    };
  },
  getDownloads() {
    return (manifest?.downloads ?? []).map((dl) => ({
      id: dl.id,
      label: dl.label,
      href: resolveSiteUrl(dl.href),
      bytes: dl.bytes,
      sha256: dl.sha256,
      available: dl.available,
    }));
  },
  getComparisonLinks() {
    return (manifest?.comparisons ?? []).map((cmp) => ({
      id: cmp.id,
      label: cmp.label,
      href: resolveSiteUrl(cmp.href),
    }));
  },
  dispose() {
    // No persistent listeners or WebGL resources on static Releases page
  },
};

void initReleasesPage();
