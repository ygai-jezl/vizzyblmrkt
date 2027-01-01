// What scripts/check-drawing-packed.mjs does, kept apart so its tests can run it on a made-up build.
// Node built-ins only.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const PACKAGES = `${sep}node_modules${sep}`;

/** Every file Next packs for a route that uses sharp, from the traces in the build's folder. */
export function packedFiles(buildDir) {
  const app = join(buildDir, "server", "app");
  if (!existsSync(app)) return null;
  const routes = [];
  const files = new Set();
  for (const name of readdirSync(app, { recursive: true })) {
    if (!name.endsWith(".nft.json")) continue;
    const trace = join(app, name);
    const traced = JSON.parse(readFileSync(trace, "utf8")).files.map((f) => resolve(dirname(trace), f));
    if (!traced.some((f) => f.endsWith(join(PACKAGES, "sharp", "package.json")))) continue;
    routes.push(name.replace(/\.js\.nft\.json$/, ""));
    for (const f of traced) if (f.includes(PACKAGES)) files.add(f);
  }
  return { routes, files: [...files] };
}

/** Draws a red square with nothing but these files, in a folder of their own. Returns null when it worked, else why not. */
export function drawWith(files) {
  const dir = mkdtempSync(join(tmpdir(), "yougrow-packed-"));
  try {
    for (const file of files) {
      const to = join(dir, file.slice(file.indexOf(PACKAGES) + 1));
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(file, to);
    }
    const draw = `
      const square = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path d="M0 0H4V4H0Z" fill="#ff0000"/></svg>';
      import("sharp").then(({ default: sharp }) => sharp(Buffer.from(square)).removeAlpha().raw().toBuffer()).then((b) => console.log([...b.subarray(0, 3)].join()));
    `;
    const env = { ...process.env };
    delete env.NODE_PATH; // or it could find the packages somewhere else
    const out = execFileSync(process.execPath, ["-e", draw], { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
    return out.trim() === "255,0,0" ? null : `it drew ${out.trim() || "nothing"}, not a red square`;
  } catch (err) {
    const said = String(err?.stderr || err?.message || err);
    return said.split("\n").find((line) => /error/i.test(line))?.trim() ?? said.trim().slice(0, 300);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
