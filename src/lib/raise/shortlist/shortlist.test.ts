import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant";
import { signCanvasContext } from "@/lib/canvas/auth";
import { deterministicCompanyId, deterministicContactId } from "@/lib/crm/identifiers";
import { readFieldList, saveFieldListChange, type FieldListChange } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { COMPANY_SCAN } from "@/lib/audience/agentCompanies";
import { dashesIn, aiTellsIn } from "@/lib/content/writingRules";
import { authorListDraft } from "@/lib/canvas/kinds/listDraft";
import { authorListEntries } from "@/lib/canvas/kinds/listEntries";
import { createList } from "@/lib/lists/definitions";
import { closeListDraftWithShortlist, draftList, readListDraft } from "@/lib/lists/drafts";
import { createListRequest } from "@/lib/lists/adminApi";
import { addFromCard, listReviewItems, proposeListEntries, readAddCard } from "@/lib/lists/proposals";
import { resolveFirmPeople } from "@/lib/lists/sources";
import { findSwitches } from "@/lib/raise/find/testing/world";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { setTenantRaiseBrief } from "@/lib/tenant/control";
import { fitAgentGate, fitAgentRead } from "./agentApi";
import { shortlistOnFor } from "./access";
import { FIT_LIMITS, readInvestorFit } from "./fit";
import { isRaiseShortlistEnabled } from "./flags";
import { raiseShortlistForVizzy } from "./vizzy";
import { ALL_SHORTLIST_STRINGS, FIT_NOTE, FIT_RAISING_NOTE, firmsLine, SHORTLIST_STAGES, SHORTLIST_WORDS } from "./words";

/**
 * Investors that fit (RAISE_SHORTLIST_ENABLED): Vizzy reads the board's firms with their fields and
 * the brand's round, never a person, and a shortlist is one card an admin adds, of the people at
 * the firms Vizzy named by id, for a brand with the Raise kit. Made-up firms and people at .test only.
 */

// The Raise kit grant, as brandCanUse answers it (tests flip it).
const grant = vi.hoisted(() => ({ raiseKit: true }));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()),
  brandCanUse: async (_ctx: unknown, feature: string) => (feature === "raise_kit" ? grant.raiseKit : false),
}));

const ON = [
  "AUDIENCE_PERSON_LINKS_ENABLED",
  "AUDIENCE_ONE_VIEW_ENABLED",
  "ONTOLOGY_PERSON_IDS_ENABLED",
  "AUDIENCE_FIELDS_ENABLED",
  "AUDIENCE_VIZZY_FIELDS_ENABLED",
  "AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED",
  "VIZZY_COMPANY_FIELDS_ENABLED",
  "RAISE_PIPELINE_ENABLED",
  "RAISE_KIT_ENABLED",
  "VIZZY_RAISE_ENABLED",
  "LISTS_ENABLED",
  "LISTS_VIZZY_ENABLED",
  "RAISE_SHORTLIST_ENABLED",
];

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "agent", role: "admin", userId: "u_admin" };
const other: TenantContext = { ...ctx, tenantId: "ten_B" };
const admin = { ...ctx, source: "idtoken" as const };
const T0 = Date.parse("2026-12-08T09:00:00.000Z");
const by = { type: "member", id: "u_admin" } as const;
const F = { stages: "fld_ssssssssss01", sectors: "fld_ssssssssss02", investments: "fld_ssssssssss03", portfolio: "fld_ssssssssss04", inbox: "fld_ssssssssss05" };

let db: FakeFirestore;
let w: BoardWorld;
let nextOption = 0;
const optionId = () => `opt_s${String(nextOption++).padStart(7, "0")}`;

async function field(id: string, change: FieldListChange, as: TenantContext = ctx) {
  const { rev } = await readFieldList(as, "company", db);
  const r = await saveFieldListChange(as, "company", { baseRev: rev, change, by, newFieldId: () => id, newOptionId: optionId, companyText: true }, db);
  if (!r.ok) throw new Error(r.error);
}
const opt = async (key: string, label: string) => (await readFieldList(ctx, "company", db)).items.find((f) => f.key === key)!.options!.find((o) => o.label === label)!.id;

function firm(tenantId: string, domain: string, name: string, fields: Record<string, unknown>, contactCount = 1) {
  const id = deterministicCompanyId(tenantId, domain);
  db.seed("companies", id, { tenantId, domain, name, enrichmentStatus: "manual", contactCount, searchTokens: [domain], fields, updatedAt: "2026-12-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" });
  return id;
}

/** Someone on the board at a stage, linked to a firm, through the one field writer. */
async function investor(email: string, first: string, stage: string, companyId: string | null) {
  const id = await w.add({ email, first, last: "Example", stage });
  if (companyId) db.seed("contacts", id, { ...(db.raw("contacts", id) as object), companyId });
  return id;
}

/** Someone on the board at a stage, seeded with the board's tag directly (for many at once). */
function seededInvestor(n: number, stage: string, companyId: string | null) {
  const email = `p${n}@many.test`;
  const id = deterministicContactId("ten_A", email);
  db.seed("contacts", id, { tenantId: "ten_A", contactKey: email, email, memberOf: ["all", fieldTag(w.ids.stage, w.stage(stage))], sortKey: `2026-11-01|${id}`, ...(companyId ? { companyId } : {}) });
  return id;
}

let firms: { meadow: string; harbour: string; birch: string; quiet: string; theirs: string };

beforeEach(async () => {
  __resetRateLimitState();
  grant.raiseKit = true;
  for (const k of ON) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T0 + 60_000));
  db = new FakeFirestore();
  nextOption = 0;
  w = await boardWorld(db, { ctx: admin });
  await field(F.stages, { op: "add", label: "Stages", type: "multi_select", options: ["Pre-seed", "Seed", "Series B"] });
  await field(F.sectors, { op: "add", label: "Sectors", type: "multi_select", options: ["Health", "SaaS", "Fintech", "Climate"] });
  await field(F.investments, { op: "add", label: "Total Number of Investments", type: "number" });
  await field(F.portfolio, { op: "add", label: "Recent Investments", type: "text", vizzyReads: true });
  await field(F.inbox, { op: "add", label: "Deals inbox", type: "email" });
  const [seed, seriesB, health, saas, fintech] = await Promise.all([opt(F.stages, "Seed"), opt(F.stages, "Series B"), opt(F.sectors, "Health"), opt(F.sectors, "SaaS"), opt(F.sectors, "Fintech")]);
  firms = {
    meadow: firm("ten_A", "meadowseed.test", "Meadow Seed Fund", { [F.stages]: [seed], [F.sectors]: [health, saas], [F.investments]: 448, [F.portfolio]: "Brightpath, Coastline. Ask Jo Example.", [F.inbox]: "deals@meadowseed.test" }, 2),
    harbour: firm("ten_A", "harbourhealth.test", "Harbour Health Ventures", { [F.stages]: [seed], [F.sectors]: [health], [F.investments]: 120 }),
    birch: firm("ten_A", "birch.test", "Birch Growth", { [F.stages]: [seriesB], [F.sectors]: [fintech], [F.investments]: 900 }),
    quiet: firm("ten_A", "quietfund.test", "Quiet Fund", {}),
    theirs: firm("ten_B", "theirs.test", "Their Fund", { [F.investments]: 5 }),
  };
  await investor("jo@meadowseed.test", "Jo", "research", firms.meadow);
  await investor("sam@meadowseed.test", "Sam", "contacted", firms.meadow);
  await investor("ada@harbourhealth.test", "Ada", "research", firms.harbour);
  await investor("ben@birch.test", "Ben", "passed", firms.birch);
  await investor("cy@nofirm.test", "Cy", "research", null);
  // Linked to a firm but not on the board: Quiet Fund is not one of the board's firms.
  db.seed("contacts", deterministicContactId("ten_A", "di@quietfund.test"), { tenantId: "ten_A", contactKey: "di@quietfund.test", email: "di@quietfund.test", firstName: "Di", companyId: firms.quiet, memberOf: ["all"], sortKey: "2026-11-01|x" });
  db.seed("raise_docs", "rd_aaaaaaaaaaaa", { tenantId: "ten_A", kind: "deck", title: "Acme seed deck", audience: "investor", stage: "seed", status: "draft", version: 2, slideCount: 12, talkSeconds: 300, updatedAt: "2026-12-01T10:00:00.000Z" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the switch and the grant", () => {
  it("needs the board, Vizzy on decks, Vizzy reading firms and Vizzy's list proposals", () => {
    expect(isRaiseShortlistEnabled()).toBe(true);
    for (const k of ["RAISE_SHORTLIST_ENABLED", "RAISE_PIPELINE_ENABLED", "VIZZY_RAISE_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED", "LISTS_VIZZY_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect(isRaiseShortlistEnabled(), k).toBe(false);
      vi.stubEnv(k, "true");
    }
  });

  it("is on for a brand only with the switch and the Raise kit", async () => {
    expect(await shortlistOnFor(ctx)).toBe(true);
    grant.raiseKit = false;
    expect(await shortlistOnFor(ctx)).toBe(false);
    grant.raiseKit = true;
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    expect(await shortlistOnFor(ctx)).toBe(false);
  });

  it("tells Vizzy 1 only with the Raise kit, empty otherwise, and nothing while Vizzy can't work on decks", async () => {
    expect(await raiseShortlistForVizzy(ctx, async () => true)).toBe("1");
    expect(await raiseShortlistForVizzy(ctx, async () => false)).toBe("");
    const granted = vi.fn(async () => true);
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    expect(await raiseShortlistForVizzy(ctx, granted)).toBe("");
    expect(granted).not.toHaveBeenCalled();
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await raiseShortlistForVizzy(ctx, granted)).toBeUndefined();
  });
});

describe("the fit read", () => {
  it("lists the board's firms with their values and stage counts, the round from the decks, and no person", async () => {
    const r = await readInvestorFit(ctx, {}, db);
    if (!r.ok || !r.setUp) throw new Error("not set up");
    expect(r.board).toBe("Investors");
    expect(r.round).toBe("Seed");
    expect(r.decks).toEqual([{ stage: "seed", round: "Seed" }]);
    expect(r.complete).toBe(true);
    // The most people still to contact first; Quiet Fund has no one on the board, Their Fund is another brand's.
    expect(r.firms.map((f) => f.name)).toEqual(["Meadow Seed Fund", "Harbour Health Ventures", "Birch Growth"]);
    expect(r.total).toBe(3);
    const meadow = r.firms.find((f) => f.companyId === firms.meadow)!;
    expect(meadow.board).toEqual({ toContact: 1, inPlay: 1, won: 0, passed: 0 });
    expect(meadow.people).toBe(2);
    expect(meadow.values).toEqual({ Stages: "Seed", Sectors: "Health, SaaS", "Total Number of Investments": "448", "Recent Investments": true });
    expect(r.fields.map((f) => f.label)).toEqual(["Stages", "Sectors", "Total Number of Investments", "Recent Investments"]);
    const json = JSON.stringify(r);
    for (const who of ["Jo", "Sam", "Ada", "Ben", "Cy", "@", "Brightpath", "deals"]) expect(json, who).not.toContain(who);
  });

  it("narrows by conditions on the firms' fields, and refuses a field Vizzy can't read", async () => {
    const r = await readInvestorFit(ctx, { where: [{ field: F.stages, any: ["Seed"] }, { field: F.sectors, any: ["Health"] }] }, db);
    if (!r.ok || !r.setUp) throw new Error("not set up");
    expect(r.firms.map((f) => f.name).sort()).toEqual(["Harbour Health Ventures", "Meadow Seed Fund"]);
    expect(r.total).toBe(2);
    expect(await readInvestorFit(ctx, { where: [{ field: F.inbox, set: true }] }, db)).toEqual({ ok: false, status: 400, error: "field_not_allowed", field: F.inbox });
  });

  it("counts everyone on the board once: at a firm read, with no firm or a firm that's gone, or not read", async () => {
    // Someone linked to a firm that has since gone.
    await investor("eve@gone.test", "Eve", "research", deterministicCompanyId("ten_A", "gone.test"));
    const r = await readInvestorFit(ctx, {}, db);
    if (!r.ok || !r.setUp) throw new Error("not set up");
    expect(r.people).toEqual({ onBoard: 6, atFirms: 4, noFirm: 2, notRead: 0 });
    const atFirms = r.firms.reduce((n, f) => n + f.board.toContact + f.board.inPlay + f.board.won + f.board.passed, 0);
    expect(atFirms).toBe(r.people.atFirms);
    expect(r.people.atFirms + r.people.noFirm + r.people.notRead).toBe(r.people.onBoard);
  });

  it("finds a firm wherever it would rank, so conditions reach every firm on the board", async () => {
    // More firms with people to contact than one answer holds, and the one asked for has none left to contact.
    for (let i = 0; i < FIT_LIMITS.answer + 5; i += 1) seededInvestor(i, "research", firm("ten_A", `busy${i}.test`, `Busy Fund ${i}`, {}));
    const climate = await opt(F.sectors, "Climate");
    const zed = firm("ten_A", "zed.test", "Zed Climate Capital", { [F.sectors]: [climate] });
    seededInvestor(999, "passed", zed);
    const all = await readInvestorFit(ctx, {}, db);
    if (!all.ok || !all.setUp) throw new Error("not set up");
    expect(all.firms).toHaveLength(FIT_LIMITS.answer);
    expect(all.total).toBe(FIT_LIMITS.answer + 5 + 4);
    expect(all.complete).toBe(true);
    const r = await readInvestorFit(ctx, { where: [{ field: F.sectors, any: ["Climate"] }] }, db);
    if (!r.ok || !r.setUp) throw new Error("not set up");
    expect(r.firms.map((f) => f.name)).toEqual(["Zed Climate Capital"]);
    expect(r.firms[0]!.board).toEqual({ toContact: 0, inPlay: 0, won: 0, passed: 1 });
  });

  it("says how many it didn't read only when the board has more firms than one read takes", async () => {
    for (let i = 0; i < COMPANY_SCAN + 2; i += 1) seededInvestor(i, "research", firm("ten_A", `many${i}.test`, `Many Fund ${i}`, {}));
    const r = await readInvestorFit(ctx, {}, db);
    if (!r.ok || !r.setUp) throw new Error("not set up");
    expect(r.complete).toBe(false);
    expect(r.firmsNotRead).toBe(COMPANY_SCAN + 2 + 3 - COMPANY_SCAN);
    expect(r.people.atFirms + r.people.noFirm + r.people.notRead).toBe(r.people.onBoard);
  });

  it("goes by what the brand saved that it is raising before its decks' round, on an investor board while that is on", async () => {
    findSwitches((k, v) => vi.stubEnv(k, v));
    const saved = async (to: FakeFirestore) => {
      to.seed("tenants", "ten_A", { tenantName: "Acme", rootDomain: "acme.test", status: "active", region: "us", allowedOrigins: [], billingTier: "mvp_free", ownerId: "u_admin", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });
      await setTenantRaiseBrief("ten_A", { round: "series_a", amount: 2_000_000, currency: "GBP", sectors: ["health"], country: "GB", stage: "running" }, "u_admin", to);
      return to;
    };
    await saved(db);
    const off = await fitAgentRead(ctx, null, { db });
    expect(off.body).toMatchObject({ round: "Seed", note: FIT_NOTE });
    expect(off.body).not.toHaveProperty("raising");
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect((await fitAgentRead(ctx, null, { db })).body).toMatchObject({ round: "Series A", raising: "Series A, £2,000,000 · Health · United Kingdom · up and running", note: FIT_NOTE + FIT_RAISING_NOTE });
    // Loans and grants are another raise, so nothing saved for investors is said of it.
    const funding = await saved(new FakeFirestore());
    await boardWorld(funding, { ctx: admin, kit: "funding" });
    expect(await readInvestorFit(ctx, {}, funding)).toMatchObject({ setUp: true, board: "Funding", round: null });
    expect(await readInvestorFit(ctx, {}, funding)).not.toHaveProperty("raising");
  });

  it("says when there is no board", async () => {
    const plain = new FakeFirestore();
    expect(await readInvestorFit(ctx, {}, plain)).toEqual({ ok: true, setUp: false });
  });

  it("never reads another brand's board or firms", async () => {
    expect(await readInvestorFit(other, {}, db)).toEqual({ ok: true, setUp: false });
  });
});

describe("Vizzy's route", () => {
  const req = (token?: string) => new Request("https://app.example.com/api/agent/raise/shortlist", { headers: token ? { "x-canvas-context": token } : {} });

  it("is unavailable while off, needs a token, and takes the brand from the token", async () => {
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    expect(await fitAgentGate(req(signCanvasContext(ctx)), { db })).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "true");
    const bad = await fitAgentGate(req("nope"), { db });
    expect(bad.ok ? 0 : bad.result.status).toBe(401);
    const good = await fitAgentGate(req(signCanvasContext(ctx)), { db });
    expect(good.ok && good.ctx.tenantId).toBe("ten_A");
  });

  it("needs the Raise kit, checks the input, and answers with a note and no person", async () => {
    grant.raiseKit = false;
    expect(await fitAgentRead(ctx, null, { db })).toEqual({ status: 403, body: { error: "not_included" } });
    grant.raiseKit = true;
    expect((await fitAgentRead(ctx, { bad: true }, { db })).status).toBe(400);
    const r = await fitAgentRead(ctx, null, { db });
    expect(r.status).toBe(200);
    const body = r.body as { firms: unknown[]; note: string; round: string };
    expect(body.firms).toHaveLength(3);
    expect(body.round).toBe("Seed");
    expect(body.note).toContain("Never who the people are");
    expect(body.note).toContain("`total`");
    expect(JSON.stringify(body)).not.toMatch(/Jo|Sam|@meadowseed/);
  });
});

async function shortlistList() {
  const r = await createList(admin, { template: "beta_testers", label: "Shortlist: seed, health", currency: "GBP", nowIso: new Date(T0).toISOString(), newId: () => "lst_shortlist001" }, db);
  if (!r.ok) throw new Error(r.error);
  return r.list;
}

describe("a shortlist card", () => {
  it("adds the people at the firms Vizzy named, counted now and found again at Add, named by firm only", async () => {
    await shortlistList();
    const r = await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow, firms.harbour, firms.theirs] } }, { db, nowMs: T0 });
    if (!r.ok || r.kind !== "add") throw new Error(JSON.stringify(r));
    expect(r.count).toBe(3);
    expect(r.sourceName).toBe(firmsLine(["Meadow Seed Fund", "Harbour Health Ventures"], 2));
    // Their Fund is another brand's: left out.
    expect((r.action.proposal as { source: unknown }).source).toEqual({ kind: "firms", companyIds: [firms.meadow, firms.harbour] });
    const items = await listReviewItems(ctx, db);
    expect(items.some((i) => i.detail === "People at Meadow Seed Fund and Harbour Health Ventures")).toBe(true);
    const card = await readAddCard(admin, r.action.id, { db, nowMs: T0 });
    expect(await addFromCard(admin, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 })).toEqual({ ok: true, added: 3, already: 0 });
  });

  it("names a firm with no name by its web address", async () => {
    await shortlistList();
    const unnamed = firm("ten_A", "noname.test", "", {});
    seededInvestor(1, "research", unnamed);
    const r = await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [unnamed] } }, { db, nowMs: T0 });
    expect(r.ok && r.kind === "add" && r.sourceName).toBe("People at noname.test");
  });

  it("is refused while off or without the Raise kit, and a card made before adds nobody", async () => {
    await shortlistList();
    const r = await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow] } }, { db, nowMs: T0 });
    if (!r.ok) throw new Error(r.error);
    const card = await readAddCard(admin, r.action.id, { db, nowMs: T0 });
    grant.raiseKit = false;
    expect(await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow] } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
    expect(await addFromCard(admin, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 })).toEqual({ ok: false, error: "source_not_found" });
    grant.raiseKit = true;
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    expect(await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow] } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
    expect(await addFromCard(admin, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 })).toEqual({ ok: false, error: "source_not_found" });
  });

  it("names no firm of another brand's, and takes only firm ids from Vizzy", async () => {
    await shortlistList();
    expect(await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.theirs] } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
    const bad = await authorListEntries({ ctx, input: { kind: "list_entries", action: "save_draft", list: "Shortlist: seed, health", source: { kind: "firms", firms: ["jo@meadowseed.test"] } }, made: null } as never, { db, nowMs: T0 });
    expect(bad.ok).toBe(false);
  });

  it("reads people firm by firm and stops once past the cap", async () => {
    const list = await shortlistList();
    seededInvestor(1, "research", firms.birch);
    seededInvestor(2, "research", firms.birch);
    const before = db.collectionCalls("contacts");
    const r = await resolveFirmPeople(ctx, list, [firms.meadow, firms.birch, firms.harbour], db, 2);
    expect(r).toEqual({ ok: true, ids: expect.any(Array), capped: true, name: null });
    expect(r.ok && r.ids).toHaveLength(2);
    // Meadow's two fill the cap and one of Birch's shows there are more: Harbour's people are never read.
    expect(db.collectionCalls("contacts") - before).toBe(2);
  });
});

describe("a new shortlist list", () => {
  it("fills in New list with one stage, and once saved makes the add card the save opens on the list", async () => {
    const d = await authorListDraft({ ctx, input: { kind: "list_draft", action: "save_draft", name: "Shortlist: seed, health", holds: "people", addFirms: [firms.meadow, firms.harbour] }, made: null } as never, { db, nowMs: T0 });
    if (!d.ok) throw new Error(JSON.stringify(d));
    expect(d.summary).toContain(SHORTLIST_WORDS.draftNote);
    const draft = await readListDraft(ctx, d.id, { db, nowMs: T0 });
    // One stage: progress stays on the board's Stage, never a second place tracking Contacted.
    expect(draft!.stages!.map((s) => s.label)).toEqual(["Shortlisted"]);
    expect(SHORTLIST_STAGES).toHaveLength(1);
    const list = await shortlistList();
    const saved = await closeListDraftWithShortlist(admin, d.id, list.key, { db, nowMs: T0 });
    expect(saved).toEqual({ closed: true, notice: SHORTLIST_WORDS.cardWaiting(3), cardId: expect.any(String) });
    // The card the save opens as the list's Add box: this list, its 3 people.
    const card = await readAddCard(admin, saved.cardId!, { db, nowMs: T0 });
    expect(card?.view).toMatchObject({ listId: list.key, count: 3 });
    // It waits in Review too, for an admin who closes the box.
    const items = await listReviewItems(ctx, db);
    expect(items.map((i) => i.title)).toContain("Add 3 people to Shortlist: seed, health at Invited");
  });

  it("answers the form's save with the card, so the form opens the new list on its Add box", async () => {
    const d = await draftList(ctx, { name: "Shortlist: seed, health", addFirms: [firms.meadow, firms.harbour] }, { db, nowMs: T0 });
    if (!d.ok) throw new Error(d.error);
    const draft = (await readListDraft(ctx, d.action.id, { db, nowMs: T0 }))!;
    const deps = { db, loadTenant: async () => null, now: () => new Date(T0) };
    const r = await createListRequest(admin, { template: "blank", name: draft.name!, object: "person", stages: draft.stages!, draftId: d.action.id }, deps);
    expect(r.status).toBe(200);
    const body = r.body as { list: { key: string }; message: string; addCard?: string };
    expect(body.message).toContain(SHORTLIST_WORDS.cardWaiting(3));
    const card = await readAddCard(admin, body.addCard!, { db, nowMs: T0 });
    expect(card?.view).toMatchObject({ listId: body.list.key, count: 3 });
    // A form with no firms answers with no card: the save opens the list as before.
    const plain = await draftList(ctx, { name: "Design partners" }, { db, nowMs: T0 });
    if (!plain.ok) throw new Error(plain.error);
    const r2 = await createListRequest(admin, { template: "blank", name: "Design partners", object: "person", draftId: plain.action.id }, deps);
    expect(r2.status).toBe(200);
    expect(r2.body).not.toHaveProperty("addCard");
    expect(r2.body).not.toHaveProperty("notice");
    // Firms with nobody left: no card, and the notice alone, for the form to show before it opens the list.
    const quiet = await draftList(ctx, { name: "Shortlist: quiet", addFirms: [firms.quiet] }, { db, nowMs: T0 });
    if (!quiet.ok) throw new Error(quiet.error);
    db.seed("contacts", deterministicContactId("ten_A", "di@quietfund.test"), { ...(db.raw("contacts", deterministicContactId("ten_A", "di@quietfund.test")) as object), memberOf: [] });
    const r3 = await createListRequest(admin, { template: "blank", name: "Shortlist: quiet", object: "person", draftId: quiet.action.id }, deps);
    expect(r3.status).toBe(200);
    expect(r3.body).toMatchObject({ notice: SHORTLIST_WORDS.notAdded });
    expect(r3.body).not.toHaveProperty("addCard");
  });

  it("keeps only firms that are the brand's, and refuses a list of none", async () => {
    const mixed = await draftList(ctx, { name: "Shortlist", addFirms: [firms.meadow, firms.theirs, deterministicCompanyId("ten_A", "gone.test")] }, { db, nowMs: T0 });
    expect(mixed.ok && (mixed.action.proposal as { then?: unknown }).then).toEqual({ firms: [firms.meadow] });
    expect(await draftList(ctx, { name: "Shortlist", addFirms: [firms.theirs] }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
  });

  it("tells the admin plainly when the card can't follow the save", async () => {
    const d = await draftList(ctx, { name: "Shortlist", addFirms: [firms.quiet] }, { db, nowMs: T0 });
    if (!d.ok) throw new Error(d.error);
    // Quiet Fund's one person has left Everyone since.
    db.seed("contacts", deterministicContactId("ten_A", "di@quietfund.test"), { ...(db.raw("contacts", deterministicContactId("ten_A", "di@quietfund.test")) as object), memberOf: [] });
    const list = await shortlistList();
    expect(await closeListDraftWithShortlist(admin, d.action.id, list.key, { db, nowMs: T0 })).toEqual({ closed: true, notice: SHORTLIST_WORDS.notAdded, cardId: null });
    const d2 = await draftList(ctx, { name: "Shortlist", addFirms: [firms.meadow] }, { db, nowMs: T0 });
    if (!d2.ok) throw new Error(d2.error);
    grant.raiseKit = false;
    expect(await closeListDraftWithShortlist(admin, d2.action.id, list.key, { db, nowMs: T0 })).toEqual({ closed: true, notice: SHORTLIST_WORDS.off, cardId: null });
  });

  it("keeps no firms while it is off, without the Raise kit, on a change to a list, or on a company list", async () => {
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    const off = await draftList(ctx, { name: "Shortlist", addFirms: [firms.meadow] }, { db, nowMs: T0 });
    expect(off.ok && (off.action.proposal as Record<string, unknown>).then).toBeUndefined();
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "true");
    grant.raiseKit = false;
    const ungranted = await draftList(ctx, { name: "Shortlist", addFirms: [firms.meadow] }, { db, nowMs: T0 });
    expect(ungranted.ok && (ungranted.action.proposal as Record<string, unknown>).then).toBeUndefined();
    grant.raiseKit = true;
    const companies = await draftList(ctx, { name: "Funds", holds: "companies", addFirms: [firms.meadow] }, { db, nowMs: T0 });
    expect(companies.ok && (companies.action.proposal as Record<string, unknown>).then).toBeUndefined();
    const list = await shortlistList();
    const change = await draftList(ctx, { listId: list.key, addFirms: [firms.meadow] }, { db, nowMs: T0 });
    expect(change.ok && (change.action.proposal as Record<string, unknown>).then).toBeUndefined();
  });
});

describe("the words", () => {
  it("keep house style", () => {
    for (const s of ALL_SHORTLIST_STRINGS) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
    expect(firmsLine(["Meadow Seed Fund", "Harbour Health"], 6)).toBe("People at Meadow Seed Fund, Harbour Health and 4 more firms");
    expect(firmsLine(["Meadow Seed Fund"], 1)).toBe("People at Meadow Seed Fund");
    expect(SHORTLIST_WORDS.cardWaiting(1)).toBe("1 person at the firms Vizzy shortlisted is ready to add.");
    expect(SHORTLIST_WORDS.cardWaiting(12)).toBe("12 people at the firms Vizzy shortlisted are ready to add.");
  });
});
