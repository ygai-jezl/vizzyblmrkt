import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addonIdOf, makeAddon, makeKey } from "./addon-pack.mjs";

const REPO = join(__dirname, "..", "..");
let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "addon-"));
  mkdirSync(join(root, "src/app"), { recursive: true });
  cpSync(join(REPO, "addons/chrome"), join(root, "addons/chrome"), { recursive: true });
  cpSync(join(REPO, "src/app/icon.svg"), join(root, "src/app/icon.svg"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
type Made = { ok: boolean; id: string; out: string; zip: string; why?: string };
const make = (given: { app: string; key?: string; into?: string }) => makeAddon({ root, key: undefined, into: undefined, ...given }) as unknown as Promise<Made>;

describe("the Chrome add-on for one copy of YouGrow", () => {
  it("names that copy's address and no other, and asks for no more than the page somebody is on", async () => {
    const { ok, id, out, zip } = await make({ app: "https://app.example.com/" });
    expect(ok).toBe(true);
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
    expect(manifest.externally_connectable).toEqual({ matches: ["https://app.example.com/*"] });
    expect([manifest.permissions, manifest.host_permissions, manifest.optional_host_permissions, manifest.content_scripts]).toEqual([["activeTab", "scripting"], undefined, undefined, undefined]);
    expect(readFileSync(join(out, "app.js"), "utf8")).toContain('APP = "https://app.example.com";');
    expect(addonIdOf(manifest.key)).toBe(id);
    expect(id).toMatch(/^[a-p]{32}$/);

    // The store's own copy has no key: it has its own, and refuses another.
    const packed = unzipSync(new Uint8Array(readFileSync(zip)));
    const { key: _key, ...rest } = manifest;
    expect(JSON.parse(strFromU8(packed["manifest.json"]!))).toEqual(rest);
    const files = ["app.js", "cover.js", "find.js", "icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png", "manifest.json", "panel.css", "panel.html", "panel.js", "panels.js", "take.js", "words.js", "worker.js"];
    expect(Object.keys(packed).sort()).toEqual(files);
    expect(readdirSync(out, { recursive: true }).map(String).filter((name) => name !== "icons").sort()).toEqual(files);
    for (const size of [16, 32, 48, 128]) expect(await sharp(packed[`icons/${size}.png`]).metadata()).toMatchObject({ width: size, height: size, format: "png" });
  });

  it("keeps its id each time it's built, and takes the store's once it has one", async () => {
    const first = await make({ app: "https://app.example.com" });
    expect((await make({ app: "http://localhost:3002" })).id).toBe(first.id);
    const key = makeKey();
    const store = await make({ app: "https://app.example.com", key: `-----BEGIN PUBLIC KEY-----\n${key}\n-----END PUBLIC KEY-----` });
    expect(store.id).toBe(addonIdOf(key));
    expect(store.id).not.toBe(first.id);
    expect((await make({ app: "https://app.example.com" })).id).toBe(first.id);
  });

  it("is built somewhere else for a check, and leaves the one somebody uses as it was", async () => {
    const mine = await make({ app: "https://app.example.com" });
    const other = await make({ app: "http://localhost:4600", into: join(root, "check") });
    expect([other.out, other.zip]).toEqual([join(root, "check/chrome-addon"), join(root, "check/chrome-addon.zip")]);
    expect(other.id).not.toBe(mine.id);
    expect(readFileSync(join(mine.out, "app.js"), "utf8")).toContain("https://app.example.com");
  });

  it("is built for nothing else", async () => {
    for (const app of ["http://app.example.com", "https://app.example.com/admin", "https://*.example.com", "app.example.com"]) expect((await make({ app })).ok, app).toBe(false);
    expect(await make({ app: "https://app.example.com", key: "not a key" })).toMatchObject({ ok: false, why: expect.stringContaining("isn't a public key") });
  });

  it("runs every file it ships, and ships every file it runs", () => {
    const from = join(REPO, "addons/chrome");
    const named = new Set<string>();
    for (const name of readdirSync(from).filter((n) => /\.(js|html|json)$/.test(n))) for (const [, file] of readFileSync(join(from, name), "utf8").matchAll(/["'](?:\.\/)?([\w-]+\.(?:js|css|html))["']/g)) named.add(file!);
    for (const file of named) expect(existsSync(join(from, file)), file).toBe(true);
    expect(readdirSync(from).filter((n) => /\.(js|css|html)$/.test(n)).sort()).toEqual([...named].sort());
  });
});
