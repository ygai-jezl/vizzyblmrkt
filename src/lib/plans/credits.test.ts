import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  actionsCovering,
  CREDIT_ACTION_IDS,
  CREDIT_ACTIONS,
  CREDIT_TABLES,
  CREDITS_HEADING_NOTE,
  creditsOf,
  creditTableFor,
  FREE_PURPOSES,
  FREE_SUMMARY,
  imageActionOf,
  meteredPurposes,
  organisationPartOf,
  PROVISIONAL_NOTE,
} from "./credits";
import { ActionTally, aiUsage, countAction, countActions, usageMeter, usageMeterId } from "./meter";
import { isImageModel, MODEL_PRICES } from "./modelPrices";
import { RESOURCES } from "./resources";
import { DEFAULT_IMAGE_MODEL } from "@/lib/agents/modelConfig";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const NOV = () => new Date("2026-11-23T10:00:00.000Z");

const docOf = async (db: FakeFirestore, month = "2026-11") =>
  ((await forTenant(A, db).usageMeters.getById(usageMeterId("ten_A", month))) ?? undefined) as Record<string, unknown> | undefined;

function on() {
  vi.stubEnv("USAGE_METER_ENABLED", "true");
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("AI_CREDITS_ENABLED", "true");
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the price table", () => {
  it("covers every purpose the meter counts with an action, or makes it free with a reason", () => {
    const missing = meteredPurposes().filter((p) => actionsCovering(p).length === 0 && !FREE_PURPOSES[p]?.trim());
    expect(missing, "a purpose needs an action's price or a reason it is free").toEqual([]);
  });

  it("never makes a purpose both free and part of a price", () => {
    const both = meteredPurposes().filter((p) => actionsCovering(p).length > 0 && FREE_PURPOSES[p]);
    expect(both).toEqual([]);
  });

  it("names only purposes the meter knows", () => {
    const known = new Set<string>(meteredPurposes());
    for (const a of CREDIT_ACTIONS) for (const p of a.purposes) expect(known.has(p), `${a.id}: ${p}`).toBe(true);
    for (const p of Object.keys(FREE_PURPOSES)) expect(known.has(p), p).toBe(true);
  });

  it("prices every action in every table with a whole number", () => {
    for (const [month, table] of Object.entries(CREDIT_TABLES)) {
      expect(month).toMatch(/^\d{4}-\d{2}$/);
      for (const id of CREDIT_ACTION_IDS) expect(Number.isInteger(table[id]) && table[id] >= 0, `${month} ${id}`).toBe(true);
    }
    expect(CREDIT_ACTIONS.map((a) => a.id).sort()).toEqual([...CREDIT_ACTION_IDS].sort());
  });

  it("keeps the starting picks the plan names in the first table", () => {
    expect(CREDIT_TABLES["2026-11"]).toMatchObject({ vizzy_message: 4, vizzy_thinking: 6, vizzy_build: 20, post_or_email: 3, image: 4, image_detailed: 8, blog_hero: 12, blog_article: 35, autopilot_article: 45, research_google: 10, add_competitor: 50, waitlist_voice: 20 });
    expect(CREDIT_ACTIONS.filter((a) => a.headline)).toHaveLength(12);
  });

  it("prices Ask Vizzy, thinking at 12 from December 2026, every other price as November's", () => {
    const nov = creditTableFor("2026-11");
    const dec = creditTableFor("2026-12");
    expect(nov.vizzy_thinking).toBe(6);
    expect(dec.vizzy_thinking).toBe(12);
    expect({ ...dec, vizzy_thinking: nov.vizzy_thinking }).toEqual(nov);
    // What things cost shows the table in force now.
    expect(CREDIT_ACTIONS.find((a) => a.id === "vizzy_thinking")?.credits).toBe(12);
  });

  it("prices an idea page Vizzy writes as one build, and a block it changes at 2, in every table", () => {
    const build = CREDIT_ACTIONS.find((a) => a.id === "vizzy_build")!;
    expect(build).toMatchObject({ credits: 20, headline: true, purposes: ["vizzy_chat", "site_write", "carousel_write", "carousel_crops"] });
    const block = CREDIT_ACTIONS.find((a) => a.id === "page_block_change")!;
    expect(block).toMatchObject({ label: "Vizzy changes a page block", credits: 2, headline: false, purposes: ["site_write"] });
    expect(actionsCovering("site_write").sort()).toEqual(["page_block_change", "vizzy_build"]);
    for (const month of ["2026-11", "2026-12"]) {
      expect(creditTableFor(month).page_block_change, month).toBe(2);
      expect(creditTableFor(month).vizzy_build, month).toBe(20);
    }
  });

  it("prices a press release as a post or email, never a headline price", () => {
    expect(CREDIT_ACTIONS.find((a) => a.id === "press_release")).toMatchObject({ credits: 3, headline: false, purposes: ["press_release_write"] });
    expect(actionsCovering("press_release_write")).toEqual(["press_release"]);
  });

  it("prices adding a publisher at 20, under Publisher articles, never a headline price", () => {
    const add = CREDIT_ACTIONS.find((a) => a.id === "add_publisher")!;
    expect(add).toMatchObject({ credits: 20, headline: false, purposes: ["publisher_articles"] });
    expect(actionsCovering("publisher_articles")).toEqual(["add_publisher"]);
    // Finding and reading a publisher's feed stays free.
    expect(FREE_PURPOSES.publisher_site).toBeTruthy();
    expect(FREE_PURPOSES.publisher_titles).toBeTruthy();
    expect(RESOURCES.publisher_reads).toMatchObject({ label: "Publisher articles read", unit: "reads", capped: false, shownAs: "publisher_articles", purposes: ["publisher_articles"] });
  });

  it("follows the writing rules in every line people read", () => {
    const lines = [...CREDIT_ACTIONS.flatMap((a) => [a.label, a.note ?? ""]), ...Object.values(FREE_PURPOSES), FREE_SUMMARY, CREDITS_HEADING_NOTE, PROVISIONAL_NOTE];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("pricing a month", () => {
  it("prices a month with the table in force on its 1st, so a later table never moves it", () => {
    expect(creditTableFor("2026-11")).toBe(CREDIT_TABLES["2026-11"]);
    expect(creditTableFor("2026-12")).toBe(CREDIT_TABLES["2026-12"]);
    // A month before the first table, and one after the last, read the table in force for them.
    expect(creditTableFor("2026-01")).toBe(CREDIT_TABLES["2026-11"]);
    expect(creditTableFor("2027-03")).toBe(CREDIT_TABLES["2026-12"]);
    // December's price never moves November: the same thinking chats cost 6 each there, 12 after.
    expect(creditsOf({ actions: { vizzy_thinking: 2 } }, "2026-11").total).toBe(12);
    expect(creditsOf({ actions: { vizzy_thinking: 2 } }, "2026-12").total).toBe(24);
    const month = creditsOf({ actions: { blog_article: 3, vizzy_message: 21, image: 4, research_google: 1, retired_action: 2 } }, "2026-11");
    expect(month.total).toBe(3 * 35 + 21 * 4 + 4 * 4 + 10);
    expect(month.byAction.map((a) => [a.label, a.count, a.credits])).toEqual([
      ["Blog article", 3, 105],
      ["Ask Vizzy", 21, 84],
      ["Image", 4, 16],
      ["Research with Google", 1, 10],
      // An action this copy doesn't know is shown as counted, at no credits.
      ["retired_action", 2, 0],
    ]);
    expect(creditsOf(null, "2026-11")).toEqual({ total: 0, byAction: [] });
  });

  it("splits a brand moved mid-month between its organisations", () => {
    const doc = { actions: { blog_article: 3, vizzy_message: 10 }, orgParts: { org_old: { actions: { blog_article: 1, vizzy_message: 4 }, at: "2026-11-15T00:00:00.000Z" } } };
    expect(organisationPartOf(doc, "org_new", true)).toEqual({ blog_article: 2, vizzy_message: 6 });
    expect(organisationPartOf(doc, "org_old", false)).toEqual({ blog_article: 1, vizzy_message: 4 });
    // Moved back: the organisation it is in again gets everything but the other one's part.
    expect(organisationPartOf(doc, "org_old", true)).toEqual({ blog_article: 3, vizzy_message: 10 });
    expect(organisationPartOf({ actions: { image: 1 } }, "org_x", false)).toEqual({});
  });

  it("prices an image by what drew it and the model", () => {
    expect(imageActionOf("blog_hero", "gemini-nano-banana-2.1")).toBe("blog_hero");
    expect(imageActionOf("carousel", "gemini-2.5-flash-image")).toBe("carousel_slide");
    expect(imageActionOf("post_image", "gemini-3.1-flash-lite-image")).toBe("image");
    expect(imageActionOf("post_image", "gemini-3.1-flash-image")).toBe("image_detailed");
    expect(imageActionOf("ebook_image", "gemini-3.1-flash-image")).toBe("image_detailed");
    expect(imageActionOf("loop_learn", "gemini-3.1-flash-image")).toBeNull();
    expect(imageActionOf("images", "gemini-3.1-flash-image")).toBeNull();
    // By the model's price, not its name: the default email hero model draws a standard image.
    expect(imageActionOf("email_hero", DEFAULT_IMAGE_MODEL)).toBe("image");
    expect(imageActionOf("customize_image", "gemini-3.1-flash-lite-image")).toBe("image");
    expect(imageActionOf("post_image", "some-new-image-model")).toBe("image_detailed");
    expect(imageActionOf("post_image", "some-new-lite-image-model")).toBe("image");
  });

  it("covers every purpose an image is counted under with the action it counts as, for every image model", () => {
    const models = [...Object.keys(MODEL_PRICES).filter(isImageModel), "unknown-model", "unknown-lite-model"];
    for (const purpose of RESOURCES.images.purposes) {
      for (const model of models) {
        const action = imageActionOf(purpose, model);
        if (action) expect(CREDIT_ACTIONS.find((a) => a.id === action)?.purposes, `${purpose} ${model}`).toContain(purpose);
      }
    }
  });
});

describe("counting actions", () => {
  it("adds raw counts to the brand's month doc, only with AI credits on", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    await countAction(A, "blog_article", 1, { db, now: NOV });
    expect(await docOf(db)).toBeUndefined();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    await countAction(A, "blog_article", 1, { db, now: NOV });
    await countActions(A, { blog_article: 2, image: 0, ai_line: 3 }, { db, now: NOV });
    expect((await docOf(db))?.actions).toEqual({ blog_article: 3, ai_line: 3 });
  });

  it("needs the usage meter and plans as well", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    await countAction(A, "blog_article", 1, { db, now: NOV });
    expect(await docOf(db)).toBeUndefined();
  });

  it("rides the token write where the action ends with its tokens: one write", async () => {
    on();
    const db = new FakeFirestore();
    const writes = vi.spyOn(db, "collection");
    await usageMeter(A, "model_tokens", "vizzy_chat", { db, now: NOV }).record(30_000, { model: "gemini-3.8-flash", actions: { vizzy_thinking: 1 } });
    expect(writes).toHaveBeenCalledTimes(1);
    const doc = await docOf(db);
    expect(doc?.actions).toEqual({ vizzy_thinking: 1 });
    expect((doc?.meters as Record<string, { total: number }>).model_tokens?.total).toBe(30_000);
  });

  it("leaves the actions out of the token write while AI credits are off", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    const db = new FakeFirestore();
    await usageMeter(A, "model_tokens", "vizzy_chat", { db, now: NOV }).record(30_000, { model: "m", actions: { vizzy_thinking: 1 } });
    expect((await docOf(db))?.actions).toBeUndefined();
  });

  it("counts each image as standard or detailed by its model, with credits on, and as before with them off", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    await aiUsage(A, "post_image", { db, now: NOV }).recordImages(1, "gemini-3.1-flash-image");
    expect((await docOf(db))?.actions).toBeUndefined();
    expect((await docOf(db))?.meters).toMatchObject({ images: { total: 1, byPurpose: { post_image: 1 } } });
    expect((await docOf(db))?.meters).not.toHaveProperty("images.byModel");
    on();
    await aiUsage(A, "post_image", { db, now: NOV }).recordImages(1, "gemini-3.1-flash-image");
    await aiUsage(A, "email_block_image", { db, now: NOV }).recordImages(1, "gemini-3.1-flash-lite-image");
    await aiUsage(A, "loop_learn", { db, now: NOV }).recordImages(1, "gemini-3.1-flash-image");
    expect((await docOf(db))?.actions).toEqual({ image_detailed: 1, image: 1 });
  });

  it("keeps a run's counts and writes them once per brand", async () => {
    on();
    const db = new FakeFirestore();
    const tally = new ActionTally();
    tally.add("ai_line");
    tally.add("ai_line");
    tally.add("company_lookup", 3);
    expect(tally.get("ai_line")).toBe(2);
    const writes = vi.spyOn(db, "collection");
    await tally.flush(A, { db, now: NOV });
    expect(writes).toHaveBeenCalledTimes(1);
    // Flushed: nothing left to write.
    await tally.flush(A, { db, now: NOV });
    expect(writes).toHaveBeenCalledTimes(1);
    expect((await docOf(db))?.actions).toEqual({ ai_line: 2, company_lookup: 3 });
  });

  it("never fails the work when the write fails", async () => {
    on();
    const db = new FakeFirestore();
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("down");
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(countAction(A, "image", 1, { db, now: NOV })).resolves.toBeUndefined();
  });
});

describe("a brand's last visit (decision 37)", () => {
  const DAY = 86_400_000;
  const NOW_MS = Date.parse("2026-11-23T10:00:00.000Z");
  const seedBrand = (db: FakeFirestore, lastAdminVisitAt?: string) =>
    db.seed("tenants", "ten_A", { tenantName: "Acme", status: "active", region: "us", updatedAt: "2026-10-01T00:00:00.000Z", ...(lastAdminVisitAt ? { lastAdminVisitAt } : {}) });

  it("is noted at most once a day, only with AI credits on, with no member and no change to updatedAt", async () => {
    const { noteAdminVisit } = await import("@/lib/tenant");
    const db = new FakeFirestore();
    seedBrand(db);
    expect(await noteAdminVisit({ id: "ten_A" }, NOW_MS, db)).toBe(false);
    on();
    expect(await noteAdminVisit({ id: "ten_A" }, NOW_MS, db)).toBe(true);
    expect(db.raw("tenants", "ten_A")).toMatchObject({ lastAdminVisitAt: "2026-11-23T10:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" });
    expect(await noteAdminVisit({ id: "ten_A", lastAdminVisitAt: "2026-11-23T10:00:00.000Z" }, NOW_MS + DAY / 2, db)).toBe(false);
    expect(await noteAdminVisit({ id: "ten_A", lastAdminVisitAt: "2026-11-23T10:00:00.000Z" }, NOW_MS + DAY, db)).toBe(true);
    expect(await noteAdminVisit(null, NOW_MS, db)).toBe(false);
  });

  it("makes a brand active for 14 days", async () => {
    const { isActiveBrand } = await import("@/lib/tenant");
    expect(isActiveBrand({ lastAdminVisitAt: new Date(NOW_MS - 13 * DAY).toISOString() }, NOW_MS)).toBe(true);
    expect(isActiveBrand({ lastAdminVisitAt: new Date(NOW_MS - 15 * DAY).toISOString() }, NOW_MS)).toBe(false);
    expect(isActiveBrand({}, NOW_MS)).toBe(false);
    expect(isActiveBrand({ lastAdminVisitAt: "not a date" }, NOW_MS)).toBe(false);
  });
});
