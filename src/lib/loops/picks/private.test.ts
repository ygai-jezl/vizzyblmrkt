import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureMoved } from "@/lib/brandMap/move";
import { decideProposals } from "@/lib/brandMap/proposals";
import { createSubject } from "@/lib/brandMap/records";
import { eraseConnectionData, retryPendingErases } from "@/lib/connectors/erase";
import { detectConnection } from "@/lib/connectors/signals/detect";
import { reconcileProposals } from "@/lib/connectors/signals/reconcile";
import { dismissSignal, planFromSignal } from "@/lib/connectors/signals/review";
import { search, seedSearchConsole, seedSuggestion, writeDays } from "@/lib/connectors/testing/signals";
import { listOpenAgentActions } from "@/lib/ontology/agentActions";
import { readPipeline } from "@/lib/raise/pipeline/board";
import { clearFollowUpsAfterWrite, decideFollowUp, proposeFollowUps, RAISE_FOLLOWUP_ACTION, reconcileFollowUps } from "@/lib/raise/pipeline/followups";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import { LOOP_DAYS } from "@/lib/tenant/loops";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { keptPickDocs } from "@/lib/tenant/testing/keptPicks";
import { keepPick, pickHash, readPicks } from "./keep";

// The two places nearest people's data (PICKS_KEPT_ENABLED, Work task 54): a search someone typed
// into Google, and an investor. What a person decided is kept with its numbers, and nothing kept
// names either. Everyone and every search here is made up.
const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" };
const CONN = "dcn_ssssssssssssssssssss";
const NOW = new Date("2026-11-23T10:00:00.000Z");
const loadTenant = async () => ({ id: "ten_a", timeZone: "Europe/London" }) as never;
const member = { type: "member", id: "u_admin" } as const;

let db: FakeFirestore;
const kept = () => keptPickDocs(db);

beforeEach(() => {
  db = new FakeFirestore();
  for (const k of ["PICKS_KEPT_ENABLED", "CONNECTORS_ENABLED", "CONNECTORS_COLLECT_ENABLED", "CONNECTOR_SIGNALS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a suggestion from collected numbers", () => {
  it("keeps the rule, its Search Console numbers and what the person did, and no search, page or other connection's numbers", async () => {
    await seedSearchConsole(A, db, CONN);
    await forTenant(A, db).workspaces.create("ws_blog", { name: "Plant care blog", createdAt: NOW.toISOString() } as never);
    const rising = await seedSuggestion(A, db, CONN, "rising");
    const losing = await seedSuggestion(A, db, CONN, "losing");
    // The sessions Google Analytics counted on that page, which the rule shows beside its clicks.
    const row = db.raw("data_signals", losing.signalId)!;
    db.seed("data_signals", losing.signalId, { ...row, numbers: { ...(row.numbers as object), ga4Sessions: 64 }, before: { ...(row.before as object), ga4Sessions: 118 } });
    expect((await dismissSignal(A, rising.signalId, { db, now: NOW })).ok).toBe(true);
    expect((await planFromSignal(A, losing.signalId, {}, { db, now: NOW, loadTenant: async () => null })).ok).toBe(true);
    // Pressed again: decided already, so nothing more is kept.
    expect((await dismissSignal(A, rising.signalId, { db, now: NOW })).ok).toBe(false);
    expect(await readPicks(A, "data_signals", ["rising_search", "losing_page", "within_reach"], db)).toEqual([
      [{ picked: "dismissed", numbers: { searchImpressions: 260, searchClicks: 9 }, before: { searchImpressions: 40 }, on: "2026-11-23" }],
      [{ picked: "planned", numbers: { searchClicks: 41 }, before: { searchClicks: 96 }, on: "2026-11-23" }],
      [],
    ]);
    const stored = await kept();
    expect(stored).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toMatch(/pet|safe|hanging|plants|fiddle|care|fernhill|dcn_|dsg_|u_admin|ga4|64|118/);
  });

  it("keeps a proposed question kept on the brand map or dismissed there, and nothing when it is withdrawn", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    await ensureMoved(A, { db, nowMs: NOW.getTime() });
    await createSubject(A, { name: "Pet safe plants" }, { db, nowMs: NOW.getTime() });
    await seedSearchConsole(A, db, CONN);
    // 12, 11 and 10 impressions a day in the last 14 days, and none before.
    await writeDays(A, db, CONN, "topic", 28, (_d, i) => (i >= 14 ? ["one", "two", "three"].map((n, k) => search(`pet safe search ${n}`, 12 - k)) : []));
    await detectConnection(A, (await forTenant(A, db).dataConnections.getById(CONN))!, [], { db, now: NOW, embed: async (items) => items.map(() => null) });
    const qs = await brandMapRecords(A, db).find("q", { where: [["fromConnectionId", "==", CONN]] });
    const ref = (n: string) => String(qs.find((q) => String(q.text).endsWith(n))!.ref);
    await decideProposals(A, { accept: { questions: [ref("one")] }, dismiss: { questions: [ref("two")] } }, { db, nowMs: NOW.getTime() });
    await reconcileProposals(A, [CONN], { db, now: NOW });
    // The third question's connection stops feeding planning: withdrawn, by nobody.
    await reconcileProposals(A, [CONN], { db, now: NOW, notPlanning: new Set([CONN]) });
    const [rising] = await readPicks(A, "data_signals", ["rising_search"], db);
    expect(rising!.map((p) => [p.picked, p.numbers.searchImpressions]).sort()).toEqual([["dismissed", 154], ["kept", 168]]);
    expect(JSON.stringify(await kept())).not.toMatch(/pet|safe|search one|search two|q_|dcn_/);
  });

  it("goes when what the connection collected is erased, whatever the switch says", async () => {
    await seedSearchConsole(A, db, CONN);
    await dismissSignal(A, (await seedSuggestion(A, db, CONN, "rising")).signalId, { db, now: NOW });
    db.seed(LOOP_DAYS, "lp:ten_b:data_signals:rising_search", { tenantId: "ten_b", d: { picks: [] } });
    // What was answered about articles losing clicks came from its numbers too; an old figure didn't.
    for (const reason of ["losing_clicks", "old_figure"] as const) await keepPick(A, "refresh_due", reason, { picked: "nothing", piece: pickHash("refresh_due", "plan_1") }, { db, now: NOW });
    expect(await kept()).toHaveLength(4);
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    const index = new MemorySearchIndex();
    await eraseConnectionData(A, CONN, "all", { by: "u_admin", now: NOW, db, searchIndex: (ctx) => index.storeFor(ctx) });
    expect((await kept()).map((d) => d.id).sort()).toEqual(["lp:ten_a:refresh_due:old_figure", "lp:ten_b:data_signals:rising_search"]);
  });

  it("stays to be erased when the numbers can't be deleted, and goes on the lane's next run", async () => {
    await seedSearchConsole(A, db, CONN);
    await dismissSignal(A, (await seedSuggestion(A, db, CONN, "rising")).signalId, { db, now: NOW });
    await changeDataConnection(A, CONN, (cur) => ({ patch: { status: "disconnected", collect: { ...cur.collect!, erasePending: "all" } }, activity: [] }), db);
    const conn = async () => (await forTenant(A, db).dataConnections.getById(CONN))!;
    const index = new MemorySearchIndex();
    const searchIndex = (ctx: { tenantId: string }) => index.storeFor(ctx);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = failingFirestore(db, { collections: [LOOP_DAYS] });
    expect(await retryPendingErases(A, [await conn()], { db: down, now: NOW, searchIndex })).toEqual({ erased: 0 });
    warn.mockRestore();
    expect((await conn()).collect?.erasePending).toBe("all");
    expect(await kept()).toHaveLength(1);
    expect(await retryPendingErases(A, [await conn()], { db, now: NOW, searchIndex })).toEqual({ erased: 1 });
    expect((await conn()).collect?.erasePending).toBeNull();
    expect(await kept()).toEqual([]);
  });

  it("stays when another connection's data is erased, as its numbers were only ever Search Console's", async () => {
    await seedSearchConsole(A, db, CONN);
    await dismissSignal(A, (await seedSuggestion(A, db, CONN, "rising")).signalId, { db, now: NOW });
    const other = "dcn_gggggggggggggggggggg";
    await seedSearchConsole(A, db, other, { connectorId: "google-analytics", label: "Google Analytics", account: "properties/123" });
    await eraseConnectionData(A, other, "all", { by: "u_admin", now: NOW, db });
    expect(await kept()).toHaveLength(1);
  });
});

describe("an investor follow-up", () => {
  beforeEach(() => {
    for (const k of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED", "RAISE_FOLLOWUPS_ENABLED"]) vi.stubEnv(k, "true");
  });

  async function raised() {
    const w = await boardWorld(db);
    const add = (email: string, first: string, lastTouch: string) => w.add({ email, first, last: "Okafor", firm: "Fernhill Ventures", stage: "contacted", lastTouch });
    const people = [await add("sam@example.com", "Sam", "2026-11-08"), await add("priya@example.com", "Priya", "2026-11-01"), await add("lee@example.com", "Lee", "2026-11-01"), await add("noor@example.com", "Noor", "2026-11-01"), await add("kim@example.com", "Kim", "2026-11-01"), await add("ash@example.com", "Ash", "2026-11-01")];
    const board = await readPipeline(w.ctx, { cap: 500 }, { db, loadTenant, now: () => NOW });
    if (!board.setUp) throw new Error("not set up");
    const cards = board.columns.flatMap((c) => c.cards).filter((c) => c.due.length);
    await proposeFollowUps(w.ctx, cards, { fields: { stage: w.ids.stage, lastTouch: w.ids.lastTouch, nextStepDate: w.ids.nextStepDate }, quietAfterDays: 14, now: NOW, openNow: 0, maxOpen: 50, maxNew: 25 }, db);
    const open = await listOpenAgentActions(w.ctx, { action: RAISE_FOLLOWUP_ACTION, limit: 50, now: NOW.toISOString(), db });
    const of = (i: number) => open.find((a) => a.personId === people[i])!;
    const decide = (i: number, op: "followed_up" | "dismiss") => decideFollowUp(w.ctx, of(i).id, { op, rev: of(i).rev }, { db, loadTenant, now: () => NOW, forget: () => {} });
    return { w, people, decide };
  }

  it("counts one followed up, dismissed or cleared by a person, by stage and quiet days, and never who", async () => {
    const { w, people, decide } = await raised();
    expect((await decide(0, "followed_up")).status).toBe(200);
    expect((await decide(1, "dismiss")).status).toBe(200);
    expect((await decide(1, "dismiss")).status).toBe(409);
    expect(await clearFollowUpsAfterWrite(w.ctx, people[2]!, [w.ids.lastTouch], member, { db, now: NOW })).toMatchObject({ acted: 1 });
    // Closed by a change YouGrow made by itself: nobody's answer to it.
    expect(await clearFollowUpsAfterWrite(w.ctx, people[4]!, [w.ids.lastTouch], { type: "system", id: null }, { db, now: NOW })).toMatchObject({ acted: 1 });
    // Moved to another stage, here with a new Last touch: set aside as out of date, which is no answer to it.
    expect(await clearFollowUpsAfterWrite(w.ctx, people[5]!, [w.ids.stage, w.ids.lastTouch], member, { db, now: NOW })).toMatchObject({ acted: 0, cleared: 1 });
    // Put in step by the lane, which can't tell who changed it: closed, and not counted.
    await reconcileFollowUps(w.ctx, { now: NOW, valuesOf: async () => ({ [w.ids.stage]: w.stage("contacted"), [w.ids.lastTouch]: "2026-11-22" }) }, db);
    expect(await kept()).toEqual([
      // It goes at the start of a month, so when it goes leads to no follow-up either.
      expect.objectContaining({ id: "lp:ten_a:investor_quiet:counts", ttlAt: new Date("2027-12-01T00:00:00.000Z"), d: { n: { [w.stage("contacted")]: { quiet: { d15: { followed_up: 1 }, d22: { dismissed: 1, followed_up: 1 } } } } } }),
    ]);
    const stored = JSON.stringify(await kept());
    for (const p of [...people, "Sam", "Priya", "Lee", "Noor", "Kim", "Ash", "Okafor", "Fernhill", "example.com", "2026-11", "u_admin", "aa_"]) expect(stored).not.toContain(p);
  });

  it("keeps the quiet ones in order as days and an answer, and nothing that says whose, which stage or when", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    const { w, people, decide } = await raised();
    await decide(1, "dismiss");
    await decide(0, "followed_up");
    expect(await clearFollowUpsAfterWrite(w.ctx, people[2]!, [w.ids.lastTouch], member, { db, now: NOW })).toMatchObject({ acted: 1 });
    await clearFollowUpsAfterWrite(w.ctx, people[4]!, [w.ids.lastTouch], { type: "system", id: null }, { db, now: NOW });
    const doc = (await kept()).find((d) => d.id === "lp:ten_a:investor_quiet:last");
    expect(doc).toEqual({
      id: "lp:ten_a:investor_quiet:last",
      tenantId: "ten_a",
      ttlAt: new Date("2027-12-01T00:00:00.000Z"),
      d: { picks: [{ days: 22, picked: "dismissed" }, { days: 15, picked: "followed_up" }, { days: 22, picked: "followed_up" }], n: 3 },
    });
    for (const p of [...people, "Sam", "Priya", "Okafor", "Fernhill", "example.com", "2026-11", "u_admin", "aa_", "opt_", w.stage("contacted")]) expect(JSON.stringify(doc)).not.toContain(p);
  });

  it("counts nothing with the switch off", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    const { decide } = await raised();
    expect((await decide(0, "dismiss")).status).toBe(200);
    expect(await kept()).toEqual([]);
  });
});
