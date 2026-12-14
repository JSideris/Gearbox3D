#!/usr/bin/env node
import { runSweepCli } from "../dist/site-node/headless.mjs";

const exitCode = await runSweepCli(process.argv.slice(2));
process.exit(exitCode);
