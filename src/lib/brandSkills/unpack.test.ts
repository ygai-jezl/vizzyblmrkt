import { strToU8, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
import { UNPACK_LIMITS, unpack } from "./unpack";

const MD = strToU8("---\nname: recap\ndescription: d\n---\nGo.");
const zip = (files: Zippable) => Buffer.from(zipSync(files));
const open = (files: Zippable) => unpack(zip(files), "x.zip");
const refused = (r: ReturnType<typeof unpack>) => (r.ok ? "opened" : r.error);

describe("opening what a person brings", () => {
  it("takes a .md as one skill, and goes by the bytes rather than the name", () => {
    expect(unpack(Buffer.from(MD), "SKILL.md")).toMatchObject({ ok: true, packages: [{ dir: "", files: [] }] });
    expect(unpack(zip({ "SKILL.md": MD }), "recap.md")).toMatchObject({ ok: true, packages: [{ dir: "" }] });
    expect(refused(unpack(Buffer.from("%PDF-1.7"), "x.pdf"))).toBe("wrong_type");
    expect(refused(unpack(Buffer.alloc(0), "SKILL.md"))).toBe("empty");
  });

  it("gives back every file byte for byte, from the skill's folder, packed or not", () => {
    const every = Uint8Array.from({ length: 256 }, (_, i) => i);
    const r = open({ "recap/SKILL.md": MD, "recap/scripts/a.py": strToU8("print(1)\n"), "recap/assets/b.png": [every, { level: 0 }], "recap/evals/c.json": every, "recap/empty.txt": new Uint8Array() });
    if (!r.ok) throw new Error(r.error);
    const [p] = r.packages;
    expect(p!.dir).toBe("recap");
    expect(Object.fromEntries(p!.files.map((f) => [f.path, new Uint8Array(f.bytes)]))).toEqual({ "scripts/a.py": strToU8("print(1)\n"), "assets/b.png": every, "evals/c.json": every, "empty.txt": new Uint8Array() });
  });

  it("lists every skill in it, and counts what sits outside them", () => {
    const r = open({ "README.md": MD, "skills/a/SKILL.md": MD, "skills/a/x.md": MD, "skills/ab/skill.md": MD, "__MACOSX/skills/a/._SKILL.md": MD, "skills/.DS_Store": MD });
    if (!r.ok) throw new Error(r.error);
    expect(r.packages.map((p) => [p.dir, p.files.map((f) => f.path)])).toEqual([["skills/a", ["x.md"]], ["skills/ab", []]]);
    expect(r.outside).toBe(1);
  });

  it("opens what ordinary tools make: names from ./, old Windows letters, and a Mac's own files", () => {
    const names = (r: ReturnType<typeof unpack>) => (r.ok ? r.packages.map((p) => [p.dir, p.files.map((f) => f.path)]) : r.error);
    expect(names(open({ "./": new Uint8Array(), "./SKILL.md": MD, "./a/b.md": MD, "Icon\r": MD, "a/._b.md": MD }))).toEqual([["", ["a/b.md"]]]);
    const old = zip({ "SKILL.md": MD, "cafX.md": MD });
    for (let i = old.indexOf("cafX"); i >= 0; i = old.indexOf("cafX", i + 1)) old[i + 3] = 0x82;
    expect(names(unpack(old, "x.zip"))).toEqual([["", ["caf\u00e9.md"]]]);
    expect(refused(open({ "SKILL.md": MD, "./../x.md": MD }))).toBe("unsafe_zip");
  });

  it("refuses a file name that hides words", () => expect(refused(open({ "SKILL.md": MD, "no\u{e0148}tes.md": MD }))).toBe("unsafe_zip"));

  it("refuses one with no skill", () => expect(refused(open({ "README.md": MD }))).toBe("no_skill"));
});

describe("a crafted .zip", () => {
  it.each(["../evil.md", "a/../../evil.md", "/etc/x", "C:/x", "a//b", "a/./b", "..\\evil.md", "a\u202Etxt.md", "a\nb"])("is refused for the path %j", (path) => {
    expect(refused(open({ "SKILL.md": MD, [path]: MD }))).toBe("unsafe_zip");
  });

  it("is refused for a link", () => {
    expect(refused(open({ "SKILL.md": MD, "notes.md": [strToU8("/etc/passwd"), { os: 3, attrs: (0o120777 << 16) >>> 0 }] }))).toBe("unsafe_zip");
  });

  it("is refused for two entries that land on one file", () => {
    expect(refused(open({ "SKILL.md": MD, "skill.MD": MD }))).toBe("unsafe_zip");
  });

  it("is refused for too many files, or too much packed", () => {
    const many = Object.fromEntries(Array.from({ length: UNPACK_LIMITS.FILES + 1 }, (_, i) => [`f${i}.md`, MD]));
    expect(refused(open(many))).toBe("too_many_files");
    expect(refused(unpack(Buffer.alloc(UNPACK_LIMITS.PACKED + 1), "x.zip"))).toBe("too_big");
  });

  it("is stopped by the real unpacked size, whatever size it claims", () => {
    const half = new Uint8Array(UNPACK_LIMITS.UNPACKED / 2 + 1);
    const bomb = zip({ "SKILL.md": MD, "a.bin": half, "b.bin": half });
    expect(bomb.length).toBeLessThan(200_000);
    // Every entry in the directory claims one byte.
    for (let i = bomb.indexOf("PK\x01\x02"); i >= 0; i = bomb.indexOf("PK\x01\x02", i + 4)) bomb.writeUInt32LE(1, i + 24);
    expect(refused(unpack(bomb, "x.zip"))).toBe("too_big_unpacked");
  });

  it("is refused when it is broken, changed or locked", () => {
    const good = zip({ "SKILL.md": [MD, { level: 0 }] });
    expect(refused(unpack(good.subarray(0, good.length - 30), "x.zip"))).toBe("bad_zip");
    const changed = Buffer.from(good);
    changed[changed.indexOf("Go.")] = 0x58;
    expect(refused(unpack(changed, "x.zip"))).toBe("bad_zip");
    const far = Buffer.from(good);
    far.writeUInt32LE(0x7fffffff, far.indexOf("PK\x01\x02") + 42);
    expect(refused(unpack(far, "x.zip"))).toBe("bad_zip");
    const locked = Buffer.from(good);
    locked.writeUInt16LE(1, locked.indexOf("PK\x01\x02") + 8);
    expect(refused(unpack(locked, "x.zip"))).toBe("locked_zip");
  });
});
