import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPick } from "@/lib/loops/picks/keep";
import { loadReview } from "@/lib/review/summary";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { LinePick } from "@/lib/types/loopPicks";
import { emailPickKey } from "./approvals";
import { leaveAiLineOn, turnedDownEmails } from "./turnedDown";

/** Review's card about a journey email whose AI lines keep being turned down (Work task 54). Lumen is made up. */

const ctx: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_priya", email: "priya@example.com", role: "admin" };
const NOW = new Date("2027-01-15T10:00:00.000Z");
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const EMAIL = { journeyId: "lj_welcome", poolId: "p_first", itemId: "i_week_one" };
const SWITCHES = ["LIFECYCLE_ENABLED", "LIFECYCLE_AI_DRAFTS_ENABLED", "PICKS_KEPT_ENABLED", "LIFECYCLE_PICKS_LEARNING_ENABLED"];

const item = (id: string, label: string, personalization: "ai_line" | "none" = "ai_line") => ({ id, label, subject: "Hello", body: "Hi", personalization });
type Pools = Array<{ id: string; label: string; items: ReturnType<typeof item>[] }>;
const POOLS: Pools = [
  { id: "p_first", label: "First", items: [item("i_day_one", "Day one", "none"), item("i_week_one", "Week one")] },
  { id: "p_later", label: "Later", items: [item("i_week_one", "Week one again")] },
];

/** A running product journey, live at version 2 with these pools, and its draft. */
function seedJourney(db: FakeFirestore, over: Record<string, unknown> = {}, how: { live?: Pools; draft?: Pools; tenantId?: string } = {}) {
  const id = String(over.id ?? EMAIL.journeyId);
  const tenantId = how.tenantId ?? ctx.tenantId;
  const settings = { trigger: { event: "user.signed_up" } };
  db.seed("lifecycle_journeys", id, { tenantId, name: "Welcome", connectionId: "pc_1", status: "active", publishedVersion: 2, draft: { graph: { nodes: [], edges: [] }, pools: how.draft ?? POOLS, settings }, ...over });
  db.seed("lifecycle_versions", `${id}_v2`, { tenantId, journeyId: id, version: 2, graph: { nodes: [], edges: [] }, pools: how.live ?? POOLS, settings, publishedAt: "2026-12-01T00:00:00.000Z" });
}

/** "kews…": kept, edited, swapped or skipped, oldest first, one answer each. */
async function answer(db: FakeFirestore, text: string, email = EMAIL, who = ctx) {
  const say: Record<string, LinePick> = { k: "kept", e: "edited", w: "swapped", s: "skipped" };
  for (const c of text) await keepPick(who, "lifecycle_lines", emailPickKey(email), { picked: say[c]! }, { db, now: NOW });
}

beforeEach(() => SWITCHES.forEach((sw) => vi.stubEnv(sw, "true")));
afterEach(() => vi.unstubAllEnvs());

describe("the journey emails Review asks about", () => {
  it("is asked from 8 of the last 10 turned down, not at 7, once for each email", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    await answer(db, "kkewswswsw");
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toEqual([]);
    // One more, and the oldest goes: 8 of 10.
    await answer(db, "s");
    const asked = { ...EMAIL, journeyName: "Welcome", itemLabel: "Week one", down: 8, of: 10 };
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toEqual([asked]);
    // An email of the same id in another pool is its own.
    await answer(db, "ssssssssss", { ...EMAIL, poolId: "p_later" });
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toEqual([asked, { ...asked, poolId: "p_later", itemLabel: "Week one again", down: 10 }]);
    // Lines a person keeps push it back under: 8 of 10 still, then 7.
    await answer(db, "kk");
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toHaveLength(2);
    await answer(db, "k");
    expect((await turnedDownEmails(ctx, { db, now: NOW })).map((e) => e.poolId)).toEqual(["p_later"]);
  });

  it("asks only while the line is on, in the version people get and in the draft, of a journey that is running", async () => {
    const off: Pools = [{ ...POOLS[0]!, items: [POOLS[0]!.items[0]!, item("i_week_one", "Week one", "none")] }];
    for (const [why, over, how] of [
      ["turned off in the draft", {}, { draft: off }],
      ["taken out of the draft", {}, { draft: [{ ...POOLS[0]!, items: [POOLS[0]!.items[0]!] }] }],
      ["never published with a line", {}, { live: off }],
      ["paused", { status: "paused" }, {}],
      ["not published", { status: "active", publishedVersion: null }, {}],
      ["a launch's welcome emails", { audience: { kind: "waitlist", campaignId: "c1" } }, {}],
      ["another brand's", {}, { tenantId: "ten_other" }],
    ] as const) {
      const db = new FakeFirestore();
      seedJourney(db, over, how as { live?: Pools; draft?: Pools; tenantId?: string });
      await answer(db, "ssssssssss");
      expect(await turnedDownEmails(ctx, { db, now: NOW }), why).toEqual([]);
    }
  });

  it("stays away 30 days after Not now, for that email alone, and the journey is never touched", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    await answer(db, "ssssssssss");
    await answer(db, "ssssssssss", { ...EMAIL, poolId: "p_later" });
    const before = JSON.stringify([db.dump("lifecycle_journeys"), db.dump("lifecycle_versions")]);
    await leaveAiLineOn(ctx, EMAIL, { db, now: NOW });
    expect((await turnedDownEmails(ctx, { db, now: later(29) })).map((e) => e.poolId)).toEqual(["p_later"]);
    expect((await turnedDownEmails(ctx, { db, now: later(30) })).map((e) => e.poolId)).toEqual(["p_first", "p_later"]);
    expect(JSON.stringify([db.dump("lifecycle_journeys"), db.dump("lifecycle_versions")])).toBe(before);
    // Nothing is made for an email there are no answers about.
    await leaveAiLineOn(ctx, { ...EMAIL, itemId: "i_other" }, { db, now: NOW });
    expect(db.dump("loop_days")).toHaveLength(2);
  });

  it("asks nothing of a brand whose plan leaves AI lines out", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    await answer(db, "ssssssssss");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "lifecycle_ai_lines");
    // Only AI credits hold it back: off, every brand keeps its AI lines.
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toHaveLength(1);
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toEqual([]);
  });

  it("reads nothing with any of its switches off", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    await answer(db, "ssssssssss");
    for (const sw of SWITCHES) {
      vi.stubEnv(sw, "");
      expect(await turnedDownEmails(ctx, { db, now: NOW }), sw).toEqual([]);
      vi.stubEnv(sw, "true");
    }
    expect(await turnedDownEmails(ctx, { db, now: NOW })).toHaveLength(1);
  });
});

describe("the card on Review", () => {
  it("shows admins one row an email that opens its setting, with no line and no person on it", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    db.seed("lifecycle_drafts", "lcd_1", { tenantId: ctx.tenantId, journeyId: EMAIL.journeyId, poolId: EMAIL.poolId, itemId: EMAIL.itemId, productUserId: "pu_maya", externalUserId: "maya", aiLine: "You set up your first project.", status: "skipped" });
    await answer(db, "ssssssssss");
    const rows = async (who = ctx, lifecycle = true) => (await loadReview(who, { lifecycle, includeContent: false }, db)).items.filter((i) => i.kind === "lines_turned_down");
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(row).toEqual({
      id: `lines:${emailPickKey(EMAIL)}`,
      kind: "lines_turned_down",
      title: "“Week one” in Welcome",
      detail: "10 of its last 10 AI lines were swapped for the standard version or skipped.",
      href: "/admin/lifecycle/lj_welcome?pool=p_first&email=i_week_one",
      action: "Open the email",
      turnedDown: EMAIL,
    });
    expect(JSON.stringify(row)).not.toMatch(/maya|pu_|lcd_|project/);
    // A member can't change a journey, so it isn't theirs to decide.
    expect(await rows({ ...ctx, role: "member" })).toEqual([]);
    expect(await rows(ctx, false)).toEqual([]);
  });
});
