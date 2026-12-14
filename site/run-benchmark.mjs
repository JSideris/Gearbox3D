#!/usr/bin/env node
import { runBenchmarkCli } from "../dist/site-node/headless.mjs";

const exitCode = await runBenchmarkCli(process.argv.slice(2));
process.exit(exitCode);
