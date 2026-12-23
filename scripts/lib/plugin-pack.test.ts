import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isLoopbackHost } from "@/lib/oauth/redirects";
import { ANTIGRAVITY_SERVERS } from "@/lib/work/keys/screenWords";
import { expandHome, insideRepo, makePack, packManifest, packOrigin, packServers, PACK_SERVERS, README_PLACEHOLDER, validatePack } from "./plugin-pack.mjs";

// npm run plugin:pack (website builder 9): the YouGrow plugin for one copy, with both servers named
// by address and no key. Made up copies only.
const ROOT = process.cwd();
const made: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "yg-pack-"));
  made.push(d);
  return d;
};
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the address", () => {
  it("is https, or http on this computer only, with no path, query or sign in", () => {
    expect(packOrigin("https://app.fernhill.test/")).toEqual({ ok: true, origin: "https://app.fernhill.test" });
    expect(packOrigin("https://app.fernhill.test:8443")).toEqual({ ok: true, origin: "https://app.fernhill.test:8443" });
    for (const local of ["http://localhost:3002", "http://127.0.0.1:3002", "http://[::1]:3002"]) {
      expect(packOrigin(local), local).toMatchObject({ ok: true });
      expect(isLoopbackHost(new URL(local).hostname), local).toBe(true);
    }
    for (const bad of ["http://app.fernhill.test", "https://app.fernhill.test/api", "https://app.fernhill.test/?x=1", "https://sam:pw@app.fernhill.test", "ftp://app.fernhill.test", "app.fernhill.test", "", undefined]) {
      expect(packOrigin(bad), String(bad)).toMatchObject({ ok: false });
    }
    expect(packOrigin("http://app.fernhill.test")).toMatchObject({ why: expect.stringContaining("use https") });
  });
});

describe("the servers", () => {
  it("are Sites and Work at the plugin's names and this copy's paths, each by address alone", () => {
    expect(PACK_SERVERS).toEqual(ANTIGRAVITY_SERVERS);
    const servers = packServers("https://app.fernhill.test");
    expect(servers).toEqual({
      mcpServers: {
        "yougrow-sites": { serverUrl: "https://app.fernhill.test/api/mcp/sites" },
        "yougrow-work": { serverUrl: "https://app.fernhill.test/api/mcp/work" },
      },
    });
    expect(JSON.stringify(servers)).not.toMatch(/header|Authorization|Bearer|KEY|\$\{/i);
  });
});

describe("the folder", () => {
  it("is the plugin plus its servers, with the copy's address in its README", () => {
    const out = join(tmp(), "yougrow-plugin");
    const r = makePack({ root: ROOT, origin: "https://app.fernhill.test", out });
    expect(r).toMatchObject({ ok: true, origin: "https://app.fernhill.test" });
    const plugin = readdirSync(join(ROOT, "plugins", "yougrow")).sort();
    expect(readdirSync(out).sort()).toEqual([...plugin, "mcp_config.json"].sort());
    expect(JSON.parse(readFileSync(join(out, "mcp_config.json"), "utf8"))).toEqual(packServers("https://app.fernhill.test"));
    const readme = readFileSync(join(out, "README.md"), "utf8");
    expect(readme).not.toContain(README_PLACEHOLDER);
    expect(readme).toContain("https://app.fernhill.test");
    // Its manifest names the copy as its homepage and its author's link, and is otherwise the plugin's.
    const source = JSON.parse(readFileSync(join(ROOT, "plugins", "yougrow", "plugin.json"), "utf8"));
    const manifest = JSON.parse(readFileSync(join(out, "plugin.json"), "utf8"));
    expect(manifest.homepage).toBe("https://app.fernhill.test");
    expect(manifest.author).toEqual({ ...source.author, url: "https://app.fernhill.test" });
    const { homepage: _h, author: _a, ...rest } = manifest;
    const { author: _s, ...sourceRest } = source;
    expect(rest).toEqual(sourceRest);
    // The plugin in this repo is left as it was.
    expect(readFileSync(join(ROOT, "plugins", "yougrow", "README.md"), "utf8")).toContain(README_PLACEHOLDER);
    expect(source).not.toHaveProperty("homepage");
    expect(source.author).not.toHaveProperty("url");
  });

  it("names a copy on this computer nowhere in its manifest, since the Marketplace takes only https links", () => {
    const manifest = { name: "yougrow", author: { name: "YouGrow" } };
    expect(packManifest(manifest, "http://localhost:3002")).toEqual(manifest);
    expect(packManifest(manifest, "https://app.fernhill.test")).toEqual({ name: "yougrow", author: { name: "YouGrow", url: "https://app.fernhill.test" }, homepage: "https://app.fernhill.test" });
    // The plugin's own manifest is never changed in place.
    expect(manifest).toEqual({ name: "yougrow", author: { name: "YouGrow" } });
  });

  it("is never made inside this repo, in a folder with files, or for an address it can't use", () => {
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: join(ROOT, "plugins", "listing") })).toMatchObject({ ok: false, why: expect.stringContaining("outside this repo") });
    expect(insideRepo(ROOT, ROOT)).toBe(true);
    expect(insideRepo(join(ROOT, "..", "elsewhere"), ROOT)).toBe(false);
    // A folder whose name starts with two dots is still inside.
    expect(insideRepo(join(ROOT, "..listing"), ROOT)).toBe(true);
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: join(ROOT, "..listing") })).toMatchObject({ ok: false, why: expect.stringContaining("outside this repo") });
    // So is one reached through a link to the repo.
    const links = tmp();
    symlinkSync(ROOT, join(links, "repo"));
    expect(insideRepo(join(links, "repo", "listing", "yougrow"), ROOT)).toBe(true);
    expect(insideRepo(join(links, "elsewhere"), ROOT)).toBe(false);
    // A file where the folder should be is refused, not crashed on.
    const file = join(tmp(), "pack.zip");
    writeFileSync(file, "x");
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: file })).toMatchObject({ ok: false, why: expect.stringContaining("is a file") });
    // ~ is the home folder, as a shell reads it.
    expect(expandHome("~/yougrow-plugin", "/home/sam")).toBe("/home/sam/yougrow-plugin");
    expect(expandHome("/srv/pack", "/home/sam")).toBe("/srv/pack");
    mkdirSync(join(links, "empty"));
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: join(links, "empty") })).toMatchObject({ ok: true });
    const full = tmp();
    writeFileSync(join(full, "notes.txt"), "kept");
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: full })).toMatchObject({ ok: false, why: expect.stringContaining("has files in it") });
    expect(readdirSync(full)).toEqual(["notes.txt"]);
    const out = join(tmp(), "pack");
    expect(makePack({ root: ROOT, origin: "http://app.fernhill.test", out })).toMatchObject({ ok: false });
    expect(makePack({ root: ROOT, origin: "https://app.fernhill.test", out: undefined })).toMatchObject({ ok: false, why: expect.stringContaining("--out") });
  });
});

describe("the check", () => {
  it("runs agy plugin validate --strict, and says when Antigravity isn't there to run it", () => {
    const run = vi.fn(() => ({ status: 0, stdout: "ok", stderr: "" }));
    expect(validatePack("/tmp/pack", run as never)).toEqual({ ok: true, output: "ok" });
    expect(run).toHaveBeenCalledWith("agy", ["plugin", "validate", "/tmp/pack", "--strict"], { encoding: "utf8" });
    expect(validatePack("/tmp/pack", (() => ({ status: 1, stdout: "", stderr: "bad" })) as never)).toEqual({ ok: false, output: "bad" });
    expect(validatePack("/tmp/pack", (() => ({ error: Object.assign(new Error("missing"), { code: "ENOENT" }) })) as never)).toBeNull();
  });
});
