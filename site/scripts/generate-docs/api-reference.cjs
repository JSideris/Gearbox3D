"use strict";

const path = require("node:path");
const {
  API_GROUPS,
  classifySymbolGroup,
  getEnrichment,
} = require("../docs-api-enrichment.cjs");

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

function filterApiReferencesAgainstRegistries(
  apiRef,
  validScenarioIds,
  validWorkloadIds,
) {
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
  return { apiMemberCount };
}

module.exports = {
  extractApiReference,
  filterApiReferencesAgainstRegistries,
};
