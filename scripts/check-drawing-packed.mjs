#!/usr/bin/env node
// node scripts/check-drawing-packed.mjs: run it after `npm run build`. Fails when the server that
// build makes couldn't draw a carousel slide.
//
// A deployment doesn't get node_modules, only the files Next traced for each route. sharp chooses
// its drawing engine (a native file for the machine's own system) while it runs, so a trace can
// miss it, and then everything works until someone's first slide. So this copies the traced files
// to a folder of their own and draws there. CI runs it on Linux, which is what a deployment runs on.
//
// Node built-ins only. Exit 0 when it draws, 1 when it can't, or when no route draws any more.

import { join } from "node:path";
import { drawWith, packedFiles } from "./lib/drawing-packed.mjs";
import { REPO_ROOT } from "./lib/local-env.mjs";

function main() {
  const packed = packedFiles(join(REPO_ROOT, ".next"));
  if (!packed) return fail("there is no production build here. Run npm run build first.");
  if (!packed.routes.length) return fail("no route packs sharp, so nothing could draw a slide.");
  const problem = drawWith(packed.files);
  if (problem) return fail(`the files packed for ${packed.routes.join(", ")} can't draw: ${problem}`);
  process.stdout.write(`check-drawing-packed: a slide draws with only the ${packed.files.length} files packed for ${packed.routes.join(", ")} (${process.platform} ${process.arch}).\n`);
}

function fail(why) {
  process.stderr.write(`check-drawing-packed: ${why}\n`);
  process.stderr.write("A deployment would start as usual and fail on its first slide. See serverExternalPackages and outputFileTracingIncludes in next.config.ts.\n");
  process.exitCode = 1;
}

main();
