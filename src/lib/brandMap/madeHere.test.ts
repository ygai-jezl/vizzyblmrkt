import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogLocales } from "@/lib/i18n/messages";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { startingBlock } from "@/lib/sites/blocks/starting";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import { getMessage } from "@/lib/i18n/messages";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { MADE_HERE, ownWords, pagesMadeHere, passagesMadeHere, textMadeHere } from "./madeHere";

/**
 * What a brand with no website says about itself on the pages it made here (Work task 81,
 * IDEA_START_ENABLED), as research reads it.
 */

const ctx: TenantContext = { tenantId: "ten_fern_lane", region: "eu", source: "idtoken", userId: "u_ada", role: "admin" };
const SUPPERS = "Friday suppers for twelve at one long table in York, cooked from what the market has that day.";

const draftOf = (name: string, lede = "", locale = "en"): PageDraft => {
  const draft = firstDraft({ waitlistName: name, hideCounts: false, configurationStyleJson: {} }, { tenantName: "Fern Lane Suppers" }, locale);
  return { ...draft, blocks: draft.blocks.map((b) => (b.kind === "hero" ? { ...b, lede } : b)) };
};

let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

let made = 0;
/** A page made here: its draft, and the version visitors read when it is live. */
function page(id: string, over: { draft?: PageDraft; live?: PageDraft; draftBy?: "vizzy"; idea?: Record<string, unknown>; at?: string; tenantId?: string }) {
  const tenantId = over.tenantId ?? ctx.tenantId;
  made += 1;
  db.seed("campaigns", id, { tenantId, waitlistName: id, archivedAt: null, ...over.idea });
  db.seed("site_pages", id, {
    tenantId,
    campaignId: id,
    draft: over.draft ?? over.live,
    draftBy: over.draftBy ?? null,
    liveVersion: over.live ? 2 : null,
    updatedAt: over.at ?? new Date(Date.UTC(2026, 11, 1, 9, made)).toISOString(),
  });
  if (over.live) db.seed("site_page_versions", `${id}_v2`, { tenantId, campaignId: id, number: 2, draft: over.live });
}

describe("the pages a brand made here, for research", () => {
  it("reads a page's own words, before it is live too", async () => {
    page("suppers", { draft: draftOf("Fern Lane Suppers", SUPPERS) });
    expect(await pagesMadeHere(ctx, "Fern Lane Suppers", db)).toEqual([{ title: "Fern Lane Suppers", text: SUPPERS }]);
  });

  it("reads what visitors read once it is live, not what is being changed", async () => {
    page("suppers", { draft: draftOf("Fern Lane Suppers", "Something half written"), live: draftOf("Fern Lane Suppers", SUPPERS) });
    expect((await pagesMadeHere(ctx, "Fern Lane Suppers", db))[0]!.text).toBe(SUPPERS);
  });

  it("reads the draft of a live page that says nothing of its own yet", async () => {
    page("suppers", { draft: draftOf("Fern Lane Suppers", SUPPERS), live: draftOf("Fern Lane Suppers") });
    expect((await pagesMadeHere(ctx, "Fern Lane Suppers", db))[0]!.text).toBe(SUPPERS);
  });

  it("never reads a draft Vizzy wrote, until a person publishes it", async () => {
    page("suppers", { draft: draftOf("Fern Lane Suppers", "Vizzy's guess"), draftBy: "vizzy" });
    expect(await pagesMadeHere(ctx, "Fern Lane Suppers", db)).toEqual([]);
    page("suppers", { draft: draftOf("Fern Lane Suppers", "Vizzy's next guess"), live: draftOf("Fern Lane Suppers", SUPPERS), draftBy: "vizzy" });
    expect((await pagesMadeHere(ctx, "Fern Lane Suppers", db)).map((p) => p.text)).toEqual([SUPPERS]);
  });

  it("finds nothing on a page that only has a name, in any language a page can be in", async () => {
    for (const locale of catalogLocales()) {
      const bare = draftOf("Fern Lane Suppers", "", locale);
      // Blocks somebody added and hasn't filled in say nothing either.
      const added = (["proof", "how_it_works", "benefits", "leaderboard", "status_check"] as const).map((kind, i) => startingBlock(kind, (key) => getMessage(locale, key), `new_${i}`));
      expect(ownWords({ ...bare, blocks: [...bare.blocks.slice(0, 2), ...added, ...bare.blocks.slice(2)] }, "Fern Lane Suppers"), locale).toBe("");
    }
    page("suppers", { draft: draftOf("Fern Lane Suppers") });
    expect(await pagesMadeHere(ctx, "Fern Lane Suppers", db)).toEqual([]);
  });

  it("reads words somebody changed in any part of the page", () => {
    const draft = draftOf("Fern Lane Suppers");
    const changed: PageDraft = {
      ...draft,
      blocks: draft.blocks.map((b) => {
        if (b.kind === "waitlist") return { ...b, line: "We text you Friday's menu on Wednesday." };
        if (b.kind === "faq") return { ...b, items: [{ question: "Where is it?", answer: "Our kitchen in York." }] };
        return b;
      }),
    };
    expect(ownWords(changed, "Fern Lane Suppers")).toBe("We text you Friday's menu on Wednesday.\nWhere is it?\nOur kitchen in York.");
  });

  it("leaves out an idea that was archived, parked or killed, and one whose record is gone", async () => {
    page("shut", { draft: draftOf("Shut", "A thing we stopped."), idea: { archivedAt: "2026-12-02T09:00:00.000Z" } });
    page("parked", { draft: draftOf("Parked", "A thing for later."), idea: { idea: { status: "parked" } } });
    page("killed", { draft: draftOf("Killed", "A thing nobody wanted."), idea: { idea: { status: "killed" } } });
    page("testing", { draft: draftOf("Pickles", "Pickles by post."), idea: { idea: { status: "testing" } } });
    page("gone", { draft: draftOf("Gone", "Its idea was deleted.") });
    db.cols.get("campaigns")!.delete("gone");
    expect((await pagesMadeHere(ctx, "Fern Lane Suppers", db)).map((p) => p.title)).toEqual(["Pickles"]);
  });

  it("reads five at most, the ones changed last first, and never another brand's", async () => {
    for (let i = 1; i <= 7; i += 1) page(`idea_${i}`, { draft: draftOf(`Idea ${i}`, `What idea ${i} is.`), at: `2026-12-0${i}T09:00:00.000Z` });
    page("theirs", { tenantId: "ten_other", draft: draftOf("Theirs", "Not ours to read."), at: "2026-12-20T09:00:00.000Z" });
    expect((await pagesMadeHere(ctx, "Fern Lane Suppers", db)).map((p) => p.title)).toEqual(["Idea 7", "Idea 6", "Idea 5", "Idea 4", "Idea 3"]);
  });
});

describe("a page's words in a prompt", () => {
  const long = (name: string, lines: number) => ({ title: name, text: Array.from({ length: lines }, (_, i) => `${name} line ${i} ${"x".repeat(80)}`).join("\n") });

  it("gives every page the same room, under its heading", () => {
    const text = textMadeHere([long("Suppers", 100), { title: "Pickles", text: "Pickles by post." }], 1_000);
    expect(text.length).toBeLessThanOrEqual(1_000);
    expect(text).toContain("Suppers\nSuppers line 0");
    expect(text).toContain("Pickles\nPickles by post.");
    expect(textMadeHere([], 1_000)).toBe("");
  });

  it("cuts a long page between lines, with the top of every page before the rest of any", () => {
    const passages = passagesMadeHere([long("Suppers", 12), { title: "Pickles", text: "Pickles by post." }], 600);
    expect(passages.map((p) => p.title)).toEqual(["Suppers", "Pickles", "Suppers"]);
    expect(passages.every((p) => p.content.length <= 600 && p.source === MADE_HERE && p.sourceUri === "")).toBe(true);
    expect(passages.filter((p) => p.title === "Suppers").flatMap((p) => p.content.split("\n"))).toHaveLength(12);
    expect(passagesMadeHere([], 600)).toEqual([]);
  });
});
