// The YouGrow plugin as a listing folder for one copy of YouGrow (website builder 9, Sign in with
// YouGrow): plugins/yougrow, plus an mcp_config.json naming both servers by address, with no key,
// header or variable, so Antigravity installs it switched on and each server signs in when first
// used. Its plugin.json gains the copy's address as its homepage and its author's link, for
// Antigravity's Marketplace. scripts/plugin-pack.mjs runs it; the pure parts are here for
// scripts/lib/plugin-pack.test.ts.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

/** The servers, by the names the plugin's skills use, at the paths src/lib/work/keys/screenWords.ts gives. */
export const PACK_SERVERS = [
  { name: "yougrow-sites", path: "/api/mcp/sites" },
  { name: "yougrow-work", path: "/api/mcp/work" },
];

/** The address the plugin's README uses for a copy of YouGrow, swapped for the real one in the folder. */
export const README_PLACEHOLDER = "https://your-yougrow-address";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A copy's address as the folder names it: scheme and host only. https, or http on this computer;
 * anything else is refused, since an app would send its sign in over plain http to another machine.
 */
export function packOrigin(raw) {
  let url;
  try {
    url = new URL(String(raw ?? "").trim());
  } catch {
    return { ok: false, why: "Give your copy's address, such as https://app.example.com." };
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    return { ok: false, why: "Give the address alone, with no path, query or sign in, such as https://app.example.com." };
  }
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) {
    return { ok: false, why: `${url.origin} is http: use https, or http only for a copy on this computer (localhost).` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, why: "The address must start with https://." };
  return { ok: true, origin: url.origin };
}

/** Antigravity's mcp_config.json for the folder: each server's address and nothing else. */
export function packServers(origin) {
  return { mcpServers: Object.fromEntries(PACK_SERVERS.map((s) => [s.name, { serverUrl: `${origin}${s.path}` }])) };
}

/**
 * Antigravity's plugin.json for the folder: the copy's address as its homepage and as its author's
 * link, which the Marketplace shows. The Marketplace takes only https links there, so a copy on this
 * computer (http) keeps the manifest as it is.
 */
export function packManifest(manifest, origin) {
  if (!origin.startsWith("https://")) return manifest;
  return { ...manifest, author: { ...manifest.author, url: origin }, homepage: origin };
}

/** A path as a shell would read it: a leading ~ is the home folder, which zsh leaves as is in --out=~/x. */
export function expandHome(p, home = homedir()) {
  if (p === "~") return home;
  return typeof p === "string" && p.startsWith("~/") ? join(home, p.slice(2)) : p;
}

/** A path with its symlinks followed, as far as it exists: the folder may not be made yet. */
function realPath(p) {
  let at = resolve(p);
  const rest = [];
  while (!existsSync(at)) {
    const up = dirname(at);
    if (up === at) break;
    rest.unshift(basename(at));
    at = up;
  }
  return join(realpathSync(at), ...rest);
}

/** Whether `out` sits inside `root`, where git would see what the script makes, symlinks followed. */
export function insideRepo(out, root) {
  const rel = relative(realPath(root), realPath(out));
  if (rel === "") return true;
  if (rel === ".." || rel.startsWith(`..${sep}`)) return false;
  return !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel);
}

/**
 * Makes the folder: refuses an address it can't use, a folder inside this repo or one with files in
 * it, then copies the plugin, adds its servers and puts the address in its manifest and README. Returns the
 * files it wrote, relative to `out`.
 */
export function makePack({ root, origin: rawOrigin, out: rawOut }) {
  const origin = packOrigin(rawOrigin);
  if (!origin.ok) return { ok: false, why: origin.why };
  if (!rawOut) return { ok: false, why: "Give a folder to make it in, with --out." };
  const out = expandHome(rawOut);
  if (insideRepo(out, root)) return { ok: false, why: "Make it outside this repo: the folder names one copy of YouGrow, and this repo never does." };
  if (existsSync(out) && !statSync(out).isDirectory()) return { ok: false, why: `${out} is a file. Give an empty or new folder.` };
  if (existsSync(out) && readdirSync(out).length) return { ok: false, why: `${out} has files in it. Give an empty or new folder.` };
  const plugin = join(root, "plugins", "yougrow");
  cpSync(plugin, out, { recursive: true });
  writeFileSync(join(out, "mcp_config.json"), `${JSON.stringify(packServers(origin.origin), null, 2)}\n`);
  const manifest = join(out, "plugin.json");
  writeFileSync(manifest, `${JSON.stringify(packManifest(JSON.parse(readFileSync(manifest, "utf8")), origin.origin), null, 2)}\n`);
  const readme = join(out, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replaceAll(README_PLACEHOLDER, origin.origin));
  return { ok: true, origin: origin.origin, out: resolve(out) };
}

/** Runs `agy plugin validate --strict` on the folder where Antigravity's CLI is installed; null where it isn't. */
export function validatePack(out, run = spawnSync) {
  const r = run("agy", ["plugin", "validate", out, "--strict"], { encoding: "utf8" });
  if (r.error && r.error.code === "ENOENT") return null;
  return { ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}
