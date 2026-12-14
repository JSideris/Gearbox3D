#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const bundlePath = path.join(repoRoot, "dist/site-node/studies.mjs");

if (!fs.existsSync(bundlePath)) {
  console.error(
    `Error: Missing studies Node bundle at ${bundlePath}. Run "npm run build:site" first.`,
  );
  process.exit(2);
}

const mod = await import(pathToFileURL(bundlePath).href);
const code = await mod.runStudiesCli(process.argv.slice(2));
process.exit(code);
