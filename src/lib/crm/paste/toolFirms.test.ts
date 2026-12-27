import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList } from "@/lib/audience/fieldList";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { AgentAction } from "@/lib/types/agentAction";
import type { Company } from "@/lib/types/company";
import { pastedLine } from "@/components/admin/crm/CompanyDetail";
import { addPasteBatch } from "./apply";
import { readPaste, readPasteBatch, readToolFirms, type PasteDeps, type ToolColumn, type ToolFirmRow } from "./batch";
import { pasteBatchItem } from "./review";
import { addField } from "./testing/world";

/**
 * Firms a connected tool found, as the card a paste makes (readToolFirms): the same fields, the same
 * questions about close ones and the same Add, with the source the server set. Made-up firms only.
 */

const SOURCE = "Fund Finder on 24 Dec 2026";
const STAGES = ["Pre-seed", "Seed", "Series A", "Growth"];
const COLUMNS: ToolColumn[] = [
  { header: "Firm" },
  { header: "Website" },
  { header: "Headquarters" },
  { header: "Invests at", kind: { type: "multi_select", options: STAGES } },
  { header: "Fund size" },
];
const firm = (name: string, domain: string, hq = "Germany", stages = "Seed, Series A", size = "€35M"): ToolFirmRow => ({ domain, cells: [name, `https://${domain}/`, hq, stages, size] });
const LARCH = firm("Larch Capital", "larch-capital.test");
const TEAL = firm("Teal Ventures", "teal-ventures.test", "France", "Pre-seed", "");

const world = () => {
  const db = new FakeFirestore();
  seedWorld(db);
  return db;
};
const deps = (db: FakeFirestore, at = T0): PasteDeps => ({ db, nowMs: at, fields: true, keepAll: true, meaning: false });
const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
const card = (db: FakeFirestore) => db.dump("agent_actions") as unknown as AgentAction[];

async function found(db: FakeFirestore, firms: ToolFirmRow[], over: { by?: "admin" | "vizzy"; at?: number; keepAll?: boolean } = {}) {
  const d = { ...deps(db, over.at), ...(over.keepAll === undefined ? {} : { keepAll: over.keepAll }) };
  const r = await readToolFirms(ctx, { source: SOURCE, columns: COLUMNS, firms, by: over.by ?? "admin" }, d);
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}

afterEach(() => vi.unstubAllEnvs());

describe("firms a tool found, as a card", () => {
  it("is the card a paste of the same rows makes, but for where it came from", async () => {
    const [a, b] = [world(), world()];
    const tool = await found(a, [LARCH, TEAL]);
    const tsv = [COLUMNS.map((c) => c.header), LARCH.cells, TEAL.cells].map((r) => r.join("\t")).join("\n");
    const pasted = await readPaste(ctx, { text: tsv, source: SOURCE, from: "box" }, deps(b));
    if (!pasted.ok || pasted.outcome !== "ready") throw new Error(JSON.stringify(pasted));
    const { tool: marked, id: _a, keep: ka, ...x } = tool.batch;
    const { id: _b, keep: kb, ...y } = pasted.batch;
    expect(marked).toBe(true);
    expect(x).toEqual(y);
    // The only column read otherwise is the one the tool gave a type for.
    const told = ka!.items.filter((i) => i.label === "Invests at");
    expect(told).toMatchObject([{ type: "multi_select", options: 4, kind: "new", ticked: true }]);
    expect(ka!.items.filter((i) => i.label !== "Invests at")).toEqual(kb!.items.filter((i) => i.label !== "Invests at"));
    expect(card(a)[0]).toMatchObject({ agent: "paste", basis: { from: "tool" }, proposal: { source: SOURCE } });
    expect(card(b)[0]).toMatchObject({ basis: { from: "box" } });
  });

  it("adds each firm to Companies, saying which tool found it and when, with its fields", async () => {
    const db = world();
    const r = await found(db, [LARCH, TEAL]);
    const added = await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, T0 + 1000));
    expect(added).toMatchObject({ ok: true, added: { people: 0, companies: 2 } });
    const larch = company(db, "larch-capital.test")!;
    expect(larch).toMatchObject({ name: "Larch Capital", addedBy: { via: "tool", source: SOURCE, kind: "member" } });
    expect(pastedLine(larch)).toBe(`Added from ${SOURCE}.`);
    const fields = (await readFieldList(ctx, "company", db)).items;
    const by = (label: string) => fields.find((f) => f.label === label)!;
    // Every stage the tool knows is an option from the start, so a later search never needs a second field.
    expect(by("Invests at").options!.map((o) => o.label)).toEqual(STAGES);
    expect(larch.fields).toMatchObject({ [by("Headquarters").key]: "Germany", [by("Fund size").key]: "€35M" });
    expect((larch.fields as Record<string, string[]>)[by("Invests at").key]).toHaveLength(2);
    expect(db.dump("ontology_events")).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "record.created", properties: expect.objectContaining({ via: "tool", source: SOURCE }) })]));
    expect(db.dump("contacts")).toHaveLength(world().dump("contacts").length);
  });

  it("two cards on one day: the second to be added counts the first's firms as there already", async () => {
    const db = world();
    const first = await found(db, [LARCH, TEAL]);
    const second = await found(db, [LARCH, TEAL, firm("Moss Partners", "moss-partners.test")], { at: T0 + 1000 });
    expect(await addPasteBatch(ctx, second.batch.id, second.batch.rev, deps(db, T0 + 2000))).toMatchObject({ ok: true, added: { companies: 3 } });
    expect(await addPasteBatch(ctx, first.batch.id, first.batch.rev, deps(db, T0 + 3000))).toMatchObject({ ok: true, added: { companies: 0 }, already: { companies: 2 } });
    const rows = (domain: string) => db.dump("ontology_events").filter((e) => e.kind === "record.created" && (e.subject as { id: string }).id === deterministicCompanyId(TENANT_ID, domain));
    expect(rows("larch-capital.test")).toHaveLength(1);
  });

  it("a firm a stopped add left without its row is finished, and counted as added", async () => {
    const db = world();
    const r = await found(db, [LARCH]);
    const at = new Date(T0 + 500).toISOString();
    db.seed("companies", deterministicCompanyId(TENANT_ID, "larch-capital.test"), { tenantId: TENANT_ID, domain: "larch-capital.test", name: "Larch Capital", addedBy: { kind: "member", id: "u_1", at, via: "tool", source: SOURCE }, createdAt: at, updatedAt: at });
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, T0 + 2000))).toMatchObject({ ok: true, added: { companies: 1 }, already: { companies: 0 } });
    expect(db.dump("ontology_events")).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "record.created", at })]));
  });

  it("a second search fills the same fields, with nothing new to make", async () => {
    const db = world();
    const first = await found(db, [LARCH]);
    await addPasteBatch(ctx, first.batch.id, first.batch.rev, deps(db, T0 + 1000));
    const second = await found(db, [firm("Moss Partners", "moss-partners.test", "Spain", "Growth", "€90M")], { at: T0 + 2000 });
    expect(second.batch.keep!.items.map((i) => [i.label, i.kind])).toEqual([
      ["Headquarters", "existing"],
      ["Invests at", "existing"],
      ["Fund size", "existing"],
    ]);
    expect(second.batch.keep!.budget.company.adds).toBe(0);
  });

  it("a close field the brand has is asked about, never made twice without a word", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_00000000stgs", "Stages", "number");
    const r = await found(db, [LARCH]);
    const stage = r.batch.keep!.items.find((i) => i.headers.includes("Invests at"))!;
    expect(stage).toMatchObject({ kind: "ask", fieldLabel: "Stages" });
  });

  it("leaves a firm already in Companies as it is, and says which row", async () => {
    const db = world();
    const first = await found(db, [LARCH]);
    await addPasteBatch(ctx, first.batch.id, first.batch.rev, deps(db, T0 + 1000));
    const before = company(db, "larch-capital.test");
    const again = await found(db, [firm("Larch, renamed", "larch-capital.test", "Italy", "Growth", "€1M"), TEAL], { at: T0 + 2000 });
    expect(again.batch.rows.map((r) => r.contact)).toEqual(["teal-ventures.test"]);
    expect(again.skipped).toEqual([{ row: 2, reason: "in_companies" }]);
    await addPasteBatch(ctx, again.batch.id, again.batch.rev, deps(db, T0 + 3000));
    expect(company(db, "larch-capital.test")).toEqual(before);
    const cards = card(db).length;
    expect(await readToolFirms(ctx, { source: SOURCE, columns: COLUMNS, firms: [LARCH], by: "admin" }, deps(db, T0 + 4000))).toMatchObject({ ok: true, outcome: "nothing_to_add", counts: { read: 1, already: 1 } });
    expect(card(db)).toHaveLength(cards);
  });

  it("drops a column none of the firms has a value for", async () => {
    const r = await found(world(), [TEAL]);
    expect(r.batch.columns.read.map((c) => c.header)).toEqual(["Firm", "Website", "Headquarters", "Invests at"]);
  });

  it("takes at most 50 firms, and never none", async () => {
    const many = Array.from({ length: 51 }, (_, i) => firm(`Fund ${i}`, `fund-${i}.test`));
    const db = world();
    const read = (firms: ToolFirmRow[]) => readToolFirms(ctx, { source: SOURCE, columns: COLUMNS, firms, by: "admin" }, deps(db));
    expect(await read(many)).toEqual({ ok: false, error: "too_many_rows" });
    expect(await read([])).toEqual({ ok: false, error: "empty" });
    expect(await read(many.slice(0, 50))).toMatchObject({ ok: true, outcome: "ready", batch: { counts: { companies: 50 } } });
  });

  it("proposed by Vizzy is Vizzy's card, and opens again from Review as the tool's", async () => {
    const db = world();
    const r = await found(db, [LARCH], { by: "vizzy" });
    expect(card(db)[0]).toMatchObject({ agent: "vizzy", basis: { from: "tool" } });
    expect(await readPasteBatch(ctx, r.batch.id, deps(db))).toMatchObject({ batch: { tool: true, source: SOURCE } });
    expect(pasteBatchItem(card(db)[0]!)).toMatchObject({ title: "Firms you found, ready to add", detail: `1 company. Where it's from: ${SOURCE}. It goes after 7 days.` });
  });

  it("without every column kept, fills only the fields the brand has", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_000000000fhq", "Headquarters", "text");
    const r = await found(db, [LARCH], { keepAll: false });
    expect(r.batch).toMatchObject({ tool: true, counts: { companies: 1 }, columns: { left: ["Invests at", "Fund size"] } });
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db, T0 + 1000), keepAll: false });
    expect(company(db, "larch-capital.test")).toMatchObject({ addedBy: { via: "tool", source: SOURCE }, fields: { fld_000000000fhq: "Germany" } });
  });

  it("a pasted list is still a pasted list", async () => {
    const db = world();
    const r = await readPaste(ctx, { text: "Firm\tWebsite\nLarch Capital\tlarch-capital.test", source: "A friend's sheet", from: "box" }, deps(db));
    if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
    expect(r.batch).not.toHaveProperty("tool");
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, T0 + 1000));
    expect(company(db, "larch-capital.test")).toMatchObject({ addedBy: { via: "paste", source: "A friend's sheet" } });
    expect(pasteBatchItem(card(db)[0]!)).toBeNull();
  });
});
