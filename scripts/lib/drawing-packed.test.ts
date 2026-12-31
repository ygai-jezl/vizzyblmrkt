import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { drawWith, packedFiles } from "./drawing-packed.mjs";

// A made-up build folder whose traces point at this repo's own packages.
const packages = join(process.cwd(), "node_modules");
const filesOf = (name: string) =>
  readdirSync(join(packages, name), { recursive: true })
    .map((f) => join(packages, name, String(f)))
    .filter((f) => statSync(f).isFile());
const engine = readdirSync(join(packages, "@img")).map((name) => `@img/${name}`);
const everything = ["sharp", "detect-libc", "semver", ...engine].flatMap(filesOf);

let build: string;
const trace = (route: string, files: string[]) => {
  const at = join(build, "server/app", `${route}.js.nft.json`);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, JSON.stringify({ version: 1, files: files.map((f) => relative(dirname(at), f)) }));
};
beforeAll(() => {
  build = mkdtempSync(join(tmpdir(), "packed-test-"));
});
afterAll(() => rmSync(build, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

describe("the check that a build packs what drawing needs", () => {
  it("says when there is no build, and when nothing in it draws", () => {
    expect(packedFiles(join(build, "nowhere"))).toBeNull();
    trace("api/health/route", [join(packages, "zod/package.json")]);
    expect(packedFiles(build)).toEqual({ routes: [], files: [] });
  });

  it("draws with the packed files alone, and says what is wrong when the engine is left out", () => {
    trace("api/draw/route", [...everything, join(process.cwd(), "package.json")]);
    const packed = packedFiles(build)!;
    expect(packed.routes).toEqual(["api/draw/route"]);
    expect(packed.files).toHaveLength(everything.length); // only what comes from node_modules
    expect(drawWith(packed.files)).toBeNull();

    const withoutLibrary = packed.files.filter((f) => !/@img[\\/]sharp-libvips/.test(f));
    expect(withoutLibrary.length).toBeLessThan(packed.files.length);
    expect(drawWith(withoutLibrary)).toMatch(/error/i);
    expect(drawWith(packed.files.filter((f) => !f.includes("@img")))).toMatch(/error/i);
    expect(drawWith(packed.files.filter((f) => !f.endsWith(".mjs")))).toMatch(/error/i); // the half the server uses
  }, 60_000);

  it("doesn't take a package from anywhere else, or anything but the right colour", () => {
    vi.stubEnv("NODE_PATH", packages);
    expect(drawWith([])).toMatch(/cannot find package 'sharp'/i);

    const stub = join(build, "node_modules/sharp/index.js");
    mkdirSync(dirname(stub), { recursive: true });
    writeFileSync(stub, "const s = { removeAlpha: () => s, raw: () => s, toBuffer: async () => Buffer.from([0, 0, 255]) };\nmodule.exports = () => s;\n");
    expect(drawWith([stub])).toBe("it drew 0,0,255, not a red square");
  });
});
