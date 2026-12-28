import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { BOOKINGS, seedKiln } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { failingDocReads } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { situationKey } from "@/lib/brandMap/keys";
import { brandStrategyDocId, BRAND_STRATEGY_LIMITS, competitorsOf, emptyStrategy, groupsOf, StrategySchema, type StrategyClaim } from "@/lib/types/brandStrategy";
import {
  approveStrategy,
  claimFinderRun,
  mergeFound,
  mergeProposal,
  syncFocusFlags,
  decideIsNot,
  deleteBrandStrategy,
  dismissFound,
  noteMonitored,
  fullRunsInMonth,
  logStrategyDecisions,
  measureKeyOf,
  readBrandStrategy,
  readBrandStrategyDoc,
  saveFound,
  saveProposal,
  saveStrategyDraft,
  settlePlanSuggestion,
  type ProposedStrategy,
} from "./store";
import type { StrategySuggestion } from "@/lib/types/brandStrategy";

// Made-up brands and people.
const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", email: "admin@a.example.com", role: "admin" };
const B: TenantContext = { tenantId: "ten_B", region: "eu", source: "idtoken", userId: "usr_b", role: "admin" };
const T0 = Date.parse("2026-11-25T10:00:00.000Z");
const at = (ms: number) => ({ now: () => new Date(ms) });

const claim = (id: string, text: string, proof: StrategyClaim["proof"] = null): StrategyClaim => ({ id, side: "you", text, competitor: null, proof, proposed: text });

function proposal(over: Partial<ProposedStrategy> = {}): ProposedStrategy {
  return {
    focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03"],
    audiences: ["Marketing teams", "Agencies"],
    claims: [claim("cl_aaaaaa01", "Tracks 8 AI engines", { kind: "product", url: "https://a.example.com/docs/engines", title: "Engines" }), claim("cl_aaaaaa02", "Cheapest for a solo founder")],
    isNotProposals: [{ text: "Not an SEO suite", why: "Rivals sell one", competitor: null, state: "proposed" }],
    goal: { text: "200 sign-ups from search by March", measure: "sign-ups", measureKey: null, from: "onboarding", setAt: "2026-11-25T10:00:00.000Z" },
    watched: [{ name: "Rivalco", site: "rivalco.example" }],
    sources: ["identity", "situations"],
    made: { promptId: "brand.strategy_propose", version: 1, model: "test-model" },
    ...over,
  };
}

async function seedSituations(db: FakeFirestore, ctx: TenantContext, ids: string[], focus: string[] = []) {
  const store = brandMapRecords(ctx, db);
  for (const [i, id] of ids.entries()) {
    const text = `Situation number ${i + 1}`;
    await store.create("sit", id, { status: "decided", from: "person", text, textKey: situationKey(text), rev: 0, focus: focus.includes(id), order: i, createdAt: "", updatedAt: "" });
  }
}

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_STRATEGY_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the brand strategy's record", () => {
  it("keeps each brand's strategy to itself: another brand reads, edits, approves and deletes nothing of it", async () => {
    const db = new FakeFirestore();
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    expect(made.ok).toBe(true);
    const rev = made.ok ? made.value.rev : 0;
    expect(await readBrandStrategyDoc(B, { db })).toBeNull();
    // A guessed id from the other brand is invisible.
    expect(await forTenant(B, db).brandStrategy.getById(brandStrategyDocId("ten_A"))).toBeNull();
    expect(await saveStrategyDraft(B, { baseRev: rev, audiences: ["Someone else"] }, { db })).toMatchObject({ ok: false, error: "no_draft" });
    expect(await approveStrategy(B, { baseRev: rev }, { db })).toMatchObject({ ok: false, error: "no_draft" });
    expect(await deleteBrandStrategy(B, { db })).toBe(false);
    const still = await readBrandStrategyDoc(A, { db });
    expect(still?.draft?.audiences).toEqual(["Marketing teams", "Agencies"]);
    expect(still?.tenantId).toBe("ten_A");
  });

  it("reads the approved strategy only, and nothing with the switch off", async () => {
    const db = new FakeFirestore();
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    expect(await readBrandStrategy(A, { db })).toBeNull();
    await approveStrategy(A, { baseRev: made.ok ? made.value.rev : 0 }, { db, ...at(T0 + 1000) });
    const approved = await readBrandStrategy(A, { db });
    expect(approved).toMatchObject({ focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03"], at: "2026-11-25T10:00:01.000Z", by: "admin@a.example.com" });
    expect(competitorsOf(approved!)).toEqual([expect.objectContaining({ name: "Rivalco", site: "rivalco.example", ticked: true, from: "watched", group: "most" })]);
    vi.stubEnv("BRAND_STRATEGY_ENABLED", "false");
    expect(await readBrandStrategy(A, { db })).toBeNull();
    vi.stubEnv("BRAND_STRATEGY_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_ENABLED", "false");
    expect(await readBrandStrategy(A, { db })).toBeNull();
  });

  it("gives the brand's one number as how they'll know, once it has picked one, and what somebody typed until then", async () => {
    const db = new FakeFirestore();
    const pick = { ...BOOKINGS, at: "2026-11-25T09:00:00.000Z" };
    seedKiln(db, {}, "ten_A");
    seedKiln(db, { resultPick: pick }, "ten_B");
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    await approveStrategy(A, { baseRev: made.ok ? made.value.rev : 0 }, { db, ...at(T0 + 1000) });
    const goal = async (from = db as FirestoreLike) => (await readBrandStrategy(A, { db: from }))?.goal;
    const typed = await goal();
    expect(typed).toMatchObject({ text: "200 sign-ups from search by March", measure: "sign-ups" });
    // Off, the pick changes nothing, and the brand's record isn't even read.
    seedKiln(db, { resultPick: pick }, "ten_A");
    const reads = db.collectionCalls("tenants");
    expect(await goal()).toEqual(typed);
    expect(db.collectionCalls("tenants")).toBe(reads);
    oneNumberOn();
    expect(await goal()).toEqual({ ...typed, measure: "Workshop bookings", measureKey: null });
    // What was typed stays on the record, for the switch to be turned off again.
    expect((await readBrandStrategyDoc(A, { db }))?.approved?.goal).toEqual(typed);
    // Another brand's pick is not this one's, and a record that can't be read leaves the goal as it was typed.
    seedKiln(db, {}, "ten_A");
    expect(await goal()).toEqual(typed);
    seedKiln(db, { resultPick: pick }, "ten_A");
    expect(await goal(failingDocReads(db, "tenants", ["ten_A"]))).toEqual(typed);
  });

  it("keeps the last 5 approved, newest first, and the draft as approved", async () => {
    const db = new FakeFirestore();
    let rev = 0;
    for (let i = 0; i < 7; i += 1) {
      const p = await saveProposal(A, proposal({ goal: { text: `Goal ${i}`, measure: "", measureKey: null, from: "vizzy", setAt: "" } }), { db, ...at(T0 + i * 1000) });
      rev = p.ok ? p.value.rev : rev;
      const ok = await approveStrategy(A, { baseRev: rev }, { db, ...at(T0 + i * 1000 + 500) });
      expect(ok.ok).toBe(true);
    }
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.approved?.goal?.text).toEqual("Goal 6");
    expect(doc?.history.map((h) => h.goal?.text)).toEqual(["Goal 5", "Goal 4", "Goal 3", "Goal 2", "Goal 1"]);
    expect(doc?.draft).toEqual(doc?.approved);
  });

  it("refuses an edit or approval from an older copy, with the record as it is now", async () => {
    const db = new FakeFirestore();
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    const rev = made.ok ? made.value.rev : 0;
    const saved = await saveStrategyDraft(A, { baseRev: rev, audiences: ["Founders"] }, { db, ...at(T0 + 1000) });
    expect(saved).toMatchObject({ ok: true, value: { rev: rev + 1 } });
    expect(await saveStrategyDraft(A, { baseRev: rev, audiences: ["Late"] }, { db })).toMatchObject({ ok: false, status: 409, error: "strategy_changed", current: { rev: rev + 1 } });
    expect(await approveStrategy(A, { baseRev: rev }, { db })).toMatchObject({ ok: false, status: 409, error: "strategy_changed" });
  });

  it("keeps what a person decided as small entries, newest first: stars, ticks, claim edits, isNot and the goal", async () => {
    const db = new FakeFirestore();
    let doc = await saveProposal(A, proposal(), { db, ...at(T0) });
    const rev = () => (doc.ok ? doc.value.rev : 0);
    doc = await saveStrategyDraft(
      A,
      {
        baseRev: rev(),
        focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa04"],
        ticked: [{ name: "Rivalco", ticked: false }],
        claims: [{ id: "cl_aaaaaa01", side: "you", text: "Tracks 8 AI engines, Google AI Mode included" }, { side: "them", text: "Already in the suite teams pay for", competitor: "Rivalco" }],
        goal: { text: "300 sign-ups by March", measure: "Sends" },
      },
      { db, ...at(T0 + 1000) },
    );
    expect(doc.ok).toBe(true);
    const draft = doc.ok ? doc.value.draft! : null;
    // An edited claim keeps its proof; a new one is a gap.
    expect(draft?.claims[0]).toMatchObject({ text: "Tracks 8 AI engines, Google AI Mode included", proof: { kind: "product" }, proposed: "Tracks 8 AI engines" });
    expect(draft?.claims[1]).toMatchObject({ side: "them", competitor: "Rivalco", proof: null, proposed: null });
    expect(draft?.goal).toMatchObject({ text: "300 sign-ups by March", measure: "Sends", measureKey: "sends", from: "person" });
    const kinds = (doc.ok ? doc.value.decisions : []).map((d) => d.kind);
    expect(kinds).toEqual(expect.arrayContaining(["star_added", "star_removed", "competitor_unticked", "claim_edited", "claim_added", "claim_removed", "goal_set"]));
    const edited = (doc.ok ? doc.value.decisions : []).find((d) => d.kind === "claim_edited");
    expect(edited).toMatchObject({ before: "Tracks 8 AI engines", after: "Tracks 8 AI engines, Google AI Mode included", by: "admin@a.example.com" });

    doc = await decideIsNot(A, { baseRev: rev(), text: "not an seo suite", accept: true }, { db, ...at(T0 + 2000) });
    expect(doc.ok && doc.value.draft?.isNotProposals[0]?.state).toBe("accepted");
    expect(doc.ok && doc.value.decisions[0]).toMatchObject({ kind: "is_not_accepted", ref: "Not an SEO suite" });
    expect(await decideIsNot(A, { baseRev: rev(), text: "Never proposed", accept: false }, { db })).toMatchObject({ ok: false, status: 404 });

    doc = await approveStrategy(A, { baseRev: rev() }, { db, ...at(T0 + 3000) });
    const approval = (doc.ok ? doc.value.decisions : []).filter((d) => d.at === "2026-11-25T10:00:03.000Z").map((d) => `${d.kind}:${d.ref}`);
    expect(approval).toEqual(["approved:strategy", "star_kept:sit_aaaaaa01", "star_removed:sit_aaaaaa02", "star_removed:sit_aaaaaa03"]);
  });

  it("keeps at most 200 decisions, the newest", async () => {
    const db = new FakeFirestore();
    let doc = await saveProposal(A, proposal(), { db, ...at(T0) });
    for (let i = 0; i < 70; i += 1) {
      // Each save stars one and unstars one: 2 or more decisions.
      const ids = i % 2 ? ["sit_aaaaaa01", "sit_aaaaaa02"] : ["sit_aaaaaa03", "sit_aaaaaa04"];
      doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, focusSituationIds: ids }, { db, ...at(T0 + (i + 1) * 1000) });
    }
    const decisions = doc.ok ? doc.value.decisions : [];
    expect(decisions).toHaveLength(BRAND_STRATEGY_LIMITS.decisions);
    expect(decisions[0]!.at > decisions[decisions.length - 1]!.at).toBe(true);
  });

  it("stars the approved focus situations on the brand map, and unstars the rest", async () => {
    const db = new FakeFirestore();
    await seedSituations(db, A, ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03", "sit_aaaaaa09"], ["sit_aaaaaa09"]);
    await seedSituations(db, B, ["sit_bbbbbb01"], ["sit_bbbbbb01"]);
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    await approveStrategy(A, { baseRev: made.ok ? made.value.rev : 0 }, { db, ...at(T0 + 1000) });
    const rows = await brandMapRecords(A, db).pageAll("sit");
    expect(Object.fromEntries(rows.map((r) => [r.id, r.focus]))).toEqual({ sit_aaaaaa01: true, sit_aaaaaa02: true, sit_aaaaaa03: true, sit_aaaaaa09: false });
    expect(rows.find((r) => r.id === "sit_aaaaaa01")?.rev).toBe(1);
    // The other brand's star is left alone.
    expect((await brandMapRecords(B, db).get("sit", "sit_bbbbbb01"))?.focus).toBe(true);
  });

  it("keeps a person's ticks and own competitors when the finder runs again, and counts full runs by month", async () => {
    const db = new FakeFirestore();
    const found = (names: string[]) => names.map((name) => ({ name, site: `${name.toLowerCase()}.example`, foundTimes: 2, evidence: [], ticked: false, from: "finder" as const, group: "most" as const }));
    let doc = await saveFound(A, { mode: "quick", found: found(["Alpha", "Beta"]) }, { db, ...at(T0) });
    doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, ticked: [{ name: "Alpha", ticked: true }] }, { db, ...at(T0 + 1000) });
    doc = await saveFound(A, { mode: "full", found: found(["Gamma"]) }, { db, ...at(T0 + 2000) });
    const list = doc.ok ? competitorsOf(doc.value.draft!) : [];
    // What a person ticked comes first in its group.
    expect(list.map((c) => `${c.name}:${c.ticked}`)).toEqual(["Alpha:true", "Gamma:false"]);
    expect(doc.ok && doc.value.finder.quickAt).toBe("2026-11-25T10:00:00.000Z");
    doc = await saveFound(A, { mode: "quick", found: found(["Delta"]) }, { db, ...at(T0 + 3000) });
    // The quick run is remembered as the first one.
    expect(doc.ok && doc.value.finder.quickAt).toBe("2026-11-25T10:00:00.000Z");
    expect(fullRunsInMonth(doc.ok ? doc.value : null, new Date(T0))).toBe(1);
    expect(fullRunsInMonth(doc.ok ? doc.value : null, new Date("2026-12-02T00:00:00.000Z"))).toBe(0);
  });

  it("keeps a goal a person set when Vizzy proposes again, and reads a measure YouGrow knows", async () => {
    const db = new FakeFirestore();
    let doc = await saveProposal(A, proposal(), { db, ...at(T0) });
    doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, goal: { text: "Our own goal", measure: "" } }, { db, ...at(T0 + 1000) });
    doc = await saveProposal(A, proposal(), { db, ...at(T0 + 2000) });
    expect(doc.ok && doc.value.draft?.goal?.text).toBe("Our own goal");
    expect(measureKeyOf("open rate")).toBe("openRate");
    expect(measureKeyOf("sign-ups")).toBeNull();
  });

  it("logs a group a person chose without moving the revision, and only on the brand's own record", async () => {
    const db = new FakeFirestore();
    // No record yet: nothing is made just to hold a decision.
    expect(await logStrategyDecisions(A, [{ kind: "competitor_grouped", ref: "Rivalco", before: null, after: "big" }], { db })).toBe(false);
    expect(await readBrandStrategyDoc(A, { db })).toBeNull();
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    await saveProposal(B, proposal(), { db, ...at(T0) });
    const rev = made.ok ? made.value.rev : 0;
    expect(await logStrategyDecisions(A, [{ kind: "competitor_grouped", ref: "Rivalco", before: null, after: "big" }], { db, ...at(T0 + 1000) })).toBe(true);
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.rev).toBe(rev);
    expect(doc?.decisions[0]).toEqual({ kind: "competitor_grouped", ref: "Rivalco", before: null, after: "big", at: "2026-11-25T10:00:01.000Z", by: "admin@a.example.com" });
    // A person's edit from before the log still saves: the revision didn't move.
    expect((await saveStrategyDraft(A, { baseRev: rev, audiences: ["Founders"] }, { db })).ok).toBe(true);
    // Worked out from the record, nothing to add: nothing changes.
    expect(await logStrategyDecisions(A, () => [], { db })).toBe(false);
    expect((await readBrandStrategyDoc(B, { db }))?.decisions.some((d) => d.kind === "competitor_grouped")).toBe(false);
  });

  it("deletes the whole record", async () => {
    const db = new FakeFirestore();
    await saveProposal(A, proposal(), { db, ...at(T0) });
    expect(await deleteBrandStrategy(A, { db })).toBe(true);
    expect(await readBrandStrategyDoc(A, { db })).toBeNull();
    expect(await deleteBrandStrategy(A, { db })).toBe(false);
  });
});

describe("what a person decided stays, and runs and approvals hold", () => {
  const find = (name: string, over: Record<string, unknown> = {}) => ({ name, site: `${name.toLowerCase()}.example`, foundTimes: 1, evidence: [], ticked: false, from: "finder" as const, group: "most" as const, ...over });

  it("never lets new finds push out a competitor a person ticked or added, or one the brand watches", () => {
    const draft = StrategySchema.parse({
      ...emptyStrategy("", null),
      competitorGroups: groupsOf([find("Ticked", { ticked: true }), find("Watched", { from: "watched", ticked: true }), find("Added", { from: "person" }), find("Old")]),
    });
    const next = mergeFound(draft, Array.from({ length: 12 }, (_, i) => find(`New ${i}`)), "", null);
    const names = competitorsOf(next).map((c) => c.name);
    expect(names.slice(0, 3)).toEqual(["Ticked", "Watched", "Added"]);
    // The finder's own finds fill at most 8 places; the old untouched find gave way.
    expect(names.filter((n) => n.startsWith("New"))).toHaveLength(BRAND_STRATEGY_LIMITS.competitorsPerGroup);
    expect(names).not.toContain("Old");
    // Ten watched competitors all stay in one group.
    const watched = groupsOf(Array.from({ length: 10 }, (_, i) => find(`W${i}`, { from: "watched" })).concat(Array.from({ length: 9 }, (_, i) => find(`F${i}`))));
    expect(watched[0]!.competitors.filter((c) => c.from === "watched")).toHaveLength(10);
  });

  it("keeps a Vizzy claim a person edited when Vizzy proposes again", () => {
    const draft = StrategySchema.parse({ ...emptyStrategy("", null), claims: [{ ...claim("cl_aaaaaa01", "Tracks 8 AI engines"), text: "Tracks 8 AI engines, AI Mode too" }, claim("cl_aaaaaa02", "Untouched claim")] });
    const next = mergeProposal(draft, proposal({ claims: [claim("cl_bbbbbb01", "A new claim")] }), "", null);
    expect(next.claims.map((c) => c.text)).toEqual(["Tracks 8 AI engines, AI Mode too", "A new claim"]);
  });

  it("keeps the stars and audiences a person set; Vizzy sets the stars only while they are as it proposed them, and says so", async () => {
    const db = new FakeFirestore();
    let doc = await saveProposal(A, proposal(), { db, ...at(T0) });
    doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, focusSituationIds: ["sit_aaaaaa09"], audiences: ["Founders"] }, { db, ...at(T0 + 1000) });
    doc = await saveProposal(A, proposal({ focusSituationIds: ["sit_aaaaaa05", "sit_aaaaaa06", "sit_aaaaaa07"], audiences: ["From the map"] }), { db, ...at(T0 + 2000) });
    expect(doc.ok && doc.value.draft).toMatchObject({ focusSituationIds: ["sit_aaaaaa09"], proposedFocusIds: ["sit_aaaaaa05", "sit_aaaaaa06", "sit_aaaaaa07"], audiences: ["Founders"] });

    const db2 = new FakeFirestore();
    await saveProposal(A, proposal(), { db: db2, ...at(T0) });
    const again = await saveProposal(A, proposal({ focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa05", "sit_aaaaaa06"] }), { db: db2, ...at(T0 + 1000) });
    expect(again.ok && again.value.draft?.focusSituationIds).toEqual(["sit_aaaaaa01", "sit_aaaaaa05", "sit_aaaaaa06"]);
    const logged = (again.ok ? again.value.decisions : []).map((d) => `${d.kind}:${d.ref}:${d.by}`);
    expect(logged.sort()).toEqual(["star_added:sit_aaaaaa05:vizzy", "star_added:sit_aaaaaa06:vizzy", "star_removed:sit_aaaaaa02:vizzy", "star_removed:sit_aaaaaa03:vizzy"]);
  });

  it("refuses to approve fewer than 3 focus situations, or fewer than all when the map has less", async () => {
    const db = new FakeFirestore();
    await seedSituations(db, A, ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03", "sit_aaaaaa04"]);
    let doc = await saveProposal(A, proposal({ focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa02", "sit_zzzzzz99"] }), { db, ...at(T0) });
    expect(await approveStrategy(A, { baseRev: doc.ok ? doc.value.rev : 0 }, { db })).toMatchObject({ ok: false, status: 400, error: "too_few_focus" });
    expect(await readBrandStrategy(A, { db })).toBeNull();
    const small = new FakeFirestore();
    await seedSituations(small, A, ["sit_aaaaaa01", "sit_aaaaaa02"]);
    doc = await saveProposal(A, proposal({ focusSituationIds: ["sit_aaaaaa01"] }), { db: small, ...at(T0) });
    expect(await approveStrategy(A, { baseRev: doc.ok ? doc.value.rev : 0 }, { db: small })).toMatchObject({ ok: false, error: "too_few_focus" });
    doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa02"] }, { db: small, ...at(T0 + 1000) });
    expect((await approveStrategy(A, { baseRev: doc.ok ? doc.value.rev : 0 }, { db: small })).ok).toBe(true);
  });

  it("says which stars didn't change on the brand map when the approval went through", async () => {
    const db = new FakeFirestore();
    await seedSituations(db, A, ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03", "sit_aaaaaa09"], ["sit_aaaaaa09"]);
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    // Every write after the approval itself fails.
    const real = db.runTransaction.bind(db);
    let n = 0;
    db.runTransaction = ((fn: Parameters<typeof real>[0]) => (++n > 1 ? Promise.reject(new Error("down")) : real(fn))) as typeof db.runTransaction;
    const r = await approveStrategy(A, { baseRev: made.ok ? made.value.rev : 0 }, { db, ...at(T0 + 1000) });
    expect(r.ok).toBe(true);
    expect(r.starsNotUpdated?.sort()).toEqual(["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03", "sit_aaaaaa09"]);
    db.runTransaction = real;
    expect(await syncFocusFlags(A, ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03"], { db })).toEqual({ changed: 4, failed: [] });
  });

  it("never puts back a name a person marked Not a competitor, by name or site", () => {
    const next = mergeFound(null, [find("Alpha"), find("Beta"), find("Gamma", { site: "kept-out.example" })], "", null, [{ name: "beta", site: null }, { name: "Other words", site: "kept-out.example" }]);
    expect(competitorsOf(next).map((c) => c.name)).toEqual(["Alpha"]);
  });

  it("Not a competitor: the suggestion leaves the draft, its name is kept for every later run, and the decision is logged", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("STRATEGY_COMPETITORS_ENABLED", "true");
    const db = new FakeFirestore();
    await saveFound(A, { mode: "quick", found: [find("Alpha"), find("Beta")] }, { db, ...at(T0) });
    await saveFound(B, { mode: "quick", found: [find("Beta")] }, { db, ...at(T0) });
    expect(await dismissFound(A, { name: "Nobody", site: null }, { db })).toMatchObject({ ok: false, status: 404, error: "no_suggestion" });
    expect(await dismissFound({ ...A, tenantId: "ten_C" }, { name: "Beta", site: null }, { db })).toMatchObject({ ok: false, status: 404 });
    const r = await dismissFound(A, { name: "beta", site: null }, { db, ...at(T0 + 1000) });
    expect(r.ok).toBe(true);
    const doc = r.ok ? r.value : null;
    expect(competitorsOf(doc!.draft!).map((c) => c.name)).toEqual(["Alpha"]);
    expect(doc?.finder.notCompetitors).toEqual([{ name: "Beta", site: "beta.example" }]);
    expect(doc?.decisions[0]).toMatchObject({ kind: "competitor_left_out", ref: "Beta", by: "admin@a.example.com" });
    // The next run doesn't suggest it again.
    const again = await saveFound(A, { mode: "full", found: [find("Beta"), find("Delta")] }, { db, ...at(T0 + 2000) });
    expect(again.ok && competitorsOf(again.value.draft!).map((c) => c.name)).toEqual(["Delta"]);
    // The other brand's suggestion is left alone.
    expect(competitorsOf((await readBrandStrategyDoc(B, { db }))!.draft!).map((c) => c.name)).toEqual(["Beta"]);
  });

  it("keeps at most 50 names marked Not a competitor, the newest", async () => {
    const db = new FakeFirestore();
    const many = Array.from({ length: BRAND_STRATEGY_LIMITS.notCompetitors + 2 }, (_, i) => find(`Rival ${i}`));
    // A run keeps 8 finds a group, so they come 8 at a time.
    const per = BRAND_STRATEGY_LIMITS.competitorsPerGroup;
    for (let round = 0; round * per < many.length; round += 1) {
      await saveFound(A, { mode: "full", found: many.slice(round * per, round * per + per) }, { db, ...at(T0 + round) });
      for (const f of many.slice(round * per, round * per + per)) {
        const r = await dismissFound(A, { name: f.name, site: f.site }, { db });
        if (!r.ok) throw new Error(`${f.name}: ${r.error}`);
      }
    }
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.finder.notCompetitors).toHaveLength(BRAND_STRATEGY_LIMITS.notCompetitors);
    expect(doc?.finder.notCompetitors[0]?.name).toBe(`Rival ${many.length - 1}`);
  });

  it("Monitor on a suggestion is kept as a tick, without moving the revision; on anything else, nothing", async () => {
    const db = new FakeFirestore();
    const made = await saveFound(A, { mode: "quick", found: [find("Alpha")] }, { db, ...at(T0) });
    expect(await noteMonitored(A, { name: "Typed by hand", site: "typed.example" }, { db })).toBe(false);
    expect(await noteMonitored(A, { name: "Alpha Ltd", site: "alpha.example" }, { db })).toBe(true);
    const doc = await readBrandStrategyDoc(A, { db });
    expect(doc?.decisions[0]).toMatchObject({ kind: "competitor_ticked", ref: "Alpha" });
    expect(doc?.finder.monitoredFinds).toEqual([{ name: "Alpha", site: "alpha.example" }]);
    expect(doc?.rev).toBe(made.ok ? made.value.rev : -1);
    // Another brand's record is never touched.
    expect(await noteMonitored(B, { name: "Alpha", site: "alpha.example" }, { db })).toBe(false);
  });

  it("joined, approval keeps the live list as the history copy, and the draft keeps its own finds", async () => {
    const db = new FakeFirestore();
    let doc = await saveProposal(A, proposal({ watched: [] }), { db, ...at(T0) });
    doc = await saveFound(A, { mode: "quick", found: [find("Alpha"), find("Rivalco", { group: "big" })] }, { db, ...at(T0 + 500) });
    const watched = [
      { id: "cmp_aaaaaaaa01", name: "Rivalco", site: "rivalco.example", group: "big" as const },
      { id: "cmp_aaaaaaaa02", name: "Newco", site: "newco.example" },
    ];
    const r = await approveStrategy(A, { baseRev: doc.ok ? doc.value.rev : 0, watched }, { db, ...at(T0 + 1000) });
    expect(r.ok).toBe(true);
    const after = r.ok ? r.value : null;
    expect(after?.approved?.competitorGroups.map((g) => [g.kind, g.competitors.map((c) => c.name)])).toEqual([
      ["most", ["Alpha"]],
      ["big", ["Rivalco"]],
    ]);
    expect(after?.approved?.ungrouped.map((c) => c.name)).toEqual(["Newco"]);
    expect(competitorsOf(after!.draft!).map((c) => c.name)).toEqual(["Alpha", "Rivalco"]);
    expect(after?.draft?.ungrouped).toEqual([]);
    // Left out means not watched: Alpha, never Rivalco.
    expect(after?.decisions.filter((d) => d.kind === "competitor_left_out").map((d) => d.ref)).toEqual(["Alpha"]);
  });

  it("joined, a brand without Competitors keeps its ticks when it approves: only the unticked finds are left out", async () => {
    const db = new FakeFirestore();
    await saveProposal(A, proposal({ watched: [] }), { db, ...at(T0) });
    let doc = await saveFound(A, { mode: "quick", found: [find("Alpha"), find("Beta")] }, { db, ...at(T0 + 500) });
    doc = await saveStrategyDraft(A, { baseRev: doc.ok ? doc.value.rev : 0, ticked: [{ name: "Alpha", ticked: true }] }, { db, ...at(T0 + 600) });
    const r = await approveStrategy(A, { baseRev: doc.ok ? doc.value.rev : 0, watched: null }, { db, ...at(T0 + 1000) });
    expect(r.ok && r.value.decisions.filter((d) => d.kind === "competitor_left_out").map((d) => d.ref)).toEqual(["Beta"]);
    expect(r.ok && competitorsOf(r.value.approved!).map((c) => `${c.name}:${c.ticked}`)).toEqual(["Alpha:true", "Beta:false"]);
    expect(r.ok && r.value.approved?.ungrouped).toEqual([]);
  });

  it("takes a finder run's place in one transaction, so two at once can't both pass", async () => {
    const db = new FakeFirestore();
    const quick = await Promise.all([claimFinderRun(A, { mode: "quick", granted: false, limit: null }, { db }), claimFinderRun(A, { mode: "quick", granted: false, limit: null }, { db })]);
    expect(quick.map((r) => (r.ok ? "ok" : r.error)).sort()).toEqual(["finder_quick_used", "ok"]);
    const full = await Promise.all([1, 2, 3].map(() => claimFinderRun(A, { mode: "full", granted: true, limit: 2 }, { db, ...at(T0) })));
    expect(full.map((r) => (r.ok ? "ok" : r.error)).sort()).toEqual(["finder_monthly_limit", "ok", "ok"]);
  });
});

describe("approving settles the month's suggestion when its subject is gone (STRATEGY_SUGGEST_ENABLED)", () => {
  const SWITCHES = ["STRATEGY_RESULTS_ENABLED", "STRATEGY_SUGGEST_ENABLED"];
  const base: Omit<StrategySuggestion, "key" | "about" | "detail"> = { month: "2026-12", raisedAt: "2027-01-02T00:10:00.000Z", keyWord: null, basedOn: { builtIn: ["articles"], measured: [] }, cantSee: [], state: "open", actedAt: null, dismissedAt: null };
  const stalled = (id: string): StrategySuggestion => ({
    ...base,
    key: `sug_${id.slice(-2)}`,
    about: id,
    detail: { kind: "stalled_focus", id, text: "Situation number 2", kinds: ["search"], swap: { id: "sit_aaaaaa04", text: "Situation number 4", by: "questions", count: 4, outcome: null, measure: null } },
  });
  const noProof = (id: string): StrategySuggestion => ({ ...base, key: `sug_${id.slice(-2)}`, about: id, detail: { kind: "claim_no_proof", id, text: "Cheapest for a solo founder", months: 2 } });
  const behind = (planAt: string): StrategySuggestion => ({ ...base, key: "sug_plan", about: `plan:${planAt}`, detail: { kind: "behind_plan", behind: 3, entries: [{ slotId: "slt_aaaaaa01", title: "Is a standing desk worth it?" }] } });

  /** A draft with focus 01 to 03 and an unproven claim, approved, the suggestion open, then a hand edit. */
  async function editThenApprove(suggestion: StrategySuggestion, edit: Record<string, unknown>, opts: { proof?: boolean } = {}) {
    const db = new FakeFirestore();
    await seedSituations(db, A, ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa03", "sit_aaaaaa04"]);
    const made = await saveProposal(A, proposal(), { db, ...at(T0) });
    await approveStrategy(A, { baseRev: made.ok ? made.value.rev : 0 }, { db, ...at(T0 + 100) });
    await forTenant(A, db).brandStrategy.claim(brandStrategyDocId("ten_A"), (cur) => ({
      suggestion,
      // The claim now has proof, as a later Propose or the record would say.
      ...(opts.proof ? { draft: { ...(cur.draft as Record<string, unknown>), claims: [claim("cl_aaaaaa02", "Cheapest for a solo founder", { kind: "site", url: "https://a.example.com/pricing", title: "Pricing" })] } } : {}),
    }));
    const doc = (await readBrandStrategyDoc(A, { db }))!;
    const edited = Object.keys(edit).length ? await saveStrategyDraft(A, { baseRev: doc.rev, ...edit }, { db, ...at(T0 + 200) }) : null;
    const rev = edited?.ok ? edited.value.rev : doc.rev;
    const done = await approveStrategy(A, { baseRev: rev }, { db, ...at(T0 + 300) });
    expect(done.ok).toBe(true);
    return (await readBrandStrategyDoc(A, { db }))!;
  }

  it("clears a stalled focus situation's suggestion once it is out of the focus, and keeps one still in it", async () => {
    for (const k of SWITCHES) vi.stubEnv(k, "true");
    const out = await editThenApprove(stalled("sit_aaaaaa02"), { focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa03", "sit_aaaaaa04"] });
    expect(out.suggestion).toBeNull();
    // Settled is not acted on: only a Propose with it as a note is.
    expect(out.decisions.map((d) => d.kind)).not.toContain("suggestion_acted");
    const kept = await editThenApprove(stalled("sit_aaaaaa01"), { focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa03", "sit_aaaaaa04"] });
    expect(kept.suggestion).toMatchObject({ state: "open", about: "sit_aaaaaa01" });
  });

  it("clears a claim's suggestion once the claim is gone or has proof, and keeps one still without", async () => {
    for (const k of SWITCHES) vi.stubEnv(k, "true");
    const gone = await editThenApprove(noProof("cl_aaaaaa02"), { claims: [{ id: "cl_aaaaaa01", side: "you", text: "Tracks 8 AI engines" }] });
    expect(gone.suggestion).toBeNull();
    const proven = await editThenApprove(noProof("cl_aaaaaa02"), {}, { proof: true });
    expect(proven.approved?.claims.find((c) => c.id === "cl_aaaaaa02")?.proof).not.toBeNull();
    expect(proven.suggestion).toBeNull();
    const still = await editThenApprove(noProof("cl_aaaaaa02"), { audiences: ["Agencies"] });
    expect(still.suggestion).toMatchObject({ state: "open", about: "cl_aaaaaa02" });
  });

  it("leaves the suggestion alone with the switch off", async () => {
    vi.stubEnv("STRATEGY_RESULTS_ENABLED", "true");
    const off = await editThenApprove(stalled("sit_aaaaaa02"), { focusSituationIds: ["sit_aaaaaa01", "sit_aaaaaa03", "sit_aaaaaa04"] });
    expect(off.suggestion).toMatchObject({ state: "open", about: "sit_aaaaaa02" });
  });

  it("clears a Behind plan suggestion about an earlier plan when a new plan is approved, and only then", async () => {
    const db = new FakeFirestore();
    await saveProposal(A, proposal(), { db, ...at(T0) });
    await forTenant(A, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({ suggestion: behind("2026-11-01T09:00:00.000Z") }));
    expect(await settlePlanSuggestion(A, "2026-12-15T09:00:00.000Z", { db })).toBe(false);
    for (const k of SWITCHES) vi.stubEnv(k, "true");
    const rev = (await readBrandStrategyDoc(A, { db }))!.rev;
    // The same plan: nothing to settle.
    expect(await settlePlanSuggestion(A, "2026-11-01T09:00:00.000Z", { db })).toBe(false);
    expect(await settlePlanSuggestion(A, "2026-12-15T09:00:00.000Z", { db })).toBe(true);
    const doc = (await readBrandStrategyDoc(A, { db }))!;
    expect(doc.suggestion).toBeNull();
    expect(doc.rev).toBe(rev);
    // Another kind of suggestion, or another brand, is left alone.
    await forTenant(A, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({ suggestion: stalled("sit_aaaaaa02") }));
    expect(await settlePlanSuggestion(A, "2027-01-15T09:00:00.000Z", { db })).toBe(false);
    expect(await settlePlanSuggestion(B, "2027-01-15T09:00:00.000Z", { db })).toBe(false);
  });
});
