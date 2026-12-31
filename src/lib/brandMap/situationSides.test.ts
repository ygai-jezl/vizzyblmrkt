import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { parseSituationLines } from "./findSituations";
import { createSituation } from "./situations";
import { SideIn, sideOf, sidePromptVars } from "./situationSides";
import { createSituationFromRequest, editSituationFromRequest } from "./situationsApi";

// Buying for themselves or their home, a third side of a buying situation (Work task 87). Made up words.
const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const GIFT = "I need a present by Saturday";
const offerOn = () => {
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
};
beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "");
});
afterEach(() => vi.unstubAllEnvs());

const prompt = () =>
  renderPrompt("brand.map_situations", { brand_name: "Moss & Wool", site: "x", today: "2026-12-31", identity: "", own_pages: "", passages: "", existing: "", customers: "", have: "", max: 10, ...sidePromptVars() });

describe("whose stake a buying situation turns on", () => {
  it("off, asks research for the two sides in the words it always used, and reads no third", () => {
    const p = prompt();
    expect(p).toContain("Walk the W's, from two sides:\n- WHY they start looking");
    expect(p).toContain(
      "- The business side is the organisation's own goals: costs, growth, risk. The professional side is the person's own stake: looking good to the board, not getting caught out, saving their own time.\n\nEach situation is one moment a real buyer is in, said the way they would say it (\"Our clicks from Google are falling, but our rankings aren't\"), never a feature or a category name.",
    );
    expect(p).toContain("| <who they are> | <business|professional> | <what they want> |");
    expect(p).not.toContain("[[");
    expect(p).not.toMatch(/personal/i);
    expect(sideOf("personal")).toBe("business");
    expect(parseSituationLines(`SITUATION: ${GIFT} | when | this week | A sister | personal | A present she'll wear | Rushed | none`)[0]).toMatchObject({ side: "business" });
  });

  it("on, asks for someone buying for themselves or their home too, and reads the answer", () => {
    offerOn();
    const p = prompt();
    expect(p).toContain("from three sides:");
    expect(p).toContain("The personal side is someone buying for themselves, their home, their family or their pets");
    expect(p).toContain("<business|professional|personal>");
    expect(p).not.toContain("[[");
    expect(parseSituationLines(`SITUATION: ${GIFT} | when | this week | A sister | Personal | A present she'll wear | Rushed | none`)[0]).toMatchObject({ side: "personal" });
    expect(sideOf("professional")).toBe("professional");
    expect(sideOf("anything else")).toBe("business");
  });

  it("takes personal from a person or Vizzy only while it's on", () => {
    expect(SideIn.safeParse("personal").success).toBe(false);
    expect(SideIn.safeParse("professional").success).toBe(true);
    offerOn();
    expect(SideIn.safeParse("personal").success).toBe(true);
    expect(SideIn.safeParse("at home").success).toBe(false);
  });

  it("refuses to add or change one to personal while it's off, and still saves one that already is", async () => {
    const db = new FakeFirestore();
    const deps = { db, embed: { embedSearch: async () => [] } } as never;
    expect((await createSituationFromRequest(ctx, { text: GIFT, side: "personal" }, deps)).status).toBe(400);

    offerOn();
    const added = await createSituationFromRequest(ctx, { text: GIFT, side: "personal" }, deps);
    expect(added.status).toBe(200);
    const personal = await createSituation(ctx, { text: "The old one has a hole in it", side: "personal" }, deps);
    const business = await createSituation(ctx, { text: "The team needs new aprons", side: "business" }, deps);
    if (!personal.ok || !business.ok) throw new Error("not made");

    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    const edit = (s: { id: string; rev: number }, body: object) => editSituationFromRequest(ctx, s.id, { baseRev: s.rev, ...body }, deps);
    expect((await edit(business.value, { side: "personal" })).status).toBe(400);
    const saved = await edit(personal.value, { who: "Someone who mends things", side: "personal" });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(await saved.json())).toContain('"side":"personal"');
  });
});
