import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant";
import { signCanvasContext } from "@/lib/canvas/auth";
import { deterministicCompanyId, deterministicContactId } from "@/lib/crm/identifiers";
import { readFieldList, saveFieldListChange, type FieldListChange } from "@/lib/audience/fieldList";
import { dashesIn, aiTellsIn } from "@/lib/content/writingRules";
import { authorListDraft } from "@/lib/canvas/kinds/listDraft";
import { authorListEntries } from "@/lib/canvas/kinds/listEntries";
import { createList } from "@/lib/lists/definitions";
import { closeListDraft, draftList, readListDraft } from "@/lib/lists/drafts";
import { addFromCard, listReviewItems, proposeListEntries, readAddCard } from "@/lib/lists/proposals";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { fitAgentGate, fitAgentRead } from "./agentApi";
import { readInvestorFit } from "./fit";
import { isRaiseShortlistEnabled } from "./flags";
import { raiseShortlistForVizzy } from "./vizzy";
import { ALL_SHORTLIST_STRINGS, firmsLine } from "./words";

/**
 * Investors that fit (RAISE_SHORTLIST_ENABLED): Vizzy reads the board's firms with their fields and
 * the brand's round, never a person, and a shortlist is one card an admin adds, of the people at
 * the firms Vizzy named by id. Made-up firms and people at .test only.
 */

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

/** Someone on the board at a stage, linked to a firm. */
async function investor(email: string, first: string, stage: string, companyId: string | null) {
  const id = await w.add({ email, first, last: "Example", stage });
  if (companyId) db.seed("contacts", id, { ...(db.raw("contacts", id) as object), companyId });
  return id;
}

let firms: { meadow: string; harbour: string; birch: string; quiet: string; theirs: string };

beforeEach(async () => {
  __resetRateLimitState();
  for (const k of ON) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T0 + 60_000));
  db = new FakeFirestore();
  nextOption = 0;
  w = await boardWorld(db, { ctx: { ...ctx, source: "idtoken" } });
  await field(F.stages, { op: "add", label: "Stages", type: "multi_select", options: ["Pre-seed", "Seed", "Series B"] });
  await field(F.sectors, { op: "add", label: "Sectors", type: "multi_select", options: ["Health", "SaaS", "Fintech"] });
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

describe("the switch", () => {
  it("needs the board, Vizzy on decks, Vizzy reading firms and Vizzy's list proposals", () => {
    expect(isRaiseShortlistEnabled()).toBe(true);
    for (const k of ["RAISE_SHORTLIST_ENABLED", "RAISE_PIPELINE_ENABLED", "VIZZY_RAISE_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED", "LISTS_VIZZY_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect(isRaiseShortlistEnabled(), k).toBe(false);
      vi.stubEnv(k, "true");
    }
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
    expect(r.boardFirms).toBe(3);
    expect(r.noFirm).toBe(1);
    expect(r.complete).toBe(true);
    // The most people still to contact first; Quiet Fund has no one on the board, Their Fund is another brand's.
    expect(r.firms.map((f) => f.name)).toEqual(["Meadow Seed Fund", "Harbour Health Ventures", "Birch Growth"]);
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

  it("says when there is no board", async () => {
    const plain = new FakeFirestore();
    expect(await readInvestorFit(ctx, {}, plain)).toEqual({ ok: true, setUp: false });
  });

  it("never reads another brand's board or firms", async () => {
    const r = await readInvestorFit(other, {}, db);
    expect(r).toEqual({ ok: true, setUp: false });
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
    expect(await fitAgentRead(ctx, null, { db, granted: async () => false })).toEqual({ status: 403, body: { error: "not_included" } });
    expect((await fitAgentRead(ctx, { bad: true }, { db, granted: async () => true })).status).toBe(400);
    const r = await fitAgentRead(ctx, null, { db, granted: async () => true });
    expect(r.status).toBe(200);
    const body = r.body as { firms: unknown[]; note: string; round: string };
    expect(body.firms).toHaveLength(3);
    expect(body.round).toBe("Seed");
    expect(body.note).toContain("Never who the people are");
    expect(JSON.stringify(body)).not.toMatch(/Jo|Sam|@meadowseed/);
  });
});

async function shortlistList() {
  const r = await createList({ ...ctx, source: "idtoken" }, { template: "beta_testers", label: "Shortlist: seed, health", currency: "GBP", nowIso: new Date(T0).toISOString(), newId: () => "lst_shortlist001" }, db);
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
    const card = await readAddCard({ ...ctx, source: "idtoken" }, r.action.id, { db, nowMs: T0 });
    const added = await addFromCard({ ...ctx, source: "idtoken" }, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 });
    expect(added).toEqual({ ok: true, added: 3, already: 0 });
  });

  it("is refused while investors that fit is off, and adds nobody from a card made before it was turned off", async () => {
    await shortlistList();
    const r = await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow] } }, { db, nowMs: T0 });
    if (!r.ok) throw new Error(r.error);
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    expect(await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.meadow] } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
    const card = await readAddCard({ ...ctx, source: "idtoken" }, r.action.id, { db, nowMs: T0 });
    expect(await addFromCard({ ...ctx, source: "idtoken" }, r.action.id, card!.action.rev, { db, nowMs: T0 + 60_000 })).toEqual({ ok: false, error: "source_not_found" });
  });

  it("names no firm of another brand's, and takes only firm ids from Vizzy", async () => {
    await shortlistList();
    expect(await proposeListEntries(ctx, { list: "Shortlist: seed, health", source: { kind: "firms", firms: [firms.theirs] } }, { db, nowMs: T0 })).toEqual({ ok: false, error: "source_not_found" });
    const bad = await authorListEntries({ ctx, input: { kind: "list_entries", action: "save_draft", list: "Shortlist: seed, health", source: { kind: "firms", firms: ["jo@meadowseed.test"] } }, made: null } as never, { db, nowMs: T0 });
    expect(bad.ok).toBe(false);
  });
});

describe("a new shortlist list", () => {
  it("fills in New list with the shortlist's stages, and once saved puts the add card in Review", async () => {
    const d = await authorListDraft({ ctx, input: { kind: "list_draft", action: "save_draft", name: "Shortlist: seed, health", holds: "people", addFirms: [firms.meadow, firms.harbour] }, made: null } as never, { db, nowMs: T0 });
    if (!d.ok) throw new Error(JSON.stringify(d));
    expect(d.summary).toContain("a card to add the people at the firms Vizzy shortlisted waits in Review");
    const draft = await readListDraft(ctx, d.id, { db, nowMs: T0 });
    expect(draft!.stages!.map((s) => s.label)).toEqual(["Shortlisted", "Contacted", "Talking", "Not now"]);
    // The admin saves the form.
    const list = await shortlistList();
    expect(await closeListDraft({ ...ctx, source: "idtoken" }, d.id, list.key, { db, nowMs: T0 })).toBe(true);
    const items = await listReviewItems(ctx, db);
    expect(items.map((i) => i.title)).toContain("Add 3 people to Shortlist: seed, health at Invited");
  });

  it("keeps no firms while it is off, on a change to a list, or on a company list", async () => {
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "false");
    const off = await draftList(ctx, { name: "Shortlist", addFirms: [firms.meadow] }, { db, nowMs: T0 });
    expect(off.ok && (off.action.proposal as Record<string, unknown>).then).toBeUndefined();
    vi.stubEnv("RAISE_SHORTLIST_ENABLED", "true");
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
  });
});
