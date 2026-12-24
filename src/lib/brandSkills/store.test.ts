import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, type BrandSkill, type BrandSkillWords } from "@/lib/types/brandSkill";
import { createSkill, declineVersion, exportSkill, getSkill, getVersion, goBack, listSkills, listVersions, removeSkill, saveSkill, turnOff, turnOn, type SkillsResult } from "./store";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a" };
const B: TenantContext = { ...A, tenantId: "ten_B", userId: "usr_b" };
const words = (over: Partial<BrandSkillWords> = {}): BrandSkillWords => ({ name: "Product drop", description: "Use when a product is restocked", jobs: ["posts"], instructions: "Say the date first.", ...over });
const admin = { admin: true };
const member = { admin: false };

let db: FakeFirestore;
let deps: { db: FakeFirestore };
beforeEach(() => {
  db = new FakeFirestore();
  deps = { db };
});
const value = <T>(r: SkillsResult<T>): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const make = async (over: Partial<BrandSkillWords> = {}, by = admin): Promise<BrandSkill> => value(await createSkill(A, words(over), by, deps));

describe("writing", () => {
  it("starts a skill at version 1, off, and waiting only when a member wrote it", async () => {
    expect(await make()).toMatchObject({ on: null, waiting: false, newest: { version: 1, words: 4 } });
    expect(await make({}, member)).toMatchObject({ on: null, waiting: true });
  });

  it("saves a change as the next version and leaves the one in use on", async () => {
    const s = await make();
    value(await turnOn(A, s.id, 1, deps));
    const saved = value(await saveSkill(A, s.id, words({ instructions: "Say the price last." }), 1, member, deps));
    expect(saved).toMatchObject({ on: { version: 1 }, newest: { version: 2 }, waiting: true });
    expect((await getVersion(A, s.id, 1, deps))?.instructions).toBe("Say the date first.");
    expect((await getVersion(A, s.id, 2, deps))?.instructions).toBe("Say the price last.");
  });

  it("makes no version when nothing changed", async () => {
    const s = await make();
    expect(value(await saveSkill(A, s.id, words(), 1, admin, deps)).newest.version).toBe(1);
  });

  it("never loses a version when two people save at once", async () => {
    const s = await make();
    const both = await Promise.all(["one", "two"].map((t) => saveSkill(A, s.id, words({ instructions: t }), 1, admin, deps)));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ status: 409, error: "newer_version" });
    expect(await listVersions(A, s.id, deps)).toHaveLength(2);
  });

  it("goes back by copying, so history is never rewritten", async () => {
    const s = await make();
    value(await saveSkill(A, s.id, words({ instructions: "two" }), 1, admin, deps));
    expect(value(await goBack(A, s.id, 1, 2, admin, deps)).newest.version).toBe(3);
    expect(await getVersion(A, s.id, 3, deps)).toMatchObject({ instructions: "Say the date first.", copyOf: 1 });
    expect((await listVersions(A, s.id, deps)).map((v) => v.version)).toEqual([3, 2, 1]);
    expect(await goBack(A, s.id, 9, 3, admin, deps)).toMatchObject({ status: 404 });
  });

  it("stops at the most a brand can keep", async () => {
    for (let i = 0; i < BRAND_SKILL_LIMITS.MAX_SKILLS; i += 1) await make({ name: `Skill ${i}` });
    expect(await createSkill(A, words(), admin, deps)).toMatchObject({ status: 409, error: "too_many_skills" });
    expect((await createSkill(B, words(), admin, deps)).ok).toBe(true);
  });
});

describe("turning on and off", () => {
  it("turns on only the newest version, and clears the wait", async () => {
    const s = await make({}, member);
    value(await saveSkill(A, s.id, words({ instructions: "two" }), 1, member, deps));
    expect(await turnOn(A, s.id, 1, deps)).toMatchObject({ status: 409, error: "newer_version" });
    expect(value(await turnOn(A, s.id, 2, deps))).toMatchObject({ on: { version: 2 }, waiting: false, turnedOnBy: "usr_a" });
    expect(value(await turnOff(A, s.id, deps))).toMatchObject({ on: null, waiting: false });
  });

  it("says no to the version the admin read, and keeps the one that is on", async () => {
    const s = await make();
    value(await turnOn(A, s.id, 1, deps));
    value(await saveSkill(A, s.id, words({ instructions: "two" }), 1, member, deps));
    expect(await declineVersion(A, s.id, 1, deps)).toMatchObject({ status: 409, error: "newer_version" });
    expect((await getSkill(A, s.id, deps))?.waiting).toBe(true);
    expect(value(await declineVersion(A, s.id, 2, deps))).toMatchObject({ on: { version: 1 }, waiting: false, newest: { version: 2 } });
  });

  it("still asks about a waiting version when the one in use is turned off", async () => {
    const s = await make();
    value(await turnOn(A, s.id, 1, deps));
    value(await saveSkill(A, s.id, words({ instructions: "two" }), 1, member, deps));
    expect(value(await turnOff(A, s.id, deps))).toMatchObject({ on: null, waiting: true });
  });

  it("refuses one that is too long, which can still be saved", async () => {
    const s = await make({ instructions: "word ".repeat(BRAND_SKILL_LIMITS.MAX_WORDS_ON + 1) });
    expect(await turnOn(A, s.id, 1, deps)).toMatchObject({ status: 409, error: "too_long" });
  });

  it("stops at the most that can be on at once", async () => {
    for (let i = 0; i < BRAND_SKILL_LIMITS.MAX_ON; i += 1) value(await turnOn(A, (await make({ name: `Skill ${i}` })).id, 1, deps));
    const more = await make();
    expect(await turnOn(A, more.id, 1, deps)).toMatchObject({ status: 409, error: "too_many_on" });
    // One that is already on can take its new version.
    const on = (await listSkills(A, deps)).find((x) => x.on)!;
    value(await saveSkill(A, on.id, words({ name: on.newest.name, instructions: "two" }), 1, admin, deps));
    expect((await turnOn(A, on.id, 2, deps)).ok).toBe(true);
  });
});

describe("removing", () => {
  it("takes every version with it", async () => {
    const s = await make();
    value(await saveSkill(A, s.id, words({ instructions: "two" }), 1, admin, deps));
    value(await removeSkill(A, s.id, admin, deps));
    expect(await getSkill(A, s.id, deps)).toBeNull();
    for (const v of [1, 2]) expect(await getVersion(A, s.id, v, deps)).toBeNull();
  });

  it("lets a member remove only their own that was never on", async () => {
    const other = { ...A, userId: "usr_other" };
    const s = await make({}, member);
    expect(await removeSkill(other, s.id, member, deps)).toMatchObject({ status: 403 });
    expect((await removeSkill(A, s.id, member, deps)).ok).toBe(true);
    const used = await make({}, member);
    value(await turnOn(A, used.id, 1, deps));
    value(await turnOff(A, used.id, deps));
    expect(await removeSkill(A, used.id, member, deps)).toMatchObject({ status: 403 });
  });
});

describe("another brand", () => {
  it("can't list, read, change, export or remove it, even with its id", async () => {
    const s = await make();
    expect(await listSkills(B, deps)).toEqual([]);
    expect(await getSkill(B, s.id, deps)).toBeNull();
    expect(await getVersion(B, s.id, 1, deps)).toBeNull();
    expect(await listVersions(B, s.id, deps)).toEqual([]);
    const tries = await Promise.all([
      saveSkill(B, s.id, words({ instructions: "theirs" }), 1, admin, deps),
      goBack(B, s.id, 1, 1, admin, deps),
      turnOn(B, s.id, 1, deps),
      turnOff(B, s.id, deps),
      declineVersion(B, s.id, 1, deps),
      removeSkill(B, s.id, admin, deps),
      exportSkill(B, s.id, 1, deps),
    ]);
    for (const r of tries) expect(r).toMatchObject({ ok: false, status: 404 });
    expect(await getSkill(A, s.id, deps)).toEqual(s);
  });
});

describe("export", () => {
  it("zips one folder with SKILL.md, the newest version unless another is named", async () => {
    const s = await make();
    value(await saveSkill(A, s.id, words({ instructions: "Second." }), 1, admin, deps));
    const text = async (v: number | null) => {
      const { filename, zip } = value(await exportSkill(A, s.id, v, deps));
      expect(filename).toBe("product-drop.zip");
      const files = unzipSync(zip);
      expect(Object.keys(files)).toEqual(["product-drop/SKILL.md"]);
      return strFromU8(files["product-drop/SKILL.md"]!);
    };
    expect(await text(null)).toContain("Second.");
    expect(await text(1)).toContain("Say the date first.");
    expect(await exportSkill(A, s.id, 7, deps)).toMatchObject({ status: 404 });
  });
});
