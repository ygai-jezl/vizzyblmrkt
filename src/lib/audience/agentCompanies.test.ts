import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant";
import { signCanvasContext } from "@/lib/canvas/auth";
import { deterministicCompanyId, deterministicContactId } from "@/lib/crm/identifiers";
import { readFieldList, saveFieldListChange, type FieldListChange } from "./fieldList";
import { agentCompany, agentCompanyFieldList, agentCompanyFilter, COMPANY_SCAN, vizzyCompanyFieldsAgentGate } from "./agentCompanies";

/**
 * Vizzy reads Companies fields (VIZZY_COMPANY_FIELDS_ENABLED): the same types as People, one
 * company by name or web address, and companies matching conditions. Never a person's details,
 * and never email, phone, link, team member or unticked text values. Made-up firms only.
 */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u_admin", role: "admin" };
const other: TenantContext = { ...ctx, tenantId: "ten_B" };
const by = { type: "member", id: "u_admin" } as const;

const F = {
  stages: "fld_cccccccccc01",
  sector: "fld_cccccccccc02",
  status: "fld_cccccccccc03",
  lead: "fld_cccccccccc04",
  investments: "fld_cccccccccc05",
  cheque: "fld_cccccccccc06",
  founded: "fld_cccccccccc07",
  thesis: "fld_cccccccccc08",
  notes: "fld_cccccccccc09",
  site: "fld_cccccccccc10",
  inbox: "fld_cccccccccc11",
  phone: "fld_cccccccccc12",
  owner: "fld_cccccccccc13",
};
let nextOption = 0;
const optionId = () => `opt_c${String(nextOption++).padStart(7, "0")}`;

let db: FakeFirestore;

async function add(id: string, change: FieldListChange, as: TenantContext = ctx) {
  const { rev } = await readFieldList(as, "company", db);
  const r = await saveFieldListChange(as, "company", { baseRev: rev, change, by, newFieldId: () => id, newOptionId: optionId, companyText: true }, db);
  if (!r.ok) throw new Error(r.error);
}
const opt = async (field: string, label: string) => (await readFieldList(ctx, "company", db)).items.find((f) => f.key === field)!.options!.find((o) => o.label === label)!.id;

function company(tenantId: string, domain: string, name: string, fields: Record<string, unknown>, contactCount = 0) {
  const id = deterministicCompanyId(tenantId, domain);
  db.seed("companies", id, { tenantId, domain, name, enrichmentStatus: "manual", contactCount, searchTokens: [name.toLowerCase().replace(/[^a-z0-9.@-]+/g, ""), ...name.toLowerCase().split(/[^a-z0-9]+/), domain], fields, updatedAt: "2026-12-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" });
  return id;
}

const req = (token?: string) => new Request("https://app.example.com/api/agent/audience/companies?q=x", { headers: token ? { "x-canvas-context": token } : {} });

beforeEach(async () => {
  __resetRateLimitState();
  for (const k of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "AUDIENCE_VIZZY_FIELDS_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
  db = new FakeFirestore();
  nextOption = 0;
  await add(F.stages, { op: "add", label: "Invests at", type: "multi_select", options: ["Pre-seed", "Seed", "Series A"] });
  await add(F.sector, { op: "add", label: "Sector", type: "select", options: ["Fintech", "Health", "Climate"] });
  await add(F.status, { op: "add", label: "Status", type: "status", options: ["To contact", "In talks"] });
  await add(F.lead, { op: "add", label: "Leads rounds", type: "checkbox" });
  await add(F.investments, { op: "add", label: "Investments", type: "number" });
  await add(F.cheque, { op: "add", label: "Cheque size", type: "currency", currency: "USD" });
  await add(F.founded, { op: "add", label: "Founded", type: "date" });
  await add(F.thesis, { op: "add", label: "Thesis", type: "text", vizzyReads: true });
  await add(F.notes, { op: "add", label: "Notes", type: "text" });
  await add(F.site, { op: "add", label: "LinkedIn page", type: "link" });
  await add(F.inbox, { op: "add", label: "Deals inbox", type: "email" });
  await add(F.phone, { op: "add", label: "Office phone", type: "phone" });
  await add(F.owner, { op: "add", label: "Owner", type: "team_member" });
  const [seed, seriesA, preSeed, fintech, health, inTalks] = await Promise.all([opt(F.stages, "Seed"), opt(F.stages, "Series A"), opt(F.stages, "Pre-seed"), opt(F.sector, "Fintech"), opt(F.sector, "Health"), opt(F.status, "In talks")]);
  company("ten_A", "meadowseed.test", "Meadow Seed Fund", {
    [F.stages]: [seed, seriesA],
    [F.sector]: fintech,
    [F.status]: inTalks,
    [F.lead]: true,
    [F.investments]: 212,
    [F.cheque]: 50000000,
    [F.founded]: "2015-03-01",
    [F.thesis]: `Backs payments teams. Write to deals@meadowseed.test. ${"x".repeat(600)}`,
    [F.notes]: "Met Jo Example at the summit",
    [F.site]: "https://www.linkedin.com/company/meadow-seed",
    [F.inbox]: "deals@meadowseed.test",
    [F.phone]: "+44 20 7946 0000",
    [F.owner]: "u_admin",
  }, 3);
  company("ten_A", "oaklane.test", "Oak Lane Capital", { [F.stages]: [preSeed, seed], [F.sector]: fintech, [F.investments]: 48, [F.founded]: "2020-06-15" });
  company("ten_A", "birch.test", "Birch Ventures", { [F.stages]: [seriesA], [F.sector]: health, [F.investments]: 300 });
  company("ten_A", "oakhill.test", "Oak Hill Partners", {});
  company("ten_B", "meadowseed.test", "Meadow Seed Fund", { [F.sector]: fintech });
  db.seed("contacts", deterministicContactId("ten_A", "jo@meadowseed.test"), { tenantId: "ten_A", contactKey: "jo@meadowseed.test", email: "jo@meadowseed.test", firstName: "Jo", lastName: "Example", companyId: deterministicCompanyId("ten_A", "meadowseed.test"), memberOf: ["all"] });
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate on Vizzy's company routes", () => {
  it("answers unavailable while off, needs the signing key and a token, and takes the brand from the token", () => {
    const token = signCanvasContext(ctx);
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "false");
    expect(vizzyCompanyFieldsAgentGate(req(token))).toMatchObject({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_VIZZY_FIELDS_ENABLED", "false");
    expect(vizzyCompanyFieldsAgentGate(req(token))).toMatchObject({ ok: false, result: { status: 503 } });
    vi.stubEnv("AUDIENCE_VIZZY_FIELDS_ENABLED", "true");
    expect(vizzyCompanyFieldsAgentGate(req())).toMatchObject({ ok: false, result: { status: 401 } });
    expect(vizzyCompanyFieldsAgentGate(req("forged.token"))).toMatchObject({ ok: false, result: { status: 401 } });
    expect(vizzyCompanyFieldsAgentGate(req(token))).toMatchObject({ ok: true, ctx: { tenantId: "ten_A" } });
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "");
    expect(vizzyCompanyFieldsAgentGate(req(token))).toMatchObject({ ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } });
  });
});

describe("the Companies fields Vizzy reads", () => {
  it("are the seven types, and ticked text only while text fields are on; never link, email, phone, team member or unticked text", async () => {
    const without = (await agentCompanyFieldList(ctx, db)).body as { fields: Array<{ id: string }> };
    expect(without.fields.map((f) => f.id)).toEqual([F.stages, F.sector, F.status, F.lead, F.investments, F.cheque, F.founded]);
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    const withText = (await agentCompanyFieldList(ctx, db)).body as { fields: Array<{ id: string }>; note: string };
    expect(withText.fields.map((f) => f.id)).toEqual([F.stages, F.sector, F.status, F.lead, F.investments, F.cheque, F.founded, F.thesis]);
    expect(withText.note).toContain('"has" options a multi select holds all of');
  });
});

describe("one company", () => {
  it("is found by web address, by name and by id, with its readable values and how many people are linked", async () => {
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    const id = deterministicCompanyId("ten_A", "meadowseed.test");
    for (const q of [{ q: "https://www.meadowseed.test/about" }, { q: "meadow seed fund" }, { companyId: id }]) {
      const r = await agentCompany(ctx, q, db);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ status: "found", companyId: id, name: "Meadow Seed Fund", domain: "meadowseed.test", people: 1 });
    }
    const body = (await agentCompany(ctx, { q: "meadowseed.test" }, db)).body as { fields: Array<{ id: string; text: string | null; cut?: boolean }> };
    const byId = Object.fromEntries(body.fields.map((f) => [f.id, f]));
    expect(byId[F.stages]!.text).toBe("Seed, Series A");
    expect(byId[F.lead]!.text).toBe("Yes");
    expect(byId[F.founded]!.text).toBe("2015-03-01");
    // Ticked text: any address out, then cut at 500 characters.
    expect(byId[F.thesis]!.text).toContain("Write to [email].");
    expect(byId[F.thesis]!.text!.length).toBe(500);
    expect(byId[F.thesis]!.cut).toBe(true);
    // Never a link, an address, a phone, a team member or unticked text, nor anyone's name.
    const json = JSON.stringify(body);
    for (const never of ["linkedin.com", "deals@meadowseed.test", "7946", "u_admin", "Jo Example", "jo@meadowseed.test", "summit"]) expect(json).not.toContain(never);
    for (const id of [F.notes, F.site, F.inbox, F.phone, F.owner]) expect(byId[id]).toBeUndefined();
  });

  it("lists the companies a shared word names, for Vizzy to ask which", async () => {
    const r = await agentCompany(ctx, { q: "oak" }, db);
    expect(r.body).toMatchObject({ status: "several", more: false });
    expect((r.body as { companies: Array<{ name: string }> }).companies.map((c) => c.name).sort()).toEqual(["Oak Hill Partners", "Oak Lane Capital"]);
    expect(JSON.stringify(r.body)).not.toContain("fields");
  });

  it("answers a company with no readable values with every readable field empty", async () => {
    const r = await agentCompany(ctx, { q: "oakhill.test" }, db);
    const fields = (r.body as { fields: Array<{ value: unknown; text: unknown }> }).fields;
    expect(fields).toHaveLength(7);
    expect(fields.every((f) => f.value === null && f.text === null)).toBe(true);
  });

  it("never finds another brand's company, by address, name or id", async () => {
    const theirs = deterministicCompanyId("ten_B", "meadowseed.test");
    expect((await agentCompany(ctx, { companyId: theirs }, db)).status).toBe(404);
    db.seed("companies", deterministicCompanyId("ten_B", "only-theirs.test"), { tenantId: "ten_B", domain: "only-theirs.test", name: "Only Theirs", enrichmentStatus: "manual", contactCount: 0, searchTokens: ["onlytheirs", "only", "theirs", "only-theirs.test"], fields: {}, updatedAt: "2026-12-01T10:00:00.000Z" });
    expect((await agentCompany(ctx, { q: "only-theirs.test" }, db)).status).toBe(404);
    expect((await agentCompany(ctx, { q: "Only Theirs" }, db)).status).toBe(404);
    expect((await agentCompany(other, { q: "Oak Lane Capital" }, db)).status).toBe(404);
  });

  it("asks for a name and says when nobody matches", async () => {
    expect((await agentCompany(ctx, {}, db)).status).toBe(400);
    expect((await agentCompany(ctx, { q: "Nowhere Partners" }, db)).body).toEqual({ error: "company_not_found" });
  });
});

describe("companies that match", () => {
  const names = (r: { body: unknown }) => (r.body as { companies: Array<{ name: string }> }).companies.map((c) => c.name);

  it("finds firms that invest at Seed in Fintech, by option label or id", async () => {
    const r = await agentCompanyFilter(ctx, { where: [{ field: F.stages, has: ["seed"] }, { field: F.sector, is: "FinTech" }] }, db);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 2, scanned: 4, complete: true });
    expect(names(r)).toEqual(["Meadow Seed Fund", "Oak Lane Capital"]);
    expect((r.body as { companies: Array<{ values: Record<string, string> }> }).companies[0]!.values).toEqual({ "Invests at": "Seed, Series A", Sector: "Fintech" });
    const seed = await opt(F.stages, "Seed");
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.stages, has: [seed] }] }, db))).toEqual(["Meadow Seed Fund", "Oak Lane Capital"]);
  });

  it("holds every option with has, any of them with any, and one of a list with is", async () => {
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.stages, has: ["Seed", "Series A"] }] }, db))).toEqual(["Meadow Seed Fund"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.stages, any: ["Pre-seed", "Series A"] }] }, db))).toEqual(["Birch Ventures", "Meadow Seed Fund", "Oak Lane Capital"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: ["Health", "Climate"] }] }, db))).toEqual(["Birch Ventures"]);
  });

  it("filters numbers, amounts, days, boxes and whether a field is set", async () => {
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.investments, min: 50, max: 300 }] }, db))).toEqual(["Birch Ventures", "Meadow Seed Fund"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.cheque, min: 10000000 }] }, db))).toEqual(["Meadow Seed Fund"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.founded, min: "2016-01-01" }] }, db))).toEqual(["Oak Lane Capital"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.lead, is: false }] }, db))).toEqual(["Birch Ventures", "Oak Hill Partners", "Oak Lane Capital"]);
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.sector, set: false }] }, db))).toEqual(["Oak Hill Partners"]);
  });

  it("refuses fields Vizzy can't read, tests that don't fit the type, and options that aren't there", async () => {
    for (const field of [F.site, F.inbox, F.phone, F.owner, F.notes, F.thesis]) {
      expect((await agentCompanyFilter(ctx, { where: [{ field, set: true }] }, db)).body).toMatchObject({ error: "field_not_allowed" });
    }
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.thesis, set: true }] }, db)).status).toBe(200);
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.thesis, is: "payments" }] }, db)).body).toMatchObject({ error: "invalid_condition" });
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, has: ["Fintech"] }] }, db)).body).toMatchObject({ error: "invalid_condition" });
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.investments, min: "2020-01-01" }] }, db)).body).toMatchObject({ error: "invalid_condition" });
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Robotics" }] }, db)).body).toMatchObject({ error: "unknown_option" });
    expect((await agentCompanyFilter(ctx, { where: [] }, db)).status).toBe(400);
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector }] }, db)).body).toMatchObject({ error: "invalid_condition" });
  });

  it("answers at most the limit, counts every match, and says when it read only the first companies", async () => {
    const fintech = await opt(F.sector, "Fintech");
    for (let i = 0; i < 60; i++) company("ten_A", `fund${i}.test`, `Fund ${String(i).padStart(2, "0")}`, { [F.sector]: fintech });
    const r = await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Fintech" }], limit: 50 }, db);
    expect(r.body).toMatchObject({ total: 62, complete: true });
    expect(names(r)).toHaveLength(50);
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Fintech" }] }, db)).body).toMatchObject({ total: 62 });
    expect(names(await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Fintech" }] }, db))).toHaveLength(20);
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Fintech" }], limit: 51 }, db)).status).toBe(400);
    for (let i = 60; i < COMPANY_SCAN; i++) company("ten_A", `fund${i}.test`, `Fund ${i}`, {});
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, set: true }] }, db)).body).toMatchObject({ scanned: COMPANY_SCAN, complete: false });
  });

  it("reads only this brand's companies", async () => {
    const r = await agentCompanyFilter(other, { where: [{ field: F.sector, set: true }] }, db);
    // Another brand has none of these fields, so nothing it asks for is a field it can read.
    expect(r.body).toMatchObject({ error: "field_not_allowed" });
    const theirs = await agentCompanyFilter(ctx, { where: [{ field: F.sector, is: "Fintech" }] }, db);
    expect(JSON.stringify(theirs.body)).not.toContain(deterministicCompanyId("ten_B", "meadowseed.test"));
  });
});

describe("the final review of company reads", () => {
  it("takes the linked people's names, phone numbers and addresses out of a firm's text", async () => {
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    const id = deterministicCompanyId("ten_A", "meadowseed.test");
    const raw = (db.raw("companies", id) as { fields: Record<string, unknown> }).fields;
    db.seed("companies", id, { ...(db.raw("companies", id) as object), fields: { ...raw, [F.thesis]: "Ask Jo Example on +44 20 7946 0123 or jo＠meadowseed.test, or JO@MEADOWSEED.TEST" } });
    const r = await agentCompany(ctx, { companyId: id }, db);
    const thesis = (r.body as { fields: Array<{ id: string; text: string }> }).fields.find((f) => f.id === F.thesis)!.text;
    expect(thesis).toBe("Ask [name] [name] on [phone] or [email], or [email]");
  });

  it("never sends a text field's text from a filter, only whether it is set", async () => {
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    const r = await agentCompanyFilter(ctx, { where: [{ field: F.thesis, set: true }] }, db);
    expect((r.body as { companies: Array<{ values: Record<string, unknown> }> }).companies).toEqual([expect.objectContaining({ name: "Meadow Seed Fund", values: { Thesis: true } })]);
    expect(JSON.stringify(r.body)).not.toContain("payments");
  });

  it("reads exactly 1,000 companies as complete", async () => {
    for (let i = 0; i < COMPANY_SCAN - 4; i++) company("ten_A", `fund${i}.test`, `Fund ${i}`, {});
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, set: false }] }, db)).body).toMatchObject({ scanned: COMPANY_SCAN, complete: true });
    company("ten_A", "one-more.test", "One More", {});
    expect((await agentCompanyFilter(ctx, { where: [{ field: F.sector, set: false }] }, db)).body).toMatchObject({ scanned: COMPANY_SCAN, complete: false });
  });

  it("finds nobody for an id that isn't one of ours, rather than asking for a name", async () => {
    expect(await agentCompany(ctx, { companyId: "co_not-an-id" }, db)).toEqual({ status: 404, body: { error: "company_not_found" } });
  });
});

