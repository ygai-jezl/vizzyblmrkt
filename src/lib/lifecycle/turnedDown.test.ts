import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPick, readKept } from "@/lib/loops/picks/keep";
import { loadReview } from "@/lib/review/summary";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LinePick } from "@/lib/types/loopPicks";
import { publishJourney } from "./adminApi";
import { emailPickKey } from "./approvals";
import { saveLifecycleDraft } from "./service";
import * as world from "./testing/fixtures";
import { forgetLinesTurnedOn, leaveAiLineOn, turnedDownEmails } from "./turnedDown";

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

describe("a line an admin turns on again", () => {
  const { ctx: admin } = world;
  /** A live journey of the real template, with a way to publish it with one email's AI line on or off. */
  async function live() {
    const db = new FakeFirestore();
    world.seedWorld(db);
    const { journey } = await world.publishOnboarding(db);
    const pool = journey.draft.pools.find((p) => p.items.length > 0)!;
    const email = { journeyId: journey.id, poolId: pool.id, itemId: pool.items[0]!.id };
    const publish = async (line: "ai_line" | "none") => {
      const { draft } = (await forTenant(admin, db).lifecycleJourneys.getById(journey.id))!;
      const pools = draft.pools.map((p) => (p.id !== email.poolId ? p : { ...p, items: p.items.map((i) => (i.id === email.itemId ? { ...i, personalization: line } : i)) }));
      expect((await saveLifecycleDraft(admin, journey.id, { ...draft, pools }, { db })).ok).toBe(true);
      expect((await publishJourney(admin, journey.id, undefined, db)).status).toBe(200);
    };
    const kept = async (e = email) => (await readKept(admin, "lifecycle_lines", [emailPickKey(e)], db))[0]!;
    const asked = async () => (await turnedDownEmails(admin, { db, now: NOW })).length;
    return { db, email, publish, kept, asked };
  }

  it("starts with no answers, so the card is not back at once, and comes back on new ones alone", async () => {
    const { db, email, publish, kept, asked } = await live();
    await publish("ai_line");
    await answer(db, "ssssssssss", email, admin);
    expect(await asked()).toBe(1);
    await leaveAiLineOn(admin, email, { db, now: later(-40) });
    await publish("none");
    expect(await asked()).toBe(0);
    expect((await kept()).picks).toHaveLength(10);
    await publish("ai_line");
    expect(await kept()).toEqual({ picks: [], saidNo: null, answers: 0, sinceNo: 0, sinceChange: 0 });
    expect(await asked()).toBe(0);
    await answer(db, "ssssssssss", email, admin);
    expect(await asked()).toBe(1);
  });

  it("leaves the answers of a line that stayed on, whatever else was published, and those of every other email", async () => {
    const { db, email, publish, kept, asked } = await live();
    const other = { ...email, itemId: "i_other" };
    await publish("ai_line");
    await answer(db, "ssssssssss", email, admin);
    await answer(db, "ss", other, admin);
    await publish("ai_line");
    expect(await asked()).toBe(1);
    await publish("none");
    await publish("ai_line");
    expect((await kept()).picks).toEqual([]);
    expect((await kept(other)).picks).toHaveLength(2);
  });

  it("lets nothing go on a first publish, with the last version gone or while picks aren't kept", async () => {
    const db = new FakeFirestore();
    seedJourney(db);
    await answer(db, "ss");
    const version = (over: Record<string, unknown>) => ({ journeyId: EMAIL.journeyId, version: 2, pools: POOLS, ...over }) as unknown as Parameters<typeof forgetLinesTurnedOn>[1];
    await forgetLinesTurnedOn(ctx, version({ version: 1 }), db);
    // Version 1 was never kept here, so there is nothing to tell what was turned on. It is no failure, so none is logged.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await forgetLinesTurnedOn(ctx, version({}), db);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    db.seed("lifecycle_versions", `${EMAIL.journeyId}_v1`, { tenantId: ctx.tenantId, journeyId: EMAIL.journeyId, version: 1, graph: { nodes: [], edges: [] }, pools: [], settings: { trigger: { event: "user.signed_up" } }, publishedAt: "2026-11-01T00:00:00.000Z" });
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    await forgetLinesTurnedOn(ctx, version({}), db);
    expect(db.dump("loop_days")).toHaveLength(1);
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    await forgetLinesTurnedOn({ ...ctx, tenantId: "ten_other" }, version({}), db);
    expect(db.dump("loop_days")).toHaveLength(1);
    await forgetLinesTurnedOn(ctx, version({}), db);
    expect(db.dump("loop_days")).toHaveLength(0);
  });

  it("never stops a publish when they can't be let go", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = { collection: () => { throw new Error("priya@example.com unavailable"); } } as unknown as FirestoreLike;
    await expect(forgetLinesTurnedOn(ctx, { journeyId: EMAIL.journeyId, version: 2, pools: POOLS } as unknown as Parameters<typeof forgetLinesTurnedOn>[1], broken)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("priya");
    warn.mockRestore();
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
      detail: "Of the last 10 AI lines your team decided for this email, 10 were swapped for the standard version or skipped.",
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
