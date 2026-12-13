#!/usr/bin/env node
import { runScenarioCli } from "../dist/site-node/headless.mjs";

const exitCode = await runScenarioCli(process.argv.slice(2));
process.exit(exitCode);
