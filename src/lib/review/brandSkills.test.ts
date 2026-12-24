import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSkill } from "@/lib/brandSkills/store";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { brandSkillsItem, loadReview } from "./summary";

const admin: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" };
const words = { name: "Product drop", description: "d", jobs: [], instructions: "x" };
const rows = async (ctx: TenantContext, db: FakeFirestore) => (await loadReview(ctx, { lifecycle: false, includeContent: false }, db)).items.filter((i) => i.kind === "brand_skill");

beforeEach(() => vi.stubEnv("BRAND_SKILLS_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("skills waiting in Review", () => {
  it("is one row for admins, with the switch on, and only for members' saves", async () => {
    const db = new FakeFirestore();
    await createSkill(admin, words, { admin: true }, { db });
    expect(await rows(admin, db)).toEqual([]);
    await createSkill(admin, words, { admin: false }, { db });
    expect(await rows(admin, db)).toMatchObject([{ title: "“Product drop” is waiting to be turned on" }]);
    expect(await rows({ ...admin, role: "member" }, db)).toEqual([]);
    expect(await rows({ ...admin, tenantId: "ten_B" }, db)).toEqual([]);
    vi.stubEnv("BRAND_SKILLS_ENABLED", "");
    expect(await rows(admin, db)).toEqual([]);
  });

  it("counts several in one row that opens the list", () => {
    const face = { version: 2, name: "Recap", description: "", jobs: [], words: 1, look: "ready" as const, checked: true };
    const s = (id: string, waiting = true) => ({ id, waiting, newest: face, on: { ...face, version: 1 } });
    expect(brandSkillsItem([s("a"), s("b"), s("c", false)])).toMatchObject({ title: "2 skills are waiting to be turned on", href: "/admin/brand-kit/skills" });
    expect(brandSkillsItem([s("a")])).toMatchObject({ detail: "Version 1 stays on until you decide", href: "/admin/brand-kit/skills/a" });
    expect(brandSkillsItem([])).toBeNull();
  });
});
