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

/** Raw deflate that holds nothing: empty blocks, each with tables of its own to read. */
function emptyBlocks(length: number): Uint8Array {
  const bits: number[] = [];
  const put = (v: number, n: number) => {
    for (let i = 0; i < n; i++) bits.push((v >> i) & 1);
  };
  const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  // Eight of them end on a whole byte, so they repeat.
  for (let k = 0; k < 8; k++) {
    for (const [v, n] of [[0, 1], [2, 2], [0, 5], [0, 5], [14, 4]] as const) put(v, n);
    for (const code of order.slice(0, 18)) put(code === 18 || code === 1 ? 1 : 0, 3);
    for (const [v, n] of [[1, 1], [127, 7], [1, 1], [107, 7], [0, 1], [0, 1], [0, 1]] as const) put(v, n);
  }
  const unit = Buffer.alloc(bits.length / 8);
  bits.forEach((b, i) => (unit[i >> 3]! |= b << (i & 7)));
  return Buffer.alloc(length - (length % unit.length), unit);
}

/** A zip of one index.html that holds these deflated bytes and says it unpacks to `size`. */
function packed(data: Uint8Array, size: number): Uint8Array {
  const name = Buffer.from("index.html");
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(8, 8);
  head.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt32LE(size, 24);
  entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return new Uint8Array(Buffer.concat([head, name, data, entry, name, end]));
}

describe("opening the zip an editor sent", () => {
  it("keeps the page's files, with their bytes, in path order", async () => {
    const u = await unpackPage(zip({ "index.html": HTML, assets: { "b.css": strToU8("a{}"), "a-Bx_1~.js": strToU8("1") } }));
    expect(paths(u)).toEqual(["assets/a-Bx_1~.js", "assets/b.css", "index.html"]);
    if (!u.ok) return;
    expect(u.page.files.get("index.html")).toEqual(HTML);
    expect(u.page.bytes).toBe(HTML.length + 4);
    expect(u.page.leftOut).toEqual([]);
  });

  it("takes the folder off when the whole folder was zipped, and only then", async () => {
    expect(paths(await unpackPage(zip({ dist: { "index.html": HTML, js: { "a.js": strToU8("1") } } })))).toEqual(["index.html", "js/a.js"]);
    expect(problem(await unpackPage(zip({ dist: { "index.html": HTML }, "other.css": strToU8("a{}") })))).toBe("no_index");
    expect(problem(await unpackPage(zip({ "home.html": HTML })))).toBe("no_index");
  });

  it("reads the back slashes older Windows zips have as folders", async () => {
    expect(paths(await unpackPage(zip({ "index.html": HTML, "assets\\a.js": strToU8("1") })))).toEqual(["assets/a.js", "index.html"]);
  });

  it("leaves out what no visitor needs, says so, and never stores it", async () => {
    const u = await unpackPage(zip({ "index.html": HTML, ".DS_Store": strToU8("x"), "__MACOSX/._index.html": strToU8("x"), ".vite/manifest.json": strToU8("{}"), "assets/a.js.map": strToU8("secret source") }));
    expect(paths(u)).toEqual(["index.html"]);
    if (!u.ok) return;
    expect(u.page.leftOut).toHaveLength(4);
    expect(Buffer.from(packPage(u.page.files)).includes("secret source")).toBe(false);
  });

  it("refuses a zip of the whole project, which can hold secrets", async () => {
    for (const name of [".env", ".env.local", "app/.env.production", "package.json", "node_modules/a/index.js", ".git/config", "tsconfig.app.json"]) {
      expect([name, problem(await unpackPage(zip({ "index.html": HTML, [name]: strToU8("KEY=1") })))]).toEqual([name, "project_folder"]);
    }
  });

  it("refuses a path that climbs out of its folder, or starts at the top of a disk", async () => {
    for (const name of ["../a.js", "a/../../b.js", "/etc/a.js", "C:\\a.js", "a//b.js", "a/./b.js", "..\\a.js", "a\u0000.js", "a\n.js", "a\u202e.js", "a%2e.js", "a?.js", "a#.js", ` a.js`, `a./b.js`, `${"a".repeat(200)}.js`]) {
      expect([name, problem(await unpackPage(zip({ "index.html": HTML, [name]: strToU8("1") })))]).toEqual([name, "bad_path"]);
    }
  });

  it("refuses a name of thousands of accents before joining them, which takes long", async () => {
    const name = `${"\u0301".repeat(10_000)}${"\u0316".repeat(10_000)}.png`;
    const started = performance.now();
    const r = await unpackPage(zip({ "index.html": HTML, [name]: strToU8("1") }));
    expect(performance.now() - started).toBeLessThan(150);
    expect(r).toMatchObject({ ok: false, problem: "bad_path" });
    // A long name in any language still fits, its accents apart as a Mac writes them.
    expect(paths(await unpackPage(zip({ "index.html": HTML, [`${"é".repeat(190).normalize("NFD")}.png`]: strToU8("1") })))).toContain(`${"é".repeat(190)}.png`);
  });

  it("refuses the same file twice, however its name is written", async () => {
    expect(problem(await unpackPage(zip({ "index.html": HTML, "a/b.js": strToU8("1"), "a\\b.js": strToU8("2") })))).toBe("same_file_twice");
    expect(problem(await unpackPage(zip({ "index.html": HTML, "\u00e9.js": strToU8("1"), "e\u0301.js": strToU8("2") })))).toBe("same_file_twice");
  });

  it("refuses anything but web files, naming it", async () => {
    for (const name of ["brochure.pdf", "run.sh", "a.php", "clip.mp4", "noending", "a.js.exe", "a.wasm"]) {
      expect(await unpackPage(zip({ "index.html": HTML, [name]: strToU8("1") }))).toEqual({ ok: false, problem: "file_type", name });
    }
  });

  it("holds the page to its limits: files, one file, every file together", async () => {
    const many = (n: number) => zip({ "index.html": HTML, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`a${i}.txt`, strToU8("1")])) });
    expect(problem(await unpackPage(many(199)))).toBe("ok");
    expect(problem(await unpackPage(many(200)))).toBe("too_many_files");
    const big = new Uint8Array(BUILT_PAGE_LIMITS.fileBytes);
    expect(problem(await unpackPage(zip({ "index.html": HTML, "a.png": big })))).toBe("ok");
    expect(await unpackPage(zip({ "index.html": HTML, "a.png": new Uint8Array(BUILT_PAGE_LIMITS.fileBytes + 1) }))).toMatchObject({ problem: "file_too_big", name: "a.png" });
    // Each small enough, and squeezed to almost nothing in the zip: together they are too much.
    const bomb = zip({ "index.html": HTML, "a.png": big, "b.png": big });
    expect(bomb.length).toBeLessThan(20_000);
    expect(problem(await unpackPage(bomb))).toBe("page_too_big");
  });

  it("never lets a file grow past the size it was counted at, by lying or by sharing bytes", async () => {
    const large = new Uint8Array(100_000).fill(7);
    const z = zip({ "index.html": HTML, "a.png": large });
    // One that says less than it holds stops there and is refused, as is one that says more.
    expect(problem(await unpackPage(lie(z, "a.png", { 24: 10 })))).toBe("damaged");
    expect(problem(await unpackPage(lie(z, "a.png", { 24: 0 })))).toBe("damaged");
    expect(problem(await unpackPage(lie(z, "a.png", { 24: 100_050 })))).toBe("damaged");
    const noise = Uint8Array.from({ length: 4000 }, (_, i) => (i * 7919) % 251);
    const stored = zipSync({ "index.html": HTML, "a.png": noise, "b.png": noise, "c.png": noise }, { level: 0 });
    expect(problem(await unpackPage(stored))).toBe("ok");
    // Stored whole but listed as a byte: it would copy far more than it counted.
    expect(problem(await unpackPage(lie(stored, "a.png", { 24: 1 })))).toBe("damaged");
    // Three files over the same run of bytes, each longer than its share of the zip.
    const whole = stored.length - 400;
    const shared = ["a.png", "b.png", "c.png"].reduce<Uint8Array>((b, n) => lie(b, n, { 20: whole - 4000, 24: whole - 4000, 42: 0 }), stored);
    expect(problem(await unpackPage(shared))).toBe("damaged");
  });

  it("doesn't hold everyone else up over a file that unpacks to nothing, slowly", async () => {
    // Deflate blocks that each set up their own tables and then hold no bytes, all the way to the limit.
    const slow = packed(emptyBlocks(BUILT_PAGE_LIMITS.zipBytes - 1000), 1);
    let turns = 0;
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      turns += 1;
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const started = performance.now();
    expect(problem(await unpackPage(slow))).toBe("damaged");
    const took = performance.now() - started;
    clearInterval(beat);
    // The main thread kept turning throughout: whatever the file took, nothing near all of it was one wait.
    expect(turns).toBeGreaterThan(5);
    expect(longest).toBeLessThan(Math.max(500, took / 2));
  }, 60_000);

  it("reads names as UTF-8 whether or not the zip says so, and refuses ones that aren't", async () => {
    for (const name of ["café.png", "über.png", "Привет.png", "写真.webp"]) {
      const z = zip({ "index.html": HTML, [name]: strToU8("1") });
      const at = listed(z).get(name)!;
      const quiet = Buffer.from(z);
      expect(quiet.readUInt16LE(at + 8) & 0x800, name).toBe(0x800);
      quiet.writeUInt16LE(0, at + 8);
      expect(paths(await unpackPage(new Uint8Array(quiet))), name).toEqual([name.normalize("NFC"), "index.html"].sort());
    }
    const old = Buffer.from(zip({ "index.html": HTML, "cafee.png": strToU8("1") }));
    // An older Windows tool's é, in its own code page.
    old[listed(old).get("cafee.png")! + 46 + 3] = 0x82;
    expect(await unpackPage(new Uint8Array(old))).toEqual({ ok: false, problem: "bad_path", name: "caf?e.png" });
  });

  it("refuses what isn't a whole zip", async () => {
    const z = zip({ "index.html": HTML, "a.js": strToU8("1".repeat(500)) });
    expect(problem(await unpackPage(strToU8("<!doctype html><title>Not a zip at all</title>")))).toBe("not_a_zip");
    expect(problem(await unpackPage(new Uint8Array(0)))).toBe("not_a_zip");
    expect(problem(await unpackPage(z.subarray(0, z.length - 30)))).toBe("damaged");
    expect(problem(await unpackPage(z.subarray(0, 40)))).toBe("damaged");
    expect(problem(await unpackPage(zip({})))).toBe("empty");
    expect(problem(await unpackPage(zip({ ".DS_Store": strToU8("x") })))).toBe("empty");
  });

  it("packs what it kept so it opens to the same files", async () => {
    const first = await unpackPage(zip({ "index.html": HTML, "a/b.css": strToU8("a{}"), "__proto__.js": strToU8("1") }));
    if (!first.ok) throw new Error(first.problem);
    const again = await unpackPage(packPage(first.page.files));
    expect(again).toEqual({ ok: true, page: { ...first.page, leftOut: [] } });
  });
});
