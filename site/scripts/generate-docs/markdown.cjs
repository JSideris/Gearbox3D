"use strict";

const path = require("node:path");

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugifyHeading(text) {
  const plain = text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~]/g, "")
    .trim()
    .toLowerCase();
  const slug = plain
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "section";
}

function stripMarkdownToPlainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[>*_|~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseYamlFrontmatter(raw) {
  if (!raw.startsWith("---\n") && !raw.startsWith("---\r\n")) {
    return { data: {}, body: raw, bodyStartLine: 1 };
  }
  const lines = raw.split(/\r?\n/);
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) {
    return { data: {}, body: raw, bodyStartLine: 1 };
  }

  const data = {};
  let currentKey = null;
  let currentObj = null;

  const parseScalar = (v) => {
    const t = v.trim();
    if (
      (t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'"))
    ) {
      return t.slice(1, -1);
    }
    if (t === "true") return true;
    if (t === "false") return false;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (t.startsWith("[") && t.endsWith("]")) {
      const inner = t.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(",").map((item) => parseScalar(item));
    }
    return t;
  };

  for (let i = 1; i < endIdx; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;

    // Top-level key: value
    const topMatch = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (topMatch) {
      currentKey = topMatch[1];
      currentObj = null;
      const val = topMatch[2].trim();
      if (val === "") {
        data[currentKey] = [];
      } else {
        data[currentKey] = parseScalar(val);
      }
      continue;
    }

    // List item under currentKey
    const listObjMatch = /^\s+-\s+([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line);
    if (listObjMatch && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      currentObj = { [listObjMatch[1]]: parseScalar(listObjMatch[2]) };
      data[currentKey].push(currentObj);
      continue;
    }

    const listStrMatch = /^\s+-\s+(.+)$/.exec(line);
    if (listStrMatch && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      currentObj = null;
      data[currentKey].push(parseScalar(listStrMatch[1]));
      continue;
    }

    // Continuation property of currentObj inside list
    const nestedMatch = /^\s{4,}([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line);
    if (nestedMatch && currentObj) {
      currentObj[nestedMatch[1]] = parseScalar(nestedMatch[2]);
    }
  }

  return {
    data,
    body: lines.slice(endIdx + 1).join("\n"),
    bodyStartLine: endIdx + 2,
  };
}

function rewriteHref(rawHref, sourceRelPath, slugByRepoPath) {
  const href = rawHref.trim();
  if (href.startsWith("/")) {
    throw new Error(
      `Forbidden root-relative URL "${href}" in ${sourceRelPath}`,
    );
  }
  if (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:") ||
    href.startsWith("#") ||
    href.startsWith("?")
  ) {
    return href;
  }

  const [pathPart, hashPart] = href.split("#");
  if (pathPart.endsWith(".md")) {
    const resolved = path.posix.normalize(
      path.posix.join(path.posix.dirname(sourceRelPath), pathPart),
    );
    const targetSlug = slugByRepoPath.get(resolved);
    if (targetSlug) {
      return `?doc=${encodeURIComponent(targetSlug)}${hashPart ? `#${hashPart}` : ""}`;
    }
  }
  return href;
}

function renderInline(text, sourceRelPath, slugByRepoPath) {
  // Protect inline code spans first so formatting inside backticks isn't mangled
  const codePlaceholders = [];
  let working = text.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  working = escapeHtml(working);

  // Links [label](href)
  working = working.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    (_, label, rawHref) => {
      const unescapedHref = rawHref.replace(/&amp;/g, "&");
      const finalHref = rewriteHref(unescapedHref, sourceRelPath, slugByRepoPath);
      const isExternal = /^https?:\/\//i.test(finalHref);
      const attrs = isExternal
        ? ` href="${escapeHtml(finalHref)}" target="_blank" rel="noopener noreferrer"`
        : ` href="${escapeHtml(finalHref)}"`;
      return `<a${attrs}>${label}</a>`;
    },
  );

  // Bold & italic
  working = working.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  working = working.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  // Restore inline code spans
  working = working.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => {
    return codePlaceholders[Number(i)];
  });
  return working;
}

function compileMarkdown(body, bodyStartLine, sourceRelPath, slugByRepoPath) {
  const lines = body.split(/\r?\n/);
  const html = [];
  const toc = [];
  const snippets = [];
  const slugCounts = new Map();

  let i = 0;
  const isTableSep = (line) =>
    /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);

  const splitTableRow = (line) => {
    let trimmed = line.trim();
    if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
    if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map((cell) => cell.trim());
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code blocks
    const fenceMatch = /^```(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const info = fenceMatch[1].trim();
      const parts = info.split(/\s+/).filter(Boolean);
      const lang = parts[0] || "text";
      const mode = parts[1] || "static";
      const codeStartLine = bodyStartLine + i + 1;
      i++;
      const codeLines = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      const code = codeLines.join("\n");
      const snippetIndex = snippets.length;
      snippets.push({
        index: snippetIndex,
        lang,
        mode,
        code,
        line: codeStartLine,
      });
      const badge =
        mode === "exec"
          ? `<span class="docs-code-badge docs-code-badge-exec">CI Verified (WASM)</span>`
          : mode === "compile"
            ? `<span class="docs-code-badge docs-code-badge-compile">Type-Checked</span>`
            : "";
      html.push(
        `<div class="docs-code-block" data-snippet-index="${snippetIndex}" data-lang="${escapeHtml(lang)}" data-mode="${escapeHtml(mode)}">` +
          `<div class="docs-code-head"><span class="docs-code-lang">${escapeHtml(lang.toUpperCase())}</span>${badge}<button type="button" class="docs-copy-btn" data-copy-snippet="${snippetIndex}">Copy</button></div>` +
          `<pre><code>${escapeHtml(code)}</code></pre>` +
          `</div>`,
      );
      continue;
    }

    // Display math block $$ ... $$
    if (trimmed.startsWith("$$")) {
      const mathLines = [];
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        mathLines.push(trimmed.slice(2, -2).trim());
        i++;
      } else {
        const first = trimmed.slice(2).trim();
        if (first) mathLines.push(first);
        i++;
        while (i < lines.length && !lines[i].trim().endsWith("$$")) {
          mathLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) {
          const last = lines[i].trim().slice(0, -2).trim();
          if (last) mathLines.push(last);
          i++;
        }
      }
      html.push(
        `<div class="docs-math-block"><code>${escapeHtml(mathLines.join("\n"))}</code></div>`,
      );
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawTitle = headingMatch[2].trim();
      const baseSlug = slugifyHeading(rawTitle);
      const seen = slugCounts.get(baseSlug) || 0;
      slugCounts.set(baseSlug, seen + 1);
      const id = seen === 0 ? baseSlug : `${baseSlug}-${seen + 1}`;
      const plainTitle = stripMarkdownToPlainText(rawTitle);
      if (level >= 2 && level <= 3) {
        toc.push({ level, id, text: plainTitle });
      }
      html.push(
        `<h${level} id="${escapeHtml(id)}">${renderInline(rawTitle, sourceRelPath, slugByRepoPath)}</h${level}>`,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push("<hr />");
      i++;
      continue;
    }

    // GFM Pipe Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSep(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thHtml = headers
        .map((h) => `<th>${renderInline(h, sourceRelPath, slugByRepoPath)}</th>`)
        .join("");
      const bodyHtml = rows
        .map(
          (r) =>
            `<tr>${headers
              .map(
                (_, ci) =>
                  `<td>${renderInline(r[ci] ?? "", sourceRelPath, slugByRepoPath)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      html.push(
        `<div class="table-wrap"><table class="docs-table"><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`,
      );
      continue;
    }

    // Blockquote / Callout
    if (trimmed.startsWith(">")) {
      const bqLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        bqLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      let calloutKind = "";
      if (/^\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]$/i.test(bqLines[0] || "")) {
        calloutKind = bqLines[0].slice(2, -1).toLowerCase();
        bqLines.shift();
      }
      const cls = calloutKind
        ? `docs-callout docs-callout-${calloutKind}`
        : "docs-callout";
      const content = bqLines
        .map((l) => renderInline(l, sourceRelPath, slugByRepoPath))
        .join("<br />");
      html.push(`<blockquote class="${cls}">${content}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        let itemText = lines[i].trim().replace(/^[-*+]\s+/, "");
        i++;
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^[-*+]\s+/.test(lines[i].trim()) &&
          !/^\d+\.\s+/.test(lines[i].trim()) &&
          !lines[i].trim().startsWith("#") &&
          !lines[i].trim().startsWith("```")
        ) {
          itemText += " " + lines[i].trim();
          i++;
        }
        items.push(
          `<li>${renderInline(itemText, sourceRelPath, slugByRepoPath)}</li>`,
        );
      }
      html.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        let itemText = lines[i].trim().replace(/^\d+\.\s+/, "");
        i++;
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^\d+\.\s+/.test(lines[i].trim()) &&
          !/^[-*+]\s+/.test(lines[i].trim()) &&
          !lines[i].trim().startsWith("#") &&
          !lines[i].trim().startsWith("```")
        ) {
          itemText += " " + lines[i].trim();
          i++;
        }
        items.push(
          `<li>${renderInline(itemText, sourceRelPath, slugByRepoPath)}</li>`,
        );
      }
      html.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    html.push(
      `<p>${renderInline(pLines.join(" "), sourceRelPath, slugByRepoPath)}</p>`,
    );
  }

  return {
    html: html.join("\n"),
    toc,
    snippets,
    plainText: stripMarkdownToPlainText(body),
  };
}

module.exports = {
  parseYamlFrontmatter,
  compileMarkdown,
  rewriteHref,
  slugifyHeading,
  stripMarkdownToPlainText,
  renderInline,
  escapeHtml,
};
