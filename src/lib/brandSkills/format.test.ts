import { describe, expect, it } from "vitest";
import { countWords, readsAsAlwaysTrue } from "@/lib/types/brandSkill";
import { readSkillMd, skillSlug, writeSkillMd } from "./format";

const read = (file: string) => {
  const r = readSkillMd(file);
  if (!r.ok) throw new Error(r.error);
  return r.skill;
};

describe("SKILL.md", () => {
  it("gives back what was written, the brand's own name and jobs included", () => {
    const words = { name: "Product drop: autumn", description: 'Use when "announcing" a restock: yes', jobs: ["posts" as const, "newsletters" as const], instructions: "1. Say the date.\n\n---\n\n2. Price comes last." };
    const file = writeSkillMd(words);
    expect(file).toMatch(/^---\nname: product-drop-autumn\n/);
    expect(read(file)).toEqual({ ...words, header: "" });
  });

  it("reads long descriptions over several lines, and Windows line endings", () => {
    const s = read("---\r\nname: recap\r\ndescription: >\r\n  Use after a market\r\n  weekend.\r\n---\r\n\r\nWrite it up.\r\n");
    expect(s).toMatchObject({ name: "recap", description: "Use after a market weekend.", instructions: "Write it up." });
  });

  it("keeps settings it doesn't use, and writes them back", () => {
    const s = read("---\nname: recap\ndescription: d\nallowed-tools: Bash, Read\nlicense: MIT\nhooks:\n  after: [one, two]\nmetadata:\n  author: ana\n---\nGo.");
    const again = read(writeSkillMd(s));
    expect(again).toEqual(s);
    const file = writeSkillMd(s);
    for (const kept of ["allowed-tools: Bash, Read", "license: MIT", "author: ana", "- one"]) expect(file).toContain(kept);
  });

  it("keeps metadata that isn't a list of settings as it came", () => {
    const s = read("---\nname: recap\ndescription: d\nmetadata: plain\n---\nGo.");
    expect(writeSkillMd({ ...s, name: "Recap", jobs: ["posts"] })).toContain("metadata: plain");
  });

  it("reads a file with no header as instructions, and an empty header as none", () => {
    expect(read("# Steps\nDo it.")).toEqual({ name: "", description: "", jobs: [], instructions: "# Steps\nDo it.", header: "" });
    expect(read("---\n---\nDo it.")).toMatchObject({ name: "", instructions: "Do it." });
  });

  it("refuses a header that is broken, isn't settings, or grows when its references are followed", () => {
    for (const header of ["name: [", "- a\n- b", "x: !!js/function 'a'"]) expect(readSkillMd(`---\n${header}\n---\nGo.`)).toEqual({ ok: false, error: "bad_header" });
    const bomb = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]", ...Array.from({ length: 8 }, (_, i) => `a${i + 1}: &a${i + 1} [${Array(10).fill(`*a${i}`).join(", ")}]`)].join("\n");
    expect(readSkillMd(`---\n${bomb}\n---\nGo.`)).toEqual({ ok: false, error: "bad_header" });
  });

  it("makes the format's name from any name", () => {
    expect(skillSlug("  Café & Crème!  ")).toBe("cafe-creme");
    expect(skillSlug("商品発売")).toBe("skill");
    expect(skillSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(skillSlug("a".repeat(63) + " b")).toBe("a".repeat(63));
    expect(read(writeSkillMd({ name: "商品発売", description: "d", jobs: [], instructions: "x" })).name).toBe("商品発売");
  });
});

describe("the page's hints", () => {
  it("counts words, and characters where a language has no spaces", () => {
    expect(countWords("one two\n three")).toBe(3);
    expect(countWords("商品発売 now")).toBe(5);
    expect(countWords("  ")).toBe(0);
  });

  it("notices a skill that is always true, and leaves steps alone", () => {
    expect(readsAsAlwaysTrue("# Rules\nAlways say hello.\nNever shout.\nWe always sign off warmly.")).toBe(true);
    expect(readsAsAlwaysTrue("Open with the date.\nAlways add a photo.\nPrice comes last.")).toBe(false);
    expect(readsAsAlwaysTrue("Always be kind.")).toBe(false);
  });
});
