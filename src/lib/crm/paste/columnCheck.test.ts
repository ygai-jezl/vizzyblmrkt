import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import { addPasteBatch } from "./apply";
import { columnCheckOn, readPaste, type PasteDeps } from "./batch";
import { isPasteColumnCheckEnabled } from "./flags";
import { planColumns } from "./keep";
import type { KeepChoices } from "./keepApply";
import { parseSheet, PASTE_LIMITS } from "./parse";
import { addField } from "./testing/world";
import { ALL_PASTE_STRINGS, peopleFieldWords, unnamedColumnWords, widerWords } from "./words";

/**
 * Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED). The sheet is shaped like a real
 * investor list with one name missing from its header: 15 names over 16 columns, so every name
 * from the counts on sits one column to the left of its values. Made-up firms and people only.
 */

const HEADER =
  "First Name,Last Name,Title,Company Name,Personal Linkedin URL,Website,Company Linkedin URL,Investor City,Investor State,Investor's Country,Fund HQ,Total Number of Investments,Recent Investments,Stages,Sectors";
const ROWS = [
  'Jo,Example,General Partner,Meadow Seed Fund,https://www.linkedin.com/in/jo-example,https://meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,United States,155,448,"Acme Health, Globex","Seed, Series A","SaaS, Software"',
  'Kim,Sample,Partner,Oak Lane Capital,https://www.linkedin.com/in/kim-sample,https://oaklane.test,https://www.linkedin.com/company/oak-lane,London,,United Kingdom,United Kingdom,48,120,"Dovetail, Ember","Pre-seed, Seed","Fintech, SaaS"',
  'Ann,Demo,Partner,Birch Ventures,https://www.linkedin.com/in/ann-demo,https://birch.test,https://www.linkedin.com/company/birch,New York,NY,United States,United States,300,910,"Hops, Ivy","Seed, Series A","Health, SaaS"',
  'Bo,Demo,Principal,Elm Partners,https://www.linkedin.com/in/bo-demo,https://elm.test,https://www.linkedin.com/company/elm,Boston,MA,United States,United States,75,210,"Jade, Kite","Series A","Fintech, Health"',
];
const SHIFTED = [HEADER, ...ROWS].join("\n");

const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as (Company & { fields?: Record<string, unknown> }) | undefined;
const personByLinkedIn = (db: FakeFirestore, handle: string) =>
  (db.dump("contacts") as unknown as Array<Contact & { fields?: Record<string, unknown> }>).find((c) => (c.linkedin ?? "").includes(handle));

function deps(db: FakeFirestore, extra: Partial<PasteDeps> = {}): PasteDeps {
  return { db, nowMs: T0, fields: true, keepAll: true, meaning: false, ...extra };
}

async function read(db: FakeFirestore, check: boolean, text = SHIFTED) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, deps(db, { columnCheck: check }));
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}

const world = () => {
  const db = new FakeFirestore();
  seedWorld(db);
  return db;
};

afterEach(() => vi.unstubAllEnvs());

describe("reading rows wider than the header", () => {
  it("keeps the cells past the last name under a blank name, and says how wide the rows are", () => {
    const wide = parseSheet(SHIFTED, { wide: true });
    if (!wide.ok) throw new Error(wide.error);
    expect(wide.sheet.header).toHaveLength(16);
    expect(wide.sheet.header[15]).toBe("");
    expect(wide.sheet.wider).toEqual({ names: 15, cells: 16 });
    expect(wide.sheet.rows[0]!.cells[15]).toBe("SaaS, Software");
  });

  it("drops them as before when read the old way", () => {
    const old = parseSheet(SHIFTED);
    if (!old.ok) throw new Error(old.error);
    expect(old.sheet.header).toHaveLength(15);
    expect(old.sheet.rows[0]!.cells).toHaveLength(15);
    expect(old.sheet.wider).toBeUndefined();
  });

  it("never counts empty cells at the end of a row, and stops at the column cap", () => {
    const trailing = parseSheet("Email,Name\nada@example.test,Ada,,\n", { wide: true });
    if (!trailing.ok) throw new Error(trailing.error);
    expect(trailing.sheet.wider).toBeUndefined();
    expect(trailing.sheet.header).toEqual(["Email", "Name"]);
    const many = parseSheet(`Email\nada@example.test${",x".repeat(60)}\n`, { wide: true });
    if (!many.ok) throw new Error(many.error);
    expect(many.sheet.header).toHaveLength(PASTE_LIMITS.columns);
    expect(many.sheet.wider).toEqual({ names: 1, cells: 61 });
  });
});

describe("the card shows what goes where", () => {
  it("names the column with no name, with an example, and warns that a name is missing", async () => {
    const r = await read(world(), true);
    const keep = r.batch.keep!;
    expect(keep.wider).toEqual({ names: 15, cells: 16 });
    expect(keep.unnamed).toEqual([{ column: 16, example: "SaaS, Software" }]);
    expect(unnamedColumnWords(16)).toBe("Column 16 (no name)");
    expect(widerWords(16, 15, [16])).toBe(
      "Your rows have 16 cells, but the header has 15 names. If an example sits under the wrong name, a name is missing in your sheet: add it and paste again. Column 16 is left out until you name it.",
    );
    // Under each name, the value that sits there: the shift is plain to see.
    const stages = keep.items.find((i) => i.headers.includes("Stages"))!;
    expect(stages.example).toBe("Acme Health, Globex");
  });

  it("shows the firm's name and web address with an example, and never a person's details", async () => {
    const r = await read(world(), true);
    const by = (h: string) => r.batch.columns.read.find((c) => c.header === h);
    expect(by("Company Name")?.example).toBe("Meadow Seed Fund");
    expect(by("Website")?.example).toBe("https://meadowseed.test");
    expect(by("First Name")?.example).toBeUndefined();
    expect(by("Last Name")?.example).toBeUndefined();
    expect(by("Personal Linkedin URL")?.example).toBeUndefined();
  });

  it("with the switch off, reads the card exactly as before", async () => {
    const off = await read(world(), false);
    expect(off.batch.keep!.wider).toBeUndefined();
    expect(off.batch.keep!.unnamed).toBeUndefined();
    expect(off.batch.columns.read.every((c) => c.example === undefined)).toBe(true);
    expect(off.batch.keep!.items.some((i) => i.fieldObject)).toBe(false);
    // Same plan as a paste with nothing said, the switch unset.
    const unset = await readPaste(ctx, { text: SHIFTED, source: "A test list", from: "box" }, deps(world()));
    if (!unset.ok || unset.outcome !== "ready") throw new Error("not ready");
    expect(unset.batch.keep!.items).toEqual(off.batch.keep!.items);
    expect(unset.batch.columns).toEqual(off.batch.columns);
  });

  it("is on only on a keep-all paste with the switch exactly true", () => {
    vi.stubEnv("PASTE_COLUMN_CHECK_ENABLED", "yes");
    expect(columnCheckOn({ keepAll: true, fields: true })).toBe(false);
    vi.stubEnv("PASTE_COLUMN_CHECK_ENABLED", "true");
    expect(columnCheckOn({ keepAll: true, fields: true })).toBe(true);
    expect(columnCheckOn({ keepAll: false, fields: true })).toBe(false);
    expect(columnCheckOn({ keepAll: true, fields: false })).toBe(false);
    // The help's switch needs Paste a list itself, which is off here.
    expect(isPasteColumnCheckEnabled()).toBe(false);
  });
});

describe("a firm's column you already have on People", () => {
  const TNOI = "fld_00000000tnoi";

  async function seeded() {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    return db;
  }

  it("is asked, starting at the firm", async () => {
    const r = await read(await seeded(), true);
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    expect(it).toMatchObject({ object: "company", kind: "ask", fieldObject: "person", fieldLabel: "Total Number of Investments", defaultUse: "new", label: "Investments made" });
    expect(peopleFieldWords(it.fieldLabel!)).toBe("In your People field Total Number of Investments, on each person at the firm");
  });

  it("goes on the firm by default, and leaves the People field alone", async () => {
    const db = await seeded();
    const r = await read(db, true);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 60_000 });
    expect(add.ok).toBe(true);
    const firmList = await readFieldList(ctx, "company", db);
    const made = firmList.items.find((f) => f.label === "Investments made")!;
    expect(company(db, "meadowseed.test")?.fields?.[made.key]).toBe(155);
    expect(personByLinkedIn(db, "jo-example")?.fields?.[TNOI]).toBeUndefined();
  });

  it("goes on each person at the firm when the People field is chosen, and makes no firm field", async () => {
    const db = await seeded();
    const r = await read(db, true);
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    const choices: KeepChoices = { [it.id]: { use: "existing" } };
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 60_000, choices });
    expect(add.ok).toBe(true);
    expect(personByLinkedIn(db, "jo-example")?.fields?.[TNOI]).toBe(155);
    expect(personByLinkedIn(db, "kim-sample")?.fields?.[TNOI]).toBe(48);
    const firmList = await readFieldList(ctx, "company", db);
    expect(firmList.items.some((f) => f.label === "Investments made")).toBe(false);
  });

  it("with the switch off, makes the firm's field without asking, as before", async () => {
    const r = await read(await seeded(), false);
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    expect(it).toMatchObject({ object: "company", kind: "new" });
    expect(it.fieldObject).toBeUndefined();
  });

  it("never offers the board's own fields", () => {
    const sheet = parseSheet(["Email,Website,Firm", "ada@example.test,https://meadowseed.test,Meadow Seed Fund"].join("\n"));
    if (!sheet.ok) throw new Error(sheet.error);
    const firm = { key: "fld_00000000firm", label: "Firm", type: "text", object: "person", preset: "raise.firm", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: null } as const;
    const plan = planColumns(sheet.sheet, { person: [firm as never], company: [] }, { check: true });
    expect(plan.items.some((i) => i.fieldObject === "person")).toBe(false);
  });
});

describe("a person's place and a People field named for a firm", () => {
  const FHQ = "fld_000000000fhq";

  it("asks before City, State and Country fill Fund HQ, starting at a new Location", async () => {
    const db = world();
    await addField(ctx, db, "person", FHQ, "Fund HQ", "text");
    const on = await read(db, true);
    const loc = on.batch.keep!.items.find((i) => i.headers.includes("Investor City"))!;
    expect(loc).toMatchObject({ object: "person", kind: "ask", fieldLabel: "Fund HQ", defaultUse: "new", label: "Location" });
  });

  it("with the switch off, fills Fund HQ as before", async () => {
    const db = world();
    await addField(ctx, db, "person", FHQ, "Fund HQ", "text");
    const off = await read(db, false);
    const loc = off.batch.keep!.items.find((i) => i.headers.includes("Investor City"))!;
    expect(loc).toMatchObject({ object: "person", kind: "existing", fieldLabel: "Fund HQ" });
  });
});

describe("a field taken out of use", () => {
  it("never blocks a new field of the same name, which the paste then fills", async () => {
    const db = world();
    const OLD = "fld_0000000osect";
    await addField(ctx, db, "company", OLD, "Sectors", "multi_select", ["Seed"]);
    const list = await readFieldList(ctx, "company", db);
    const archived = await saveFieldListChange(ctx, "company", { baseRev: list.rev, change: { op: "archive", key: OLD }, by: { type: "member", id: "usr_1" } }, db);
    expect(archived.ok).toBe(true);
    const r = await read(db, true);
    const sectors = r.batch.keep!.items.find((i) => i.headers.includes("Sectors"))!;
    expect(sectors).toMatchObject({ object: "company", kind: "new", label: "Sectors" });
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 60_000 });
    expect(add.ok).toBe(true);
    const after = await readFieldList(ctx, "company", db);
    const live = after.items.filter((f) => f.label === "Sectors" && !f.archivedAt);
    expect(live).toHaveLength(1);
    expect(live[0]!.key).not.toBe(OLD);
    expect(company(db, "meadowseed.test")?.fields?.[live[0]!.key]).toBeDefined();
  });
});

describe("the words", () => {
  it("are in the house style list", () => {
    expect(ALL_PASTE_STRINGS).toContain(widerWords(16, 15, [16]));
    expect(widerWords(17, 15, [16, 17])).toContain("Columns 16 and 17 are left out until you name them.");
    expect(widerWords(16, 15, [])).not.toContain("left out");
  });
});
