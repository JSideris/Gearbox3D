"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  API_GROUPS,
  classifySymbolGroup,
  getEnrichment,
} = require("./docs-api-enrichment.cjs");

const SECTION_ORDER = [
  "Getting Started",
  "Conventions & Core",
  "Contacts, Constraints & Forces",
  "Architecture & Integration",
  "Diagnostics, Limits & Migration",
  "Status",
];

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

function getJsDocComment(symbol, checker) {
  try {
    const docs = symbol.getDocumentationComment(checker);
    if (!docs || docs.length === 0) return "";
    return docs.map((d) => d.text).join("").trim();
  } catch {
    return "";
  }
}

function hasInternalTag(ts, decl, symbol) {
  if (symbol && typeof symbol.getJsDocTags === "function") {
    if (symbol.getJsDocTags().some((t) => t.name === "internal")) return true;
  }
  if (decl && typeof ts.getJSDocTags === "function") {
    const tags = ts.getJSDocTags(decl);
    if (tags && tags.some((t) => t.tagName?.escapedText === "internal")) {
      return true;
    }
  }
  return false;
}

function isPrivateOrProtected(ts, decl) {
  const mods = ts.canHaveModifiers(decl) ? ts.getModifiers(decl) : undefined;
  if (!mods) return false;
  return mods.some(
    (m) =>
      m.kind === ts.SyntaxKind.PrivateKeyword ||
      m.kind === ts.SyntaxKind.ProtectedKeyword,
  );
}

function extractApiReference(repoRoot, metadata) {
  const ts = require(require.resolve("typescript", { paths: [repoRoot] }));
  const entryPath = path.join(repoRoot, "typescript/src/gearbox.ts");
  const program = ts.createProgram([entryPath], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const entrySf = program.getSourceFile(entryPath);
  if (!entrySf) {
    throw new Error(`Could not load TypeScript entrypoint: ${entryPath}`);
  }
  const moduleSym = checker.getSymbolAtLocation(entrySf);
  if (!moduleSym) {
    throw new Error("Could not resolve module symbol for typescript/src/gearbox.ts");
  }

  const exportedSymbols = checker.getExportsOfModule(moduleSym);
  const symbols = [];
  const seenIds = new Set();

  const getLocation = (decl) => {
    const sf = decl.getSourceFile();
    const rel = path.relative(repoRoot, sf.fileName).split(path.sep).join("/");
    const pos = sf.getLineAndCharacterOfPosition(decl.getStart(sf));
    return { sourceFile: rel, line: pos.line + 1 };
  };

  for (const expSym of exportedSymbols) {
    const exportName = expSym.getName();
    const targetSym =
      expSym.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(expSym)
        : expSym;
    const displayName = exportName === "default" ? "gearbox" : exportName;
    if (displayName.startsWith("_")) continue;
    if (seenIds.has(displayName)) continue;

    const decls = targetSym.getDeclarations() || expSym.getDeclarations() || [];
    const primaryDecl = decls[0];
    if (!primaryDecl) continue;
    if (hasInternalTag(ts, primaryDecl, targetSym)) continue;

    const loc = getLocation(primaryDecl);
    if (!loc.sourceFile.startsWith("typescript/src/")) continue;

    let kind = "const";
    let signature = "";
    let extendsName;
    let members;
    let parameters;
    let returnType;

    if (ts.isClassDeclaration(primaryDecl)) {
      kind = "class";
      const heritage = primaryDecl.heritageClauses?.find(
        (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
      );
      if (heritage && heritage.types[0]) {
        extendsName = heritage.types[0].getText(primaryDecl.getSourceFile());
      }
      const isAbstract = Boolean(
        ts
          .getModifiers?.(primaryDecl)
          ?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword),
      );
      signature = `${isAbstract ? "abstract " : ""}class ${displayName}${extendsName ? ` extends ${extendsName}` : ""}`;

      members = [];
      const seenMembers = new Set();
      for (const mDecl of primaryDecl.members) {
        if (isPrivateOrProtected(ts, mDecl)) continue;
        if (hasInternalTag(ts, mDecl, null)) continue;

        let memberName = "";
        let memberKind = "property";
        let memberSig = "";
        let mParams;
        let mRet;

        if (ts.isConstructorDeclaration(mDecl)) {
          memberName = "constructor";
          memberKind = "constructor";
          const pTexts = mDecl.parameters.map((p) => {
            const pName = p.name.getText(primaryDecl.getSourceFile());
            const pType = p.type
              ? p.type.getText(primaryDecl.getSourceFile())
              : checker.typeToString(checker.getTypeAtLocation(p));
            const opt = p.questionToken || p.initializer ? "?" : "";
            return `${pName}${opt}: ${pType}`;
          });
          memberSig = `new ${displayName}(${pTexts.join(", ")})`;
          mParams = mDecl.parameters.map((p) => ({
            name: p.name.getText(primaryDecl.getSourceFile()),
            type: p.type
              ? p.type.getText(primaryDecl.getSourceFile())
              : checker.typeToString(checker.getTypeAtLocation(p)),
            optional: Boolean(p.questionToken || p.initializer),
          }));
        } else if (
          ts.isMethodDeclaration(mDecl) ||
          ts.isGetAccessorDeclaration(mDecl) ||
          ts.isPropertyDeclaration(mDecl)
        ) {
          memberName = mDecl.name ? mDecl.name.getText(primaryDecl.getSourceFile()) : "";
          if (!memberName || memberName.startsWith("_")) continue;
          if (seenMembers.has(memberName)) continue;
          seenMembers.add(memberName);

          const mSym = checker.getSymbolAtLocation(mDecl.name);
          if (hasInternalTag(ts, mDecl, mSym)) continue;

          if (ts.isMethodDeclaration(mDecl)) {
            memberKind = "method";
            const sig = checker.getSignatureFromDeclaration(mDecl);
            mParams = mDecl.parameters.map((p) => {
              const pName = p.name.getText(primaryDecl.getSourceFile());
              const pType = p.type
                ? p.type.getText(primaryDecl.getSourceFile())
                : checker.typeToString(checker.getTypeAtLocation(p));
              return {
                name: pName,
                type: pType,
                optional: Boolean(p.questionToken || p.initializer),
              };
            });
            mRet = sig
              ? checker.typeToString(checker.getReturnTypeOfSignature(sig))
              : "void";
            const pStr = mParams
              .map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.type}`)
              .join(", ");
            memberSig = `${memberName}(${pStr}): ${mRet}`;
          } else if (ts.isGetAccessorDeclaration(mDecl)) {
            memberKind = "getter";
            const t = checker.getTypeAtLocation(mDecl);
            mRet = checker.typeToString(t);
            memberSig = `get ${memberName}(): ${mRet}`;
          } else {
            memberKind = "property";
            const t = checker.getTypeAtLocation(mDecl);
            mRet = checker.typeToString(t);
            memberSig = `${memberName}: ${mRet}`;
          }
        } else {
          continue;
        }

        const memberId = `${displayName}.${memberName}`;
        const mLoc = getLocation(mDecl);
        const mGroup = classifySymbolGroup(displayName, kind, loc.sourceFile);
        const mEnrich = getEnrichment(memberId, mGroup, displayName);
        const mSym =
          mDecl.name ? checker.getSymbolAtLocation(mDecl.name) : null;
        const jsdoc = mSym ? getJsDocComment(mSym, checker) : "";

        members.push({
          id: memberId,
          name: memberName,
          qualifiedName: memberId,
          kind: memberKind,
          signature: memberSig,
          summary: mEnrich.summary || jsdoc || `${displayName}.${memberName} public ${memberKind}.`,
          sourceFile: mLoc.sourceFile,
          line: mLoc.line,
          parameters: mParams,
          returnType: mRet,
          defaults: mEnrich.defaults,
          units: mEnrich.units,
          relatedGuides: mEnrich.relatedGuides,
          relatedScenarios: mEnrich.relatedScenarios,
          relatedBenchmarks: mEnrich.relatedBenchmarks,
        });
      }
    } else if (ts.isInterfaceDeclaration(primaryDecl)) {
      kind = "interface";
      const sf = primaryDecl.getSourceFile();
      signature = primaryDecl.getText(sf).trim();
      members = [];
      for (const mDecl of primaryDecl.members) {
        if (ts.isPropertySignature(mDecl) || ts.isMethodSignature(mDecl)) {
          const mName = mDecl.name.getText(sf);
          if (mName.startsWith("_")) continue;
          const mLoc = getLocation(mDecl);
          const mId = `${displayName}.${mName}`;
          const mGroup = classifySymbolGroup(displayName, kind, loc.sourceFile);
          const mEnrich = getEnrichment(mId, mGroup, displayName);
          members.push({
            id: mId,
            name: mName,
            qualifiedName: mId,
            kind: ts.isMethodSignature(mDecl) ? "method" : "property",
            signature: mDecl.getText(sf).trim().replace(/;$/, ""),
            summary: mEnrich.summary || `${displayName} option field.`,
            sourceFile: mLoc.sourceFile,
            line: mLoc.line,
            relatedGuides: mEnrich.relatedGuides,
            relatedScenarios: mEnrich.relatedScenarios,
            relatedBenchmarks: mEnrich.relatedBenchmarks,
          });
        }
      }
    } else if (ts.isTypeAliasDeclaration(primaryDecl)) {
      kind = "type";
      signature = primaryDecl.getText(primaryDecl.getSourceFile()).trim();
    } else if (ts.isFunctionDeclaration(primaryDecl)) {
      kind = "function";
      const sf = primaryDecl.getSourceFile();
      const sig = checker.getSignatureFromDeclaration(primaryDecl);
      parameters = primaryDecl.parameters.map((p) => ({
        name: p.name.getText(sf),
        type: p.type
          ? p.type.getText(sf)
          : checker.typeToString(checker.getTypeAtLocation(p)),
        optional: Boolean(p.questionToken || p.initializer),
      }));
      returnType = sig
        ? checker.typeToString(checker.getReturnTypeOfSignature(sig))
        : "unknown";
      signature = `function ${displayName}(${parameters
        .map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.type}`)
        .join(", ")}): ${returnType}`;
    } else {
      kind = "const";
      const t = checker.getTypeOfSymbolAtLocation(targetSym, primaryDecl);
      const tStr = checker.typeToString(t);
      signature = `const ${displayName}: ${tStr}`;
    }

    const group = classifySymbolGroup(displayName, kind, loc.sourceFile);
    const enrich = getEnrichment(displayName, group, null);
    const jsdoc = getJsDocComment(targetSym, checker);

    seenIds.add(displayName);
    symbols.push({
      id: displayName,
      name: displayName,
      qualifiedName: displayName,
      kind,
      group,
      signature,
      summary:
        enrich.summary ||
        jsdoc ||
        `Public ${kind} exported from ${loc.sourceFile}.`,
      sourceFile: loc.sourceFile,
      line: loc.line,
      extends: extendsName,
      members,
      parameters,
      returnType,
      defaults: enrich.defaults,
      units: enrich.units,
      relatedGuides: enrich.relatedGuides,
      relatedScenarios: enrich.relatedScenarios,
      relatedBenchmarks: enrich.relatedBenchmarks,
    });
  }

  // Sort symbols by group order, then kind priority (class -> function -> interface -> type -> const), then name
  const kindRank = { class: 0, function: 1, interface: 2, type: 3, const: 4 };
  symbols.sort((a, b) => {
    const ga = API_GROUPS.indexOf(a.group);
    const gb = API_GROUPS.indexOf(b.group);
    if (ga !== gb) return ga - gb;
    const ka = kindRank[a.kind] ?? 9;
    const kb = kindRank[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    return a.name.localeCompare(b.name);
  });

  return {
    schemaVersion: 1,
    version: `v${metadata.packageVersion}`,
    gitCommit: metadata.gitCommit,
    generatedAt: metadata.builtAt,
    groups: API_GROUPS,
    symbols,
  };
}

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
    const slug =
      parsed.data.id ||
      path.basename(relPath, ".md");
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

  // 3. Extract TypeScript API Reference
  const apiRef = extractApiReference(repoRoot, metadata);

  // Filter any stale scenario/benchmark refs inside API enrichment against live registries
  let apiMemberCount = 0;
  for (const sym of apiRef.symbols) {
    sym.relatedScenarios = (sym.relatedScenarios || []).filter((id) =>
      validScenarioIds.has(id),
    );
    sym.relatedBenchmarks = (sym.relatedBenchmarks || []).filter((id) =>
      validWorkloadIds.has(id),
    );
    if (Array.isArray(sym.members)) {
      apiMemberCount += sym.members.length;
      for (const m of sym.members) {
        m.relatedScenarios = (m.relatedScenarios || []).filter((id) =>
          validScenarioIds.has(id),
        );
        m.relatedBenchmarks = (m.relatedBenchmarks || []).filter((id) =>
          validWorkloadIds.has(id),
        );
      }
    }
  }

  // 4. Build Pre-Computed Search Index (guides + API symbols/members + 34 scenarios)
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

  // 5. Build Manifest
  const sections = SECTION_ORDER.map((sectionTitle) => ({
    title: sectionTitle,
    guideIds: compiledGuides
      .filter((g) => g.section === sectionTitle)
      .map((g) => g.id),
  })).filter((s) => s.guideIds.length > 0);

  const manifest = {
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
    scenarioCount: scenarios.length,
    machineReadableFiles: [
      { label: "Docs Manifest (JSON)", href: "manifest.json" },
      { label: "Compiled Guides (JSON)", href: "guides.json" },
      { label: "Generated API Reference (JSON)", href: "api.json" },
      { label: "Search Index (JSON)", href: "search-index.json" },
      { label: "LLMs Summary Index (llms.txt)", href: "llms.txt" },
      { label: "Full Plain-Markdown Corpus (llms-full.txt)", href: "llms-full.txt" },
    ],
  };

  // 6. Emit guides.json (omit rawMarkdown to keep browser JSON compact)
  const guidesOut = {
    schemaVersion: 1,
    version: manifest.version,
    gitCommit: manifest.gitCommit,
    guides: compiledGuides.map(({ rawMarkdown, ...rest }) => rest),
  };

  // 7. Emit llms.txt & llms-full.txt (strictly relative URLs only!)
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
  for (const sec of sections) {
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
  for (const fId of ["marble-machine", "cargo-harbour"]) {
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

  // Write all static files under dist/site/docs/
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
