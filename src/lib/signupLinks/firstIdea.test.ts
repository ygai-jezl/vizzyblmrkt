import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ideas from "@/lib/ideas/service";
import { BLOCK_LIMITS, blockOf, PageDraftSchema } from "@/lib/sites/blocks/schema";
import { makeSitePage } from "@/lib/sites/pages/service";
import { getTenantById } from "@/lib/tenant";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Region, Tenant } from "@/lib/types/tenant";
import { makeFirstIdea, owesFirstIdea } from "./firstIdea";
import { MAKING_MAX } from "./types";

// A founder's sentence becomes their first idea and the line on its page. Made up founders and brands.
const FERN = "ten_fern-lane-suppers";
const SENTENCE = "Home cooked suppers from local cooks, delivered every Friday.";
const NOW = Date.parse("2027-01-04T10:01:00.000Z");
const SWITCHES = ["IDEA_START_ENABLED", "SITES_EDITOR_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"];

/** The registry, and the database of the brand's region. */
let control: FakeFirestore;
let region: FakeFirestore;
const deps = () => ({ db: region, controlDb: control, nowMs: NOW });

function brandWith(over: Record<string, unknown> = {}, id = FERN) {
  seedBrand(control, id, { tenantName: "Fern Lane Suppers", region: "eu", ownerId: "uid_ada", signupLink: { id: "sul_abcdefghijklmnopqrst", making: SENTENCE }, ...over });
}
const brand = async (id = FERN): Promise<Tenant> => (await getTenantById(id, control))!;
const make = async (id = FERN) => makeFirstIdea(await brand(id), deps());
const kept = (id = FERN) => (control.raw("tenants", id)?.signupLink as { making?: string }).making;
const heroOf = (idea: string) => blockOf(PageDraftSchema.parse(region.raw("site_pages", idea)?.draft), "hero");
/** Every collection of a database that holds something. */
const held = (db: FakeFirestore) => [...db.cols].filter(([, rows]) => rows.size).map(([name]) => name).sort();

beforeEach(() => {
  control = new FakeFirestore();
  region = new FakeFirestore();
  for (const name of SWITCHES) vi.stubEnv(name, "true");
  brandWith();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a founder's first idea", () => {
  it("has the brand's name, and a page in draft with their sentence under it", async () => {
    expect(owesFirstIdea(await brand())).toBe(true);
    expect(await make()).toBe(true);
    expect(region.raw("campaigns", "fern-lane-suppers")).toMatchObject({ tenantId: FERN, waitlistName: "Fern Lane Suppers", fromSignup: true, createdAt: "2027-01-04T10:01:00.000Z" });
    expect(heroOf("fern-lane-suppers")).toMatchObject({ heading: "Fern Lane Suppers", lede: SENTENCE, button: "Join the waitlist" });
    const page = region.raw("site_pages", "fern-lane-suppers")!;
    expect(page).toMatchObject({ tenantId: FERN, liveVersion: null, draftChanged: true, createdBy: "uid_ada" });
    // The checks ran, as they do for Make a page.
    expect(page.draftChecks).toEqual(expect.arrayContaining([expect.objectContaining({ code: "privacy" })]));
    expect(owesFirstIdea(await brand())).toBe(false);
  });

  it("puts the sentence on the page's draft and nowhere else, and asks no model", async () => {
    await make();
    // An AI call would have been counted in one of these.
    expect(held(region)).toEqual(["campaigns", "site_pages"]);
    expect(JSON.stringify(region.dump("campaigns"))).not.toContain(SENTENCE);
    expect(JSON.stringify(control.dump("tenants"))).not.toContain(SENTENCE);
    expect(kept()).toBeUndefined();
    // How they came, and what they agreed to, stay.
    expect((await brand()).signupLink).toEqual({ id: "sul_abcdefghijklmnopqrst" });
  });

  describe("as what their idea is (IDEA_OFFER_ENABLED)", () => {
    beforeEach(() => {
      vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
      vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    });
    const line = (id = "fern-lane-suppers") => region.raw("campaigns", id)?.idea as { offer?: Record<string, unknown>; offerAt?: string } | undefined;

    it("is the What it is line word for word, that nobody has checked, still on the page and with no model asked", async () => {
      expect(await make()).toBe(true);
      expect(line()).toEqual({ offer: { what: SENTENCE, unchecked: true }, offerAt: "2027-01-04T10:01:00.000Z" });
      expect(heroOf("fern-lane-suppers")).toMatchObject({ lede: SENTENCE });
      expect(held(region)).toEqual(["campaigns", "site_pages"]);
      expect(kept()).toBeUndefined();
    });

    it("holds the longest sentence they can type", async () => {
      const long = "a".repeat(MAKING_MAX);
      brandWith({ signupLink: { id: "sul_abcdefghijklmnopqrst", making: long } });
      await make();
      expect(line()?.offer?.what).toBe(long);
    });

    it("leaves the line they wrote on its card before a later try", async () => {
// An earlier try left the idea with no page, and the founder has typed on its card since.
      await make();
      region.cols.get("site_pages")!.delete("fern-lane-suppers");
      region.seed("campaigns", "fern-lane-suppers", { ...region.raw("campaigns", "fern-lane-suppers")!, idea: { offer: { what: "Suppers by post" } } });
      brandWith();
      expect(await make()).toBe(true);
      expect(line()?.offer).toEqual({ what: "Suppers by post" });
      expect(heroOf("fern-lane-suppers")).toMatchObject({ lede: "Suppers by post" });
    });

    it("is said by the next try when it couldn't be kept, with the page", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const failed = vi.spyOn(ideas, "setIdea").mockRejectedValueOnce(new Error("down"));
      expect(await make()).toBe(true);
      expect([line(), kept()]).toEqual([undefined, SENTENCE]);
      failed.mockRestore();
      expect(await make()).toBe(true);
      expect([line()?.offer?.what, kept()]).toEqual([SENTENCE, undefined]);
    });
  });

  it.each<[Region, string, boolean]>([
    ["eu", "true", true],
    ["us", "true", false],
    ["eu", "", false],
  ])("starts confirming by email as New idea does: %s, consent words %s", async (at, words, confirms) => {
    for (const name of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("CONSENT_WORDING_ENABLED", words);
    brandWith({ region: at });
    await make();
    expect(region.raw("campaigns", "fern-lane-suppers")?.usesSignupVerification).toBe(confirms);
  });

  it("is one idea and one page however often it is asked for, also twice at once", async () => {
    const before = await brand();
    expect(await Promise.all([makeFirstIdea(before, deps()), makeFirstIdea(before, deps())])).toEqual([true, true]);
    expect(await makeFirstIdea(before, deps())).toBe(true);
    expect(region.dump("campaigns")).toHaveLength(1);
    expect(region.dump("site_pages")).toHaveLength(1);
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
  });

  it("gets a number where another brand has the name, and is found again under it", async () => {
    region.seed("campaigns", "fern-lane-suppers", { tenantId: "ten_other", waitlistName: "Theirs", fromSignup: true, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
    const before = await brand();
    await makeFirstIdea(before, deps());
    await makeFirstIdea(before, deps());
    expect(region.dump("campaigns").map((c) => c.tenantId).sort()).toEqual([FERN, "ten_other"]);
    expect(heroOf("fern-lane-suppers-2").lede).toBe(SENTENCE);
    expect(region.raw("site_pages", "fern-lane-suppers")).toBeUndefined();
  });

  it("has an address of its own for a name with no letter or number an address can hold", async () => {
    brandWith({ tenantName: "夕食会" }, "ten_brand");
    brandWith({ tenantName: "夕食会" }, "ten_brand-2");
    await make("ten_brand");
    await make("ten_brand-2");
    const ids = [...region.cols.get("campaigns")!.keys()];
    expect(ids).toEqual([expect.stringMatching(/^idea-[0-9a-f]{8}$/), expect.stringMatching(/^idea-[0-9a-f]{8}$/)]);
    expect(new Set(ids).size).toBe(2);
    expect(heroOf(ids[0]!).heading).toBe("夕食会");
  });

  it("is finished by the next try under the name it has, when the brand was renamed meanwhile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    region.createFails = (c) => c === "site_pages";
    await make();
    region.createFails = undefined;
    brandWith({ tenantName: "Fern Lane Kitchen" });
    expect(await make()).toBe(true);
    expect(region.dump("campaigns")).toMatchObject([{ waitlistName: "Fern Lane Suppers", fromSignup: true }]);
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
    expect(kept()).toBeUndefined();
  });

  it("is never made beside an idea they made themselves before it could be, and the sentence is let go", async () => {
    const own = { tenantId: FERN, waitlistName: "Fern Lane Suppers", configurationStyleJson: {}, createdAt: "2027-01-04T10:00:00Z" };
    region.seed("campaigns", "fern-lane-suppers", own);
    expect(await make()).toBe(true);
    expect(region.dump("campaigns")).toHaveLength(1);
    expect(region.raw("campaigns", "fern-lane-suppers")).toEqual(own);
    expect(region.dump("site_pages")).toEqual([]);
    expect(owesFirstIdea(await brand())).toBe(false);
  });

  it("is made for a brand that only has the list for its investor updates", async () => {
    region.seed("campaigns", "ul-abcdefghij0123456789", { tenantId: FERN, waitlistName: "Updates from Fern Lane Suppers", linkOnly: true, raiseUpdates: true, configurationStyleJson: {}, createdAt: "2027-01-04T10:00:00Z" });
    await make();
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
  });

  it("starts on the newer email engine with its welcome journey, for a brand on the pilot, and says nothing when asked again", async () => {
    for (const name of ["WAITLIST_ENGINE_ENABLED", "NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "*");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const before = await brand();
    await makeFirstIdea(before, deps());
    await makeFirstIdea(before, deps());
    expect(region.dump("lifecycle_journeys")).toMatchObject([{ status: "draft", audience: { kind: "waitlist", campaignId: "fern-lane-suppers" } }]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("stays on the engine it was made on, when the brand joins the pilot before the next try", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    region.createFails = (c) => c === "site_pages";
    await make();
    region.createFails = undefined;
    for (const name of ["WAITLIST_ENGINE_ENABLED", "NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED"]) vi.stubEnv(name, "true");
    vi.stubEnv("WAITLIST_ENGINE_PILOT_TENANTS", "*");
    expect(await make()).toBe(true);
    expect(region.dump("lifecycle_journeys")).toEqual([]);
    expect(region.dump("site_pages")).toHaveLength(1);
  });
});

describe("when it can't be made", () => {
  it.each<[string, () => void, () => void, boolean]>([
    ["the idea", () => (region.createFails = (c) => c === "campaigns"), () => (region.createFails = undefined), false],
    ["its page", () => (region.createFails = (c) => c === "site_pages"), () => (region.createFails = undefined), true],
    ["the brand's record", () => (control.writeFails = () => true), () => (control.writeFails = undefined), true],
  ])("keeps the sentence while %s can't be written, and the next try finishes it", async (_, breaks, mends, there) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    breaks();
    expect(await make()).toBe(there);
    expect(kept()).toBe(SENTENCE);
    expect(owesFirstIdea(await brand())).toBe(true);
    // Which brand and what kind of failure, never what they typed.
    expect(error.mock.calls).toEqual([[expect.stringMatching(/^\[start\]/), { tenantId: FERN, code: expect.any(String) }]]);
    mends();
    expect(await make()).toBe(true);
    expect(kept()).toBeUndefined();
    expect(region.dump("campaigns")).toHaveLength(1);
    expect(region.dump("site_pages")).toHaveLength(1);
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
  });

  it("isn't waited for when the region doesn't answer, and what lands late is the same idea", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let answer = () => {};
    region.createWaits = (c) => (c === "campaigns" ? new Promise((done) => (answer = done)) : undefined);
    expect(await makeFirstIdea(await brand(), { ...deps(), waitMs: 20 })).toBe(false);
    expect(error.mock.calls).toEqual([[expect.stringMatching(/^\[start\].*too long$/), { tenantId: FERN }]]);
    expect(kept()).toBe(SENTENCE);
    region.createWaits = undefined;
    answer();
    expect(await make()).toBe(true);
    expect(region.dump("campaigns")).toHaveLength(1);
    expect(region.dump("site_pages")).toHaveLength(1);
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
  });

  it("is the same page when they press Make a page before the next try", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    region.createFails = (c) => c === "site_pages";
    await make();
    region.createFails = undefined;
    const ctx = { tenantId: FERN, region: "eu" as const, source: "idtoken" as const, userId: "uid_ada", role: "admin" as const };
    await makeSitePage(ctx, "fern-lane-suppers", { db: region, controlDb: control, tenant: await brand() });
    expect(heroOf("fern-lane-suppers").lede).toBe(SENTENCE);
    expect(await make()).toBe(true);
    expect(kept()).toBeUndefined();
    expect(region.dump("site_pages")).toHaveLength(1);
  });
});

describe("owesFirstIdea", () => {
  it("is for a brand whose founder typed a sentence, while the switch and the page editor are on", async () => {
    expect(owesFirstIdea(null)).toBe(false);
    expect(owesFirstIdea({})).toBe(false);
    expect(owesFirstIdea({ signupLink: { id: "sul_abcdefghijklmnopqrst" } })).toBe(false);
    const typed = await brand();
    expect(owesFirstIdea(typed)).toBe(true);
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect(owesFirstIdea(typed)).toBe(false);
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    vi.stubEnv("IDEA_START_ENABLED", "");
    expect(owesFirstIdea(typed)).toBe(false);
  });
});

it("takes as much as the line under a page's name holds", () => {
  expect(MAKING_MAX).toBe(BLOCK_LIMITS.lede);
});
