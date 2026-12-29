import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Stop watching removes from brand search whatever the switches say (ADR-0025): an in-memory index stands in.
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { situationKey } from "@/lib/brandMap/keys";
import { readBrandMap, saveBrandMap } from "@/lib/brandMap/store";
import { monitorCompetitor, removeCompetitor, updateCompetitor } from "@/lib/competitors/store";
import { agentBrandStrategy } from "./agentApi";
import { approveFromRequest, isNotFromRequest, notCompetitorFromRequest, saveFromRequest, sameStrategy, strategyView } from "./adminApi";
import { noteMonitored, readBrandStrategyDoc, saveFound, saveProposal, type ProposedStrategy } from "./store";
import { BOOKINGS } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { forTenant } from "@/lib/tenant";
import { brandStrategyDocId, type StrategySuggestion } from "@/lib/types/brandStrategy";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" };
const MEMBER: TenantContext = { ...A, userId: "usr_m", role: "member" };
const T0 = Date.parse("2026-11-25T10:00:00.000Z");
const TENANT = { tenantName: "Acme", businessProfile: { status: "done", answers: { want: "waitlist" }, rev: 1, startedAt: "" } } as unknown as Tenant;

const PROPOSAL: ProposedStrategy = {
  focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa02"],
  audiences: ["Marketing teams"],
  claims: [],
  isNotProposals: [{ text: "Not an SEO suite", why: "", competitor: null, state: "proposed" }],
  goal: null,
  watched: [],
  sources: ["identity"],
  made: { promptId: "brand.strategy_propose", version: 1, model: "test-model" },
};

async function brand() {
  const db = new FakeFirestore();
  await saveBrandMap(A, { baseRev: 0, decided: { identity: { name: "Acme", statement: "AI visibility tracking", isNot: ["Not an agency"] } } }, { db, nowMs: T0 });
  const store = brandMapRecords(A, db);
  for (const [i, id] of ["sit_aaaaaa01", "sit_aaaaaa02"].entries()) {
    const text = `Situation ${i + 1}`;
    await store.create("sit", id, { status: "decided", from: "person", text, textKey: situationKey(text), rev: 0, order: i, counts: { questions: 5 - i, answered: 1 }, createdAt: "", updatedAt: "" });
  }
  db.seed("business_facts", "bf_aaaaaaaaaaaaaaaa", { tenantId: "ten_A", kind: "goal", text: "200 sign-ups by March", quote: "We want two hundred sign-ups", source: "voice", conversationId: null, heardAt: "", confirmedAt: "", createdAt: "2026-11-01T00:00:00.000Z" });
  const made = await saveProposal(A, PROPOSAL, { db, now: () => new Date(T0) });
  return { db, rev: made.ok ? made.value.rev : 0 };
}

const view = (db: FakeFirestore) => ({ db, now: () => new Date(T0), loadTenant: async () => TENANT });

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_STRATEGY_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the Strategy tab's view", () => {
  it("shows the draft, its stars on the decided situations, and where the goal starts; the goals people told Vizzy to admins only", async () => {
    const { db } = await brand();
    const v = await strategyView(A, view(db));
    expect(v).toMatchObject({ state: "draft", approved: null, identity: { statement: "AI visibility tracking", isNot: ["Not an agency"] } });
    expect(v.situations.map((s) => `${s.id}:${s.focus}:${s.questions}`)).toEqual(["sit_aaaaaa01:true:5", "sit_aaaaaa02:true:4"]);
    expect(v.goalStart).toEqual({ want: "Test demand and a waitlist", goals: ["200 sign-ups by March"] });
    expect((await strategyView(MEMBER, view(db))).goalStart.goals).toEqual([]);
    expect(v.finder).toMatchObject({ on: false, granted: false });
  });

  it("shows the brand's one number as how they'll know, to members too, and says when none is picked (BRAND_RESULT_ENABLED)", async () => {
    const { db } = await brand();
    const as = (tenant: Partial<Tenant>) => ({ ...view(db), loadTenant: async () => ({ ...TENANT, ...tenant }) as Tenant });
    const picked = { resultPick: { ...BOOKINGS, at: "2026-11-25T09:00:00.000Z" } };
    // Off, the tab is told nothing of it: the goal says what somebody typed.
    expect(JSON.parse(JSON.stringify(await strategyView(A, as(picked))))).not.toHaveProperty("goalNumber");
    oneNumberOn();
    for (const who of [A, MEMBER]) expect((await strategyView(who, as(picked))).goalNumber).toEqual({ picked: { name: "Workshop bookings", source: "From Kiln Club" } });
    expect((await strategyView(A, as({}))).goalNumber).toEqual({ picked: null });
    // A brand that has one is never asked to pick it when its record can't be read.
    expect((await strategyView(A, { ...view(db), loadTenant: () => Promise.reject(new Error("down")) })).goalNumber).toEqual({ unread: true });
  });

  it("refuses focus on a situation the brand doesn't have, and reads approved, then changed", async () => {
    const { db, rev } = await brand();
    const bad = await saveFromRequest(A, { baseRev: rev, focusSituationIds: ["sit_zzzzzz99"] }, view(db));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "unknown_situation" });
    const approved = await approveFromRequest(A, { baseRev: rev }, view(db));
    const body = (await approved.json()) as { strategy: { state: string; rev: number } };
    expect(body.strategy.state).toBe("approved");
    const edited = await saveFromRequest(A, { baseRev: body.strategy.rev, focusSituationIds: ["sit_aaaaaa02"] }, view(db));
    const after = (await edited.json()) as { strategy: { state: string; rev: number } };
    expect(after.strategy.state).toBe("changed");
    // One star of the two the brand has: refused, with the message the screen shows.
    const refused = await approveFromRequest(A, { baseRev: after.strategy.rev }, view(db));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "too_few_focus" });
  });

  it("checks the line is still waiting before anything changes, and leaves neither changed when the brand map refuses it", async () => {
    const { db, rev } = await brand();
    // The brand map refuses: a line that clashes with a term to avoid can't go in. Here: the map isn't readable.
    db.seed("brand_maps", "bm_ten_A", { tenantId: "ten_A", identity: "not a map" } as never);
    const refused = await isNotFromRequest(A, { baseRev: rev, text: "Not an SEO suite", accept: true }, view(db));
    expect(refused.status).toBe(409);
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.draft?.isNotProposals[0]?.state).toBe("proposed");
    expect(doc?.decisions.some((d) => d.kind === "is_not_accepted")).toBe(false);
    // Declined, then asked again: refused, and the brand map is never touched.
    const fresh = await brand();
    await isNotFromRequest(A, { baseRev: fresh.rev, text: "Not an SEO suite", accept: false }, view(fresh.db));
    const later = await readBrandStrategyDoc(A, { db: fresh.db });
    const again = await isNotFromRequest(A, { baseRev: later!.rev, text: "Not an SEO suite", accept: true }, view(fresh.db));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_decided" });
    const map = await readBrandMap(A, fresh.db);
    expect(map.state === "ok" && map.map.identity.isNot).toEqual(["Not an agency"]);
  });

  it("Add puts a proposed line in Who you are; No keeps it out; both keep the decision", async () => {
    const { db, rev } = await brand();
    const added = await isNotFromRequest(A, { baseRev: rev, text: "not an SEO suite", accept: true }, view(db));
    expect(added.status).toBe(200);
    const map = await readBrandMap(A, db);
    expect(map.state === "ok" && map.map.identity.isNot).toEqual(["Not an agency", "Not an SEO suite"]);
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.decisions[0]).toMatchObject({ kind: "is_not_accepted", ref: "Not an SEO suite" });
    expect((await isNotFromRequest(A, { baseRev: rev, text: "Not an SEO suite", accept: false }, view(db))).status).toBe(409);
    expect((await isNotFromRequest(A, { baseRev: doc!.rev, text: "Never proposed", accept: true }, view(db))).status).toBe(404);
  });

  it("tells a draft from the approved one by what it says, not when it was saved", () => {
    const s = { ...PROPOSAL, proposedFocusIds: [], competitorGroups: [], at: "a", by: "x" } as never;
    expect(sameStrategy(s, { ...(s as object), at: "b", by: "y" } as never)).toBe(true);
    expect(sameStrategy(s, null)).toBe(false);
    // Joined to Competitors, the list is live: a competitor found or watched since never counts as a change.
    const found = { ...(s as object), competitorGroups: [{ kind: "most", competitors: [{ name: "Rivalco" }] }], ungrouped: [{ name: "Newco" }] } as never;
    expect(sameStrategy(s, found)).toBe(false);
    expect(sameStrategy(s, found, true)).toBe(true);
    expect(sameStrategy(s, { ...(found as object), audiences: ["Someone else"] } as never, true)).toBe(false);
    // An approved copy made joined is compared without its lists, even with the switch off now.
    expect(sameStrategy(s, { ...(found as object), competitorsLive: true } as never)).toBe(true);
  });

  it("off, lists only what the strategy holds, as before", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    const { db } = await brand();
    await monitorCompetitor(A, { website: "rivalco.example", name: "Rivalco" }, { db });
    const v = await strategyView(A, view(db));
    expect(v.joined).toBe(false);
    expect(v.competitors).toEqual([]);
  });
});

describe("the Strategy tab joined to Competitors", () => {
  beforeEach(() => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("STRATEGY_COMPETITORS_ENABLED", "true");
  });
  const find = (name: string) => ({ name, site: `${name.toLowerCase()}.example`, foundTimes: 1, evidence: [], ticked: false, from: "finder" as const, group: "big" as const });

  it("lists the watched competitors at once, before any Propose, then the finder's suggestions", async () => {
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: { identity: { name: "Acme", statement: "AI visibility tracking" } } }, { db, nowMs: T0 });
    const watched = await monitorCompetitor(A, { website: "rivalco.example", name: "Rivalco" }, { db });
    await monitorCompetitor({ ...A, tenantId: "ten_B" }, { website: "theirs.example", name: "Theirs" }, { db });
    let v = await strategyView(A, view(db));
    expect(v).toMatchObject({ joined: true, state: "none" });
    expect(v.competitors.map((c) => [c.name, c.group, c.monitored])).toEqual([["Rivalco", null, true]]);
    // Grouped on Brand › Competitors: the tab shows it, and nothing about the strategy moved.
    await updateCompetitor(A, watched.ok ? watched.value.competitor.id : "", { group: "most" }, { db });
    await saveFound(A, { mode: "quick", found: [find("Alpha"), find("Rivalco")] }, { db, now: () => new Date(T0) });
    v = await strategyView(A, view(db));
    expect(v.competitors.map((c) => [c.name, c.group, c.monitored])).toEqual([
      ["Rivalco", "most", true],
      ["Alpha", "big", false],
    ]);
  });

  it("Not a competitor: refuses input it can't read, then takes the suggestion off for good", async () => {
    const { db } = await brand();
    await saveFound(A, { mode: "quick", found: [find("Alpha")] }, { db, now: () => new Date(T0) });
    for (const bad of [null, { name: "" }, { name: "Alpha", site: "alpha.example", tenantId: "ten_B" }, { name: "Two\nlines".repeat(20) }]) {
      const r = await notCompetitorFromRequest(A, bad, view(db));
      expect(r.status).toBe(400);
    }
    const r = await notCompetitorFromRequest(A, { name: "Alpha", site: "alpha.example" }, view(db));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { strategy: { competitors: Array<{ name: string }> } };
    expect(body.strategy.competitors).toEqual([]);
    expect((await notCompetitorFromRequest(A, { name: "Alpha", site: null }, view(db))).status).toBe(404);
  });

  it("approving keeps the live list, and a competitor watched after doesn't mark it changed", async () => {
    const { db, rev } = await brand();
    await monitorCompetitor(A, { website: "rivalco.example", name: "Rivalco", group: "most" }, { db, now: () => new Date(T0) });
    const approved = (await (await approveFromRequest(A, { baseRev: rev }, view(db))).json()) as { strategy: { state: string } };
    expect(approved.strategy.state).toBe("approved");
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.approved?.competitorGroups.map((g) => g.competitors.map((c) => c.name))).toEqual([["Rivalco"]]);
    // Watched later: listed after, by when it was added.
    await monitorCompetitor(A, { website: "newco.example", name: "Newco" }, { db, now: () => new Date(T0 + 1000) });
    const v = await strategyView(A, view(db));
    expect(v.state).toBe("approved");
    expect(v.competitors.map((c) => c.name)).toEqual(["Rivalco", "Newco"]);
  });

  it("an approval made joined still reads approved after the switch is turned off, to the tab and to Vizzy", async () => {
    vi.stubEnv("BRAND_STRATEGY_CHAT_ENABLED", "true");
    const { db, rev } = await brand();
    await monitorCompetitor(A, { website: "rivalco.example", name: "Rivalco", group: "most" }, { db });
    await approveFromRequest(A, { baseRev: rev }, view(db));
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.approved?.competitorsLive).toBe(true);
    expect(doc?.draft?.competitorsLive).toBe(false);
    vi.stubEnv("STRATEGY_COMPETITORS_ENABLED", "false");
    expect((await strategyView(A, view(db))).state).toBe("approved");
    const agent = await agentBrandStrategy(A, { db, now: () => new Date(T0) });
    expect(agent.body).toMatchObject({ changedSinceApproved: false });
  });

  it("a suggestion watched from here and then not watched leaves the list, and isn't logged left out", async () => {
    const { db, rev } = await brand();
    const found = await saveFound(A, { mode: "quick", found: [find("Alpha"), find("Beta")] }, { db, now: () => new Date(T0) });
    const watched = await monitorCompetitor(A, { website: "alpha.example", name: "Alpha", group: "big" }, { db, now: () => new Date(T0) });
    await noteMonitored(A, { name: "Alpha", site: "alpha.example" }, { db });
    expect((await strategyView(A, view(db))).competitors.map((c) => `${c.name}:${c.monitored}`)).toEqual(["Alpha:true", "Beta:false"]);
    await removeCompetitor(A, watched.ok ? watched.value.competitor.id : "", { db });
    expect((await strategyView(A, view(db))).competitors.map((c) => c.name)).toEqual(["Beta"]);
    const doc = await readBrandStrategyDoc(A, { db });
    await approveFromRequest(A, { baseRev: doc!.rev }, view(db));
    const after = await readBrandStrategyDoc(A, { db });
    expect(after?.decisions.filter((d) => d.kind === "competitor_left_out").map((d) => d.ref)).toEqual(["Beta"]);
    expect(found.ok && rev).toBeTruthy();
  });

  it("approves nothing when the competitors can't be read, and says so", async () => {
    const { db, rev } = await brand();
    await monitorCompetitor(A, { website: "rivalco.example", name: "Rivalco" }, { db });
    await saveFound(A, { mode: "quick", found: [find("Alpha")] }, { db, now: () => new Date(T0) });
    const before = await readBrandStrategyDoc(A, { db });
    const real = db.collection.bind(db);
    db.collection = ((name: string) => {
      const c = real(name);
      const down = () => {
        throw new Error("down");
      };
      return name === "competitors" ? { ...c, where: down, limit: down, get: down } : c;
    }) as typeof db.collection;
    const r = await approveFromRequest(A, { baseRev: before!.rev }, view(db));
    db.collection = real;
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "competitors_unreadable" });
    const after = await readBrandStrategyDoc(A, { db });
    expect(after?.approved).toBeNull();
    expect(after?.rev).toBe(before!.rev);
    expect(after?.decisions.some((d) => d.kind === "competitor_left_out")).toBe(false);
    expect(rev).toBeGreaterThan(0);
  });

  it("shows the draft's list as it is, with ticks, to a brand without Competitors", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    const { db } = await brand();
    await saveFound(A, { mode: "quick", found: [find("Alpha")] }, { db, now: () => new Date(T0) });
    const v = await strategyView(A, view(db));
    expect(v).toMatchObject({ joined: true, canMonitor: false });
    expect(v.competitors.map((c) => [c.name, c.monitored, c.id])).toEqual([["Alpha", false, null]]);
  });
});

describe("the month's suggestion on the Strategy tab (STRATEGY_SUGGEST_ENABLED)", () => {
  const claimSuggestion: StrategySuggestion = {
    key: "sug_claim1",
    about: "cl_aaaaaa01",
    month: "2026-12",
    raisedAt: "2027-01-02T00:10:00.000Z",
    detail: { kind: "claim_no_proof", id: "cl_aaaaaa01", text: "Same week appointments", months: 2 },
    keyWord: null,
    basedOn: { builtIn: ["claims"], measured: [] },
    cantSee: [],
    state: "open",
    actedAt: null,
    dismissedAt: null,
  };

  it("shows the open one above Propose, says when the draft took it, and nothing while off", async () => {
    const { db } = await brand();
    await forTenant(A, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({ suggestion: claimSuggestion }));
    for (const k of ["STRATEGY_RESULTS_ENABLED"]) vi.stubEnv(k, "true");
    expect((await strategyView(A, view(db))).suggestion).toBeNull();
    vi.stubEnv("STRATEGY_SUGGEST_ENABLED", "true");
    expect((await strategyView(MEMBER, view(db))).suggestion).toEqual({
      key: "sug_claim1",
      kind: "claim_no_proof",
      lines: [`Your claim "Same week appointments" has had no proof for 2 months.`, "Add the page that proves it, or drop it."],
      sources: "From your approved claims.",
      action: null,
      proposedWith: false,
    });
    // A draft Propose made with it as a note.
    await saveProposal(A, { ...PROPOSAL, made: { ...PROPOSAL.made, suggestion: "sug_claim1" } }, { db, now: () => new Date(T0 + 1000) });
    expect((await strategyView(A, view(db))).suggestion?.proposedWith).toBe(true);
    // Put off: no longer shown.
    await forTenant(A, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({ suggestion: { ...claimSuggestion, state: "dismissed" } }));
    expect((await strategyView(A, view(db))).suggestion).toBeNull();
  });
});
