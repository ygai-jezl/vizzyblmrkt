import { afterEach, describe, expect, it, vi } from "vitest";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { blockPageCss, PAGE_WEIGHT_BUDGET } from "../blocks/layouts";
import { BLOCK_KINDS, PageDraftSchema, type PageDraft } from "../blocks/schema";
import { FULL_PAGE_PICTURE_IDS, fullPage } from "../blocks/testing/fullPage";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";
import { CHECK_WORDS } from "../words";
import { pageChecks, stopsPublish, type CheckInput } from "./checks";
import { estimateWeight, runPageChecks } from "./checkRunner";
import { blockToFix } from "@/components/sites/editor/askFlow";
import { PICTURE_TARGET_BYTES } from "@/components/sites/editor/pictureShrink";
import { PAGE_PICTURES_BUDGET } from "../blocks/pictures";

// What stops Publish and what is advice: the same floor for every brand.

const draft = (heroPatch: Record<string, unknown> = {}, footerPatch: Record<string, unknown> = {}): PageDraft =>
  PageDraftSchema.parse({
    look: "clean",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants that tell you when they're thirsty", lede: "", button: "Join", ...heroPatch },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "" },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: "Fernhill Plants", contact: "", ...footerPatch },
    ],
  });

const tokens = pageTokens(KITS[0]![1], "clean")!;
const input = (over: Partial<CheckInput> = {}): CheckInput => ({
  draft: draft(),
  tokens,
  privacy: { own: true, fallback: true },
  consent: { copyShows: true, formHas: true },
  weightBytes: 20_000,
  privacyPlace: "Settings › Sending",
  leaderboard: true,
  ...over,
});
const codes = (checks: ReturnType<typeof pageChecks>) => checks.map((c) => `${c.code}:${c.stops ? "stops" : "advice"}`);

describe("pageChecks", () => {
  it("finds nothing on a page with the brand's own privacy link and consent words", () => {
    expect(pageChecks(input())).toEqual([]);
  });

  it("stops Publish with no privacy link at all, and says where to add one", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: false } }));
    expect(codes(checks)).toEqual(["privacy:stops"]);
    expect(checks[0]!.message).toBe("Add your privacy policy link in Settings › Sending first: every page we host links to it.");
    expect(stopsPublish(checks)).toBe(true);
  });

  it("advises adding your own when only the copy's default link is there", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: true } }));
    expect(codes(checks)).toEqual(["privacy:advice"]);
    expect(stopsPublish(checks)).toBe(false);
  });

  it("stops Publish when the copy shows consent words and the form has none, and advises when the copy has them off", () => {
    expect(codes(pageChecks(input({ consent: { copyShows: true, formHas: false } })))).toEqual(["consent:stops"]);
    expect(codes(pageChecks(input({ consent: { copyShows: false, formHas: false } })))).toEqual(["consent:advice"]);
  });

  it("stops Publish on text that doesn't read, or a look this build doesn't know", () => {
    const grey: PageTokens = { ...tokens, muted: "#CCCCCC", ground: "#FFFFFF" };
    expect(codes(pageChecks(input({ tokens: grey })))).toEqual(["contrast:stops"]);
    expect(codes(pageChecks(input({ tokens: null })))).toEqual(["contrast:stops"]);
  });

  it("stops Publish without a heading", () => {
    expect(codes(pageChecks(input({ draft: draft({ heading: "" }) })))).toEqual(["heading:stops"]);
  });

  it("stops Publish on a contact that isn't a safe link", () => {
    const d = draft();
    const bad = { ...d, blocks: d.blocks.map((b) => (b.kind === "footer" ? { ...b, contact: "javascript:alert(1)" } : b)) } as PageDraft;
    expect(codes(pageChecks(input({ draft: bad })))).toEqual(["link:stops"]);
  });

  it("advises on house words, naming the field and block", () => {
    const checks = pageChecks(input({ draft: draft({ lede: "Grow more — water less" }) }));
    expect(codes(checks)).toEqual(["house_words:advice"]);
    expect(checks[0]).toMatchObject({ blockId: "hero", message: "The Hero's line in Hero has a dash as punctuation or a phrase that reads as written by AI. Reword it." });
  });

  it("on a quote, says to edit or remove it yourself, since quotes stay word for word", () => {
    const d = draft();
    const quoted = { ...d, blocks: d.blocks.map((b) => (b.kind === "proof" ? { ...b, quotes: [{ quote: "Grew back — every time", name: "Sam", from: "Bristol" }] } : b)) } as PageDraft;
    const checks = pageChecks(input({ draft: quoted }));
    expect(codes(checks)).toEqual(["house_words:advice"]);
    expect(checks[0]!.message).toBe("A quote in Proof has a dash as punctuation or a phrase that reads as written by AI. Quotes stay word for word, so edit or remove it yourself.");
  });

  it("advises on weight past the budget", () => {
    expect(codes(pageChecks(input({ weightBytes: PAGE_WEIGHT_BUDGET + 1 })))).toEqual(["weight:advice"]);
  });

  it("advises on a Leaderboard the idea can't show, and not on a hidden one", () => {
    const board = { id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "" };
    const d = draft();
    const withBoard = (hidden: boolean) => PageDraftSchema.parse({ ...d, blocks: [...d.blocks.slice(0, -1), { ...board, hidden }, d.blocks[d.blocks.length - 1]] });
    const off = pageChecks(input({ draft: withBoard(false), leaderboard: false }));
    expect(codes(off)).toEqual(["leaderboard:advice"]);
    expect(off[0]).toMatchObject({ blockId: "leaderboard", message: CHECK_WORDS.leaderboardOff });
    expect(pageChecks(input({ draft: withBoard(false), leaderboard: true }))).toEqual([]);
    expect(pageChecks(input({ draft: withBoard(true), leaderboard: false }))).toEqual([]);
    expect(pageChecks(input({ leaderboard: false }))).toEqual([]);
  });

  it("runs house words over every new block's fields, naming the field and block", () => {
    const tell = "a dash - here";
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["problem", { body: tell }, "The paragraph in Problem"],
      ["how_it_works", { steps: [{ title: tell, line: "" }, { title: "Two", line: "" }] }, "A title in How it works"],
      ["benefits", { items: [{ title: "One", line: tell }, { title: "Two", line: "" }] }, "The line in Benefits"],
      ["leaderboard", { heading: tell }, "The heading in Leaderboard"],
      ["status_check", { line: tell }, "The line in Status check"],
    ];
    for (const [kind, patch, field] of cases) {
      const page = fullPage("clean");
      const changed = PageDraftSchema.parse({ ...page, blocks: page.blocks.map((b) => (b.kind === kind ? { ...b, ...patch } : b)) });
      const found = pageChecks(input({ draft: changed })).filter((c) => c.code === "house_words");
      expect(found, kind).toHaveLength(1);
      expect(found[0]!.blockId, kind).toBe(kind);
      expect(found[0]!.message, kind).toContain(field);
    }
  });

  it("weighs a page with every block at its limits under the budget, in every look and kit", () => {
    for (const key of PAGE_LOOK_KEYS) {
      const page = fullPage(key);
      expect(new Set(page.blocks.map((b) => b.kind))).toEqual(new Set(BLOCK_KINDS));
      for (const [name, kit] of KITS) {
        const weight = estimateWeight(page, blockPageCss(pageTokens(kit, key)!, page.blocks.map((b) => b.kind)));
        expect(weight, `${key} for ${name}`).toBeLessThan(PAGE_WEIGHT_BUDGET);
      }
    }
  });

  it("lists what stops first", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: true }, draft: draft({ heading: "" }) }));
    expect(codes(checks)).toEqual(["heading:stops", "privacy:advice"]);
  });
});

describe("the checks' words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [k, v] of Object.entries(CHECK_WORDS)) {
      expect(dashesIn(v), k).toEqual([]);
      expect(aiTellsIn(v), k).toEqual([]);
    }
  });
});

describe("runPageChecks", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ctx = { tenantId: "ten_fern", region: "us" as const, source: "system" as const };
  const campaign = { id: "sensor", waitlistName: "Sensor" } as Campaign;

  it("reads the brand's own privacy link and the copy's default", async () => {
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
    const none = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill" } as Tenant);
    expect(codes(none)).toContain("privacy:stops");
    const own = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant);
    expect(codes(own).filter((c) => c.startsWith("privacy"))).toEqual([]);
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "https://yougrow.example/privacy");
    expect(codes(await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill" } as Tenant))).toContain("privacy:advice");
  });

  it("advises on a Leaderboard when the idea has none", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "");
    const brand = { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant;
    const page = fullPage("clean");
    const leaderboard = (on: boolean) => ({ ...campaign, usesLeaderboard: on, leaderboardLength: on ? 5 : 0 }) as Campaign;
    // The page holds pictures: they're read from this database, never the app's.
    const db = new FakeFirestore() as unknown as FirestoreLike;
    expect(codes(await runPageChecks(ctx, page, leaderboard(false), brand, { db }))).toContain("leaderboard:advice");
    expect(codes(await runPageChecks(ctx, page, leaderboard(true), brand, { db }))).not.toContain("leaderboard:advice");
  });

  it("reads the brand's own page pictures the draft holds, and advises on one with no description", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "");
    const brand = { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant;
    const fake = new FakeFirestore();
    const row = (tenantId: string) => ({ tenantId, category: "page", filename: "fern.jpg", mimeType: "image/jpeg", title: "Fern", byteSize: 240_000, width: 1600, height: 900, createdAt: "2026-12-10T00:00:00.000Z" });
    fake.seed("brand_assets", FULL_PAGE_PICTURE_IDS.hero, row("ten_fern"));
    // Another brand's picture under the band's id is never read.
    fake.seed("brand_assets", FULL_PAGE_PICTURE_IDS.band, row("ten_other"));
    const page = fullPage("clean");
    const blank = PageDraftSchema.parse({ ...page, blocks: page.blocks.map((b) => (b.kind === "hero" || b.kind === "image_band") && b.picture ? { ...b, picture: { ...b.picture, description: "" } } : b) });
    const checks = await runPageChecks(ctx, blank, { ...campaign, usesLeaderboard: true, leaderboardLength: 5 } as Campaign, brand, { db: fake as unknown as FirestoreLike });
    expect(checks.filter((c) => c.code === "picture_description").map((c) => c.message)).toEqual(["The Hero's picture has no description. Say what it shows, for people who can't see it."]);
    // Another brand's picture is gone as far as this brand's page is concerned.
    expect(checks.filter((c) => c.code === "picture_gone").map((c) => c.message)).toEqual(["The Image band's picture was deleted, so visitors see none. Choose another picture, or take it off."]);
  });

  it("advises when this copy shows no consent words", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "");
    const checks = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant);
    expect(codes(checks)).toEqual(["consent:advice"]);
  });
});

describe("pictures", () => {
  const A = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
  const B = "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a";
  const pic = (byteSize: number) => ({ src: "/api/brand-asset/page/ten_A/x.jpg", width: 1600, height: 900, byteSize });
  const withPictures = (hero: string | null, band: { id: string; description: string; hidden?: boolean } | null, heroDescription = "A fern") => {
    const d = draft(hero ? { picture: { id: hero, description: heroDescription } } : {});
    const blocks: unknown[] = [...d.blocks];
    if (band) blocks.splice(blocks.length - 1, 0, { id: "image_band", kind: "image_band", hidden: band.hidden ?? false, picture: { id: band.id, description: band.description }, caption: "" });
    return PageDraftSchema.parse({ ...d, blocks });
  };

  it("advises on each picture shown without a description, naming it", () => {
    const checks = pageChecks(input({ draft: withPictures(A, { id: B, description: "" }, ""), pictures: { [A]: pic(1000), [B]: pic(1000) } }));
    expect(checks.map((c) => [c.code, c.blockId, c.stops, c.message])).toEqual([
      ["picture_description", "hero", false, "The Hero's picture has no description. Say what it shows, for people who can't see it."],
      ["picture_description", "image_band", false, "The Image band's picture has no description. Say what it shows, for people who can't see it."],
    ]);
  });

  it("says nothing of a picture visitors don't see: a hidden band, or one the brand deleted since", () => {
    expect(pageChecks(input({ draft: withPictures(null, { id: B, description: "", hidden: true }), pictures: { [B]: pic(2_000_000) } }))).toEqual([]);
    expect(pageChecks(input({ draft: withPictures(A, { id: B, description: "" }, ""), pictures: {} }))).toEqual([]);
  });

  it("advises past 1,000 KB of pictures, counting a picture shown twice once, with the page's and the pictures' weight", () => {
    const heavy = pageChecks(input({ draft: withPictures(A, { id: B, description: "A shelf" }), weightBytes: 96_000, pictures: { [A]: pic(700_000), [B]: pic(680_000) } }));
    expect(heavy.map((c) => c.code)).toEqual(["weight", "picture_weight"]);
    expect(heavy[0]!.message).toBe("This page is about 96 KB, plus 1,380 KB of pictures, heavier than we'd like. Shorten the longest answers or quotes.");
    expect(heavy[1]!.message).toBe("This page is about 96 KB, plus 1,380 KB of pictures. Use fewer pictures, or smaller ones.");
    expect(pageChecks(input({ draft: withPictures(A, { id: A, description: "A fern" }), pictures: { [A]: pic(600_000) } }))).toEqual([]);
    expect(pageChecks(input({ draft: withPictures(A, null), pictures: { [A]: pic(1_000_000) } }))).toEqual([]);
    expect(codes(pageChecks(input({ draft: withPictures(A, null), pictures: { [A]: pic(1_000_001) } })))).toEqual(["picture_weight:advice"]);
  });

  it("advises on a dash in a picture's description as picture advice, never offered to Fix with Vizzy", () => {
    const d = withPictures(A, { id: B, description: "A shelf - with ferns" }, "A fern - on a sill");
    const checks = pageChecks(input({ draft: d, pictures: { [A]: pic(1000), [B]: pic(1000) } }));
    expect(checks.map((c) => [c.code, c.blockId, c.message])).toEqual([
      ["picture_description", "hero", "A picture's description in Hero has a dash as punctuation or a phrase that reads as written by AI. Reword it."],
      ["picture_description", "image_band", "A picture's description in Image band has a dash as punctuation or a phrase that reads as written by AI. Reword it."],
    ]);
    for (const c of checks) expect(blockToFix(c, d)).toBeNull();
    // Nothing on a description nobody sees: a hidden band's, or a deleted picture's.
    expect(pageChecks(input({ draft: withPictures(null, { id: B, description: "A shelf - with ferns", hidden: true }), pictures: { [B]: pic(1000) } }))).toEqual([]);
    expect(pageChecks(input({ draft: d, pictures: {} }))).toEqual([]);
    // The Hero's own words still go to Fix with Vizzy.
    const heading = pageChecks(input({ draft: draft({ heading: "Plants - that talk", picture: { id: A, description: "A fern" } }), pictures: { [A]: pic(1000) } }));
    expect(heading.map((c) => c.code)).toEqual(["house_words"]);
    expect(blockToFix(heading[0]!, draft({ heading: "Plants - that talk" }))?.kind).toBe("hero");
  });

  it("advises on a picture deleted since it was put on a shown block, and nothing on a hidden band's", () => {
    const checks = pageChecks(input({ draft: withPictures(A, { id: B, description: "A shelf" }), pictures: {}, gonePictures: [A, B] }));
    expect(checks.map((c) => [c.code, c.blockId, c.stops, c.message])).toEqual([
      ["picture_gone", "hero", false, "The Hero's picture was deleted, so visitors see none. Choose another picture, or take it off."],
      ["picture_gone", "image_band", false, "The Image band's picture was deleted, so visitors see none. Choose another picture, or take it off."],
    ]);
    expect(pageChecks(input({ draft: withPictures(null, { id: B, description: "A shelf", hidden: true }), pictures: {}, gonePictures: [B] }))).toEqual([]);
    // Only pictures the lookup names as gone are called deleted (pictures.test.ts covers a failed read).
    expect(pageChecks(input({ draft: withPictures(A, null), pictures: {}, gonePictures: [] }))).toEqual([]);
  });

  it("aims the browser's shrinking under the weight advice", () => {
    expect(PICTURE_TARGET_BYTES).toBeLessThan(PAGE_PICTURES_BUDGET);
  });

  it("keeps the weight advice's words for a page without pictures", () => {
    expect(pageChecks(input({ weightBytes: PAGE_WEIGHT_BUDGET + 1 }))[0]!.message).toBe(CHECK_WORDS.weight);
    for (const key of ["weightWithPictures", "pictureWeight", "pictureDescription"] as const) expect([...dashesIn(CHECK_WORDS[key]), ...aiTellsIn(CHECK_WORDS[key])], key).toEqual([]);
  });
});
