import { strToU8, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { packPage, unpackPage, type Unpacked } from "./unpack";

const HTML = strToU8("<!doctype html><title>Rare plant box</title>");
const zip = (files: Zippable) => zipSync(files);
const problem = (u: Unpacked) => (u.ok ? "ok" : u.problem);
const paths = (u: Unpacked) => (u.ok ? [...u.page.files.keys()] : u.problem);

/** Where each entry starts in a zip's own list of files, by name. */
function listed(bytes: Uint8Array): Map<string, number> {
  const v = Buffer.from(bytes);
  const out = new Map<string, number>();
  const end = v.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let at = v.readUInt32LE(end + 16);
  for (let i = 0; i < v.readUInt16LE(end + 10); i++) {
    const n = v.readUInt16LE(at + 28);
    out.set(v.toString("utf8", at + 46, at + 46 + n), at);
    at += 46 + n + v.readUInt16LE(at + 30) + v.readUInt16LE(at + 32);
  }
  return out;
}

/** The same zip with one entry's fields changed in its list: packed size (20), unpacked size (24), where its bytes start (42). */
function lie(bytes: Uint8Array, name: string, fields: Record<number, number>): Uint8Array {
  const out = Buffer.from(bytes);
  for (const [offset, value] of Object.entries(fields)) out.writeUInt32LE(value, listed(bytes).get(name)! + Number(offset));
  return new Uint8Array(out);
}

describe("opening the zip an editor sent", () => {
  it("keeps the page's files, with their bytes, in path order", () => {
    const u = unpackPage(zip({ "index.html": HTML, assets: { "b.css": strToU8("a{}"), "a-Bx_1~.js": strToU8("1") } }));
    expect(paths(u)).toEqual(["assets/a-Bx_1~.js", "assets/b.css", "index.html"]);
    if (!u.ok) return;
    expect(u.page.files.get("index.html")).toEqual(HTML);
    expect(u.page.bytes).toBe(HTML.length + 4);
    expect(u.page.leftOut).toEqual([]);
  });

  it("takes the folder off when the whole folder was zipped, and only then", () => {
    expect(paths(unpackPage(zip({ dist: { "index.html": HTML, js: { "a.js": strToU8("1") } } })))).toEqual(["index.html", "js/a.js"]);
    expect(problem(unpackPage(zip({ dist: { "index.html": HTML }, "other.css": strToU8("a{}") })))).toBe("no_index");
    expect(problem(unpackPage(zip({ "home.html": HTML })))).toBe("no_index");
  });

  it("reads the back slashes older Windows zips have as folders", () => {
    expect(paths(unpackPage(zip({ "index.html": HTML, "assets\\a.js": strToU8("1") })))).toEqual(["assets/a.js", "index.html"]);
  });

  it("leaves out what no visitor needs, says so, and never stores it", () => {
    const u = unpackPage(zip({ "index.html": HTML, ".DS_Store": strToU8("x"), "__MACOSX/._index.html": strToU8("x"), ".vite/manifest.json": strToU8("{}"), "assets/a.js.map": strToU8("secret source") }));
    expect(paths(u)).toEqual(["index.html"]);
    if (!u.ok) return;
    expect(u.page.leftOut).toHaveLength(4);
    expect(Buffer.from(packPage(u.page.files)).includes("secret source")).toBe(false);
  });

  it("refuses a zip of the whole project, which can hold secrets", () => {
    for (const name of [".env", ".env.local", "app/.env.production", "package.json", "node_modules/a/index.js", ".git/config", "tsconfig.app.json"]) {
      expect([name, problem(unpackPage(zip({ "index.html": HTML, [name]: strToU8("KEY=1") })))]).toEqual([name, "project_folder"]);
    }
  });

  it("refuses a path that climbs out of its folder, or starts at the top of a disk", () => {
    for (const name of ["../a.js", "a/../../b.js", "/etc/a.js", "C:\\a.js", "a//b.js", "a/./b.js", "..\\a.js", "a\u0000.js", "a\n.js", "a\u202e.js", "a%2e.js", "a?.js", "a#.js", ` a.js`, `a./b.js`, `${"a".repeat(200)}.js`]) {
      expect([name, problem(unpackPage(zip({ "index.html": HTML, [name]: strToU8("1") })))]).toEqual([name, "bad_path"]);
    }
  });

  it("refuses the same file twice, however its name is written", () => {
    expect(problem(unpackPage(zip({ "index.html": HTML, "a/b.js": strToU8("1"), "a\\b.js": strToU8("2") })))).toBe("same_file_twice");
    expect(problem(unpackPage(zip({ "index.html": HTML, "\u00e9.js": strToU8("1"), "e\u0301.js": strToU8("2") })))).toBe("same_file_twice");
  });

  it("refuses anything but web files, naming it", () => {
    for (const name of ["brochure.pdf", "run.sh", "a.php", "clip.mp4", "noending", "a.js.exe", "a.wasm"]) {
      expect(unpackPage(zip({ "index.html": HTML, [name]: strToU8("1") }))).toEqual({ ok: false, problem: "file_type", name });
    }
  });

  it("holds the page to its limits: files, one file, every file together", () => {
    const many = (n: number) => zip({ "index.html": HTML, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`a${i}.txt`, strToU8("1")])) });
    expect(problem(unpackPage(many(199)))).toBe("ok");
    expect(problem(unpackPage(many(200)))).toBe("too_many_files");
    const big = new Uint8Array(BUILT_PAGE_LIMITS.fileBytes);
    expect(problem(unpackPage(zip({ "index.html": HTML, "a.png": big })))).toBe("ok");
    expect(unpackPage(zip({ "index.html": HTML, "a.png": new Uint8Array(BUILT_PAGE_LIMITS.fileBytes + 1) }))).toMatchObject({ problem: "file_too_big", name: "a.png" });
    // Each small enough, and squeezed to almost nothing in the zip: together they are too much.
    const bomb = zip({ "index.html": HTML, "a.png": big, "b.png": big });
    expect(bomb.length).toBeLessThan(20_000);
    expect(problem(unpackPage(bomb))).toBe("page_too_big");
  });

  it("never lets a file grow past the size it was counted at, by lying or by sharing bytes", () => {
    const large = new Uint8Array(100_000).fill(7);
    const z = zip({ "index.html": HTML, "a.png": large });
    // One that says less than it holds is cut there: it never takes more room than was counted.
    const less = unpackPage(lie(z, "a.png", { 24: 10 }));
    expect(less.ok && less.page.files.get("a.png")!.length).toBe(10);
    expect(less.ok && less.page.bytes).toBe(HTML.length + 10);
    // One that says more than it holds is refused.
    expect(problem(unpackPage(lie(z, "a.png", { 24: 100_050 })))).toBe("damaged");
    const noise = Uint8Array.from({ length: 4000 }, (_, i) => (i * 7919) % 251);
    const stored = zipSync({ "index.html": HTML, "a.png": noise, "b.png": noise, "c.png": noise }, { level: 0 });
    expect(problem(unpackPage(stored))).toBe("ok");
    // Stored whole but listed as a byte: it would copy far more than it counted.
    expect(problem(unpackPage(lie(stored, "a.png", { 24: 1 })))).toBe("damaged");
    // Three files over the same run of bytes, each longer than its share of the zip.
    const whole = stored.length - 400;
    const shared = ["a.png", "b.png", "c.png"].reduce<Uint8Array>((b, n) => lie(b, n, { 20: whole - 4000, 24: whole - 4000, 42: 0 }), stored);
    expect(problem(unpackPage(shared))).toBe("damaged");
  });

  it("refuses what isn't a whole zip", () => {
    const z = zip({ "index.html": HTML, "a.js": strToU8("1".repeat(500)) });
    expect(problem(unpackPage(strToU8("<!doctype html><title>Not a zip at all</title>")))).toBe("not_a_zip");
    expect(problem(unpackPage(new Uint8Array(0)))).toBe("not_a_zip");
    expect(problem(unpackPage(z.subarray(0, z.length - 30)))).toBe("damaged");
    expect(problem(unpackPage(z.subarray(0, 40)))).toBe("damaged");
    expect(problem(unpackPage(zip({})))).toBe("empty");
    expect(problem(unpackPage(zip({ ".DS_Store": strToU8("x") })))).toBe("empty");
  });

  it("packs what it kept so it opens to the same files", () => {
    const first = unpackPage(zip({ "index.html": HTML, "a/b.css": strToU8("a{}"), "__proto__.js": strToU8("1") }));
    if (!first.ok) throw new Error(first.problem);
    const again = unpackPage(packPage(first.page.files));
    expect(again).toEqual({ ok: true, page: { ...first.page, leftOut: [] } });
  });
});
