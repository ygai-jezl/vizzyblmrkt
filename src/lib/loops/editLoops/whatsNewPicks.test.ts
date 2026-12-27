import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  brandMap: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: { rev: 2, identity: { name: "Acme", category: "clinic scheduling", avoid: [] }, names: [{ name: "Acme Studio", aliases: [] }], subjects: [] },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: reads.brandMap }));

import { renderPrompt } from "@/lib/agents/prompts/registry";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { WhatsNewDraft, WhatsNewDraftPull } from "@/lib/types/whatsNew";
import { whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";
import { LOOP_RULES } from "../registry";
import { articleNames } from "./articleText";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import { shownPicks, WHATS_NEW_PICKS_LOOP } from "./whatsNewPicks";

/**
 * What's new ticks as a loop that reads choices (Work task 54): the approved drafts whose pull
 * requests Acme's team ticked in or out against YouGrow's default, newest approval first, cleaned
 * before any model sees them. The product, its customer and the pull requests are made up.
 */

const TENANT = "ten_A";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "uid_9" };
const T = "2027-01-10T10:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();
const SCOPE = "whats_new.pulls";

const pull = (n: number, title: string, over: Partial<WhatsNewDraftPull> = {}): WhatsNewDraftPull => ({
  key: `acme-example/app#${n}`,
  repo: "acme-example/app",
  number: n,
  title,
  url: `https://example.test/${n}`,
  labels: [],
  kind: "feature",
  off: false,
  sortedBy: "ai",
  reason: null,
  why: "",
  evidence: "",
  written: true,
  ticked: null,
  byDefault: true,
  ...over,
});
const KEPT_IN = pull(1, "Fill cancelled visits with Smart Slots", { why: "It can fill a free slot with the next patient" });
const TICKED_OUT = pull(2, "Okafor Dental: a new admin table", { labels: ["admin"], why: "Every booking shows in 1 table that staff can sort", written: false, ticked: "out" });
const TICKED_IN = pull(3, "Dates in the wrong time zone", { kind: "fix", why: "The bookings page now shows the right dates", byDefault: false, ticked: "in" });
const LEFT_OUT = pull(4, "Move the queue to a new worker", { kind: "internal", written: false, byDefault: false });
const PULLS = [KEPT_IN, TICKED_OUT, TICKED_IN, LEFT_OUT];
const AS_OFFERED = [KEPT_IN, LEFT_OUT];
/** The same choices on other pull requests, as the next period's are. */
const later = (pulls: readonly WhatsNewDraftPull[], by = 100): WhatsNewDraftPull[] => pulls.map((p) => ({ ...p, number: p.number + by, key: `acme-example/app#${p.number + by}` }));

let db: FakeFirestore;
let n = 0;

function seedDraft(over: Partial<WhatsNewDraft> = {}): string {
  const id = over.id ?? `wnd_${++n}`;
  db.seed("whats_new_drafts", id, { ...whatsNewDraftRow({ tenantId: TENANT, connectionId: "pcn_1", status: "approved", pulls: PULLS, lines: [], approvedAt: at(1), approvedBy: "uid_1" }), ...over, id });
  return id;
}

beforeEach(() => {
  db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", {
    id: "pcn_1",
    tenantId: TENANT,
    kind: "custom",
    status: "active",
    name: "Acme Bookings",
    catalog: { onboardingSteps: [], glossary: [{ term: "Smart Slots", definition: "Fills cancelled visits." }] },
  });
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  vi.stubEnv("PICKS_KEPT_ENABLED", "true");
  vi.stubEnv("WHATS_NEW_PICKS_LEARNING_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  reads.brandMap.mockClear();
});

describe("the What's new ticks loop", () => {
  it("is found by its scope and its kind, and reads choices", () => {
    expect(editLoopOfScope(SCOPE)).toBe(WHATS_NEW_PICKS_LOOP);
    expect(editLoopOfKind("whats_new_pulls")).toBe(WHATS_NEW_PICKS_LOOP);
    expect(WHATS_NEW_PICKS_LOOP.scopes).toEqual([SCOPE]);
    expect(WHATS_NEW_PICKS_LOOP.choice).toBeDefined();
  });

  it("is on only with What's new, the loops, the picks kept and its own switch all on", () => {
    expect(editLoopsOn()).toContain(WHATS_NEW_PICKS_LOOP);
    for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "1");
      expect(WHATS_NEW_PICKS_LOOP.isOn(), sw).toBe(false);
      expect(editLoopsOn(), sw).not.toContain(WHATS_NEW_PICKS_LOOP);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads only this brand's approved drafts whose ticks a person changed, newest approval first", async () => {
    const older = seedDraft({ approvedAt: at(1) });
    const newer = seedDraft({ approvedAt: at(3), pulls: later(PULLS) });
    seedDraft({ status: "draft", approvedAt: null });
    seedDraft({ status: "declined", approvedAt: null });
    // Taken as offered: it says so and teaches nothing.
    seedDraft({ pulls: AS_OFFERED });
    // Before defaults were kept beside ticks.
    seedDraft({ pulls: PULLS.map(({ byDefault: _, ...p }) => p) });
    seedDraft({ tenantId: "ten_B" });
    const got = await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db);
    expect(got.map((p) => p.id)).toEqual([newer, older]);
    expect(got[0]).toMatchObject({ connectionId: "pcn_1", at: at(3), changed: 2 });
    // One tick is a whole choice.
    expect(WHATS_NEW_PICKS_LOOP.changedEnough({ ...got[0]!, changed: 1 })).toBe(true);
    expect(await WHATS_NEW_PICKS_LOOP.readPairs(ctx, "whats_new.line", db)).toEqual([]);
  });

  it("reads each of a product's pull requests once, from the newest approved draft that holds it", async () => {
    // Two drafts of one period, both approved: the ticks they share are one choice.
    const [mine] = later([TICKED_OUT], 200);
    const older = seedDraft({ approvedAt: at(1), pulls: [...PULLS, mine!] });
    const newer = seedDraft({ approvedAt: at(3) });
    const got = await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db);
    expect(got.map((p) => [p.id, p.changed, p.rows.map((r) => r.pull.number)])).toEqual([[newer, 2, [1, 2, 3, 4]], [older, 1, [202]]]);
    // One the newer draft holds is its to say, though it says nothing of a choice there.
    db.seed("whats_new_drafts", newer, { ...db.raw("whats_new_drafts", newer), pulls: PULLS.map(({ byDefault: _, ...p }) => p) });
    expect((await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db)).map((p) => [p.id, p.rows.length])).toEqual([[older, 1]]);
    // Another product that shares the repo has choices of its own.
    const theirs = seedDraft({ connectionId: "pcn_2", approvedAt: at(2) });
    expect((await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db)).map((p) => [p.id, p.changed])).toEqual([[theirs, 2], [older, 1]]);
  });

  it("shows the learner the same pull requests on both sides, with the customer and figures out and the product's names in", async () => {
    seedDraft();
    const prepared = await WHATS_NEW_PICKS_LOOP.prepare(ctx, await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown).toEqual([
      {
        draft: [
          "Write about:",
          "(1) feature: Fill cancelled visits with Smart Slots. It can fill a free slot with the next patient",
          "(2) feature: [name] [name]: a new admin table (labels: admin). Every booking shows in [figure] table that staff can sort",
          "Leave out:",
          "(3) fix: Dates in the wrong time zone. The bookings page now shows the right dates",
          "(4) internal: Move the queue to a new worker",
        ].join("\n"),
        sent: [
          "Write about:",
          "(1) feature: Fill cancelled visits with Smart Slots",
          "(3) fix: Dates in the wrong time zone",
          "Leave out:",
          "(2) feature: [name] [name]: a new admin table (labels: admin)",
          "(4) internal: Move the queue to a new worker",
        ].join("\n"),
      },
    ]);
    expect(prepared.namesSomeone("Leave out anything built for Okafor Dental")).toBe(true);
    expect(prepared.namesSomeone("Write about fixes to dates, and Smart Slots")).toBe(false);
  });

  it("takes out a name a draft writes only once in a line, or in lower case in a title, wherever a title starts with it", async () => {
    // A word that only ever starts a title may be a customer's: with nothing to show it's a plain word, it goes.
    const lower = pull(5, "okafor dental export", { why: "Exports now open in one click", written: false, ticked: "out" });
    seedDraft({ pulls: [lower, pull(6, "Okafor export is faster")], ai: [{ id: "L1", pulls: ["acme-example/app#6"], title: "Faster exports", text: "Clinics such as Lindqvist asked for it.", check: "passed", problems: [], note: "" }], lines: [{ id: "L1", pulls: ["acme-example/app#6"], title: "Faster exports", text: "Exports open at once.", check: "passed", problems: [], note: "" }] });
    const prepared = await WHATS_NEW_PICKS_LOOP.prepare(ctx, await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown[0]!.draft).toContain("feature: [name] export is faster");
    expect(prepared.namesSomeone("Leave out what Lindqvist asked for")).toBe(true);
  });

  it("knows the brand's own field by its map's questions, so a title that starts with one of its words keeps it", async () => {
    seedDraft({ pulls: [pull(12, "Recalls go out by text", { written: false, ticked: "out" })] });
    const draft = async () => (await WHATS_NEW_PICKS_LOOP.prepare(ctx, await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db), db)).shown[0]!.draft;
    expect(await draft()).toContain("feature: [name] go out by text");
    const { map } = (await reads.brandMap()) as { map: Record<string, unknown> };
    reads.brandMap.mockResolvedValueOnce({ state: "ok", map: { ...map, subjects: [{ id: "sub_1", name: "Visits", questions: [{ id: "q_1", text: "How often should a clinic send recalls?" }] }] } });
    expect(await draft()).toContain("feature: Recalls go out by text");
  });

  it("takes a name out of a label in any case, and keeps a plain label", async () => {
    const labels = ["customer: Lindqvist", "Priya Okonkwo", "requested by Dana", "customer:okafor", "admin", "bug"];
    seedDraft({ pulls: [pull(7, "A new admin table", { labels, why: "Staff can sort it", written: false, ticked: "out" }), pull(8, "Dark mode for the app")] });
    const prepared = await WHATS_NEW_PICKS_LOOP.prepare(ctx, await WHATS_NEW_PICKS_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown[0]!.draft).toContain("(labels: customer: [name], [name] [name], requested by [name], customer:[name], admin, bug)");
    // So no learning may name them either.
    for (const text of ["Leave out what is labelled for Lindqvist.", "Leave out what Priya worked on.", "Leave out what Dana asked for.", "Leave out what is labelled customer:okafor."]) expect(prepared.namesSomeone(text), text).toBe(true);
    expect(prepared.namesSomeone("Leave out what is labelled admin or bug.")).toBe(false);
  });

  it("puts what a person changed first when a long week doesn't all fit, and keeps the draft's order", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ pull: pull(i + 10, `A change to the bookings page number ${"x".repeat(60)}`), before: true, after: true, changed: false }));
    const last = { pull: pull(99, "Dates in the wrong time zone", { kind: "fix" }), before: false, after: true, changed: true };
    const shown = shownPicks([...many, last], articleNames([], [], []));
    expect(shown.draft.length).toBeLessThanOrEqual(LOOP_RULES.pullsShownChars + 60);
    expect(shown.draft).toMatch(/Leave out:\n\(\d+\) fix: Dates in the wrong time zone$/);
    expect(shown.sent).toMatch(/\(\d+\) fix: Dates in the wrong time zone\nLeave out:\n\(nothing\)$/);
    // The ones that fit beside it are the draft's first ones, in its order.
    expect(shown.draft).toContain("Write about:\n(1) feature: A change to the bookings page");
    // One pull request alone always shows, cut to fit.
    const long = shownPicks([{ ...last, pull: pull(5, "word ".repeat(300)) }], articleNames([], [], []), 100);
    expect(long.draft).toContain("[…]");
  });

  it("reads as a choice in the learning prompt, with nothing said about what to look for", () => {
    const p = renderPrompt("loops.choice_learnings", { draft_words: WHATS_NEW_PICKS_LOOP.words(SCOPE), current: "(nothing yet)", pairs: "", max_items: 8, max_chars: 200 });
    expect(p).toContain("Below are choices this team made, about which merged pull requests a product's What's new section tells its users of: both sides list the same numbered pull requests");
    for (const steer of ["prefer", "for example", "such as", "usually", "should"]) expect(WHATS_NEW_PICKS_LOOP.words(SCOPE), steer).not.toContain(steer);
  });

  it("checks a learning's evidence: this brand's approved drafts whose ticks a person changed", async () => {
    const a = seedDraft({ approvedAt: at(1) });
    const b = seedDraft({ approvedAt: at(4), pulls: later(PULLS) });
    const got = await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, b], db);
    expect(got).toMatchObject({ changed: 2, newestAt: at(4) });
    if ("code" in got) throw new Error("expected evidence");
    expect(got.namesSomeone("Leave out what Okafor asked for")).toBe(true);
    expect(got.namesSomeone("Leave out changes only staff see")).toBe(false);

    const evidence = { code: "evidence" };
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, "whats_new.line", [a, b], db)).toEqual(evidence);
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, "wnd_missing"], db)).toEqual(evidence);
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, seedDraft({ tenantId: "ten_B" })], db)).toEqual(evidence);
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, seedDraft({ pulls: AS_OFFERED })], db)).toEqual(evidence);
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, seedDraft({ status: "draft", approvedAt: null })], db)).toEqual(evidence);
    // A second draft of the same period, its choices the first's.
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, seedDraft({ approvedAt: at(2) })], db)).toEqual(evidence);
    // Another brand reads none of Acme's.
    expect(await WHATS_NEW_PICKS_LOOP.readEvidence(other, SCOPE, [a, b], db)).toEqual(evidence);
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    reads.brandMap.mockRejectedValueOnce(new Error("map down"));
    await expect(WHATS_NEW_PICKS_LOOP.readEvidence(ctx, SCOPE, [a, b], db)).rejects.toThrow("map down");
  });

  it("says when each of this brand's drafts was approved, and nothing of another's", async () => {
    const a = seedDraft({ approvedAt: at(2) });
    const theirs = seedDraft({ tenantId: "ten_B" });
    expect(await WHATS_NEW_PICKS_LOOP.readAt(ctx, [a, theirs], db)).toEqual([{ id: a, at: at(2) }]);
  });
});
