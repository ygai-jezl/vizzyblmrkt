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
import type { RecordField } from "@/lib/types/recordField";
import { ALL_PASTE_STRINGS, keepAddedLines, peopleFieldWords, unnamedColumnWords, widerWords } from "./words";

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

  it("says when nobody on the list can keep a person's column", async () => {
    const r = await read(world(), true, "Firm,Website,Title,Sector\nHarbour Row,harbourrow.test,Partner,Home");
    expect(r.batch.keep!.items.map((i) => [i.headers, i.object, i.filled, i.nobody])).toEqual([[["Title"], "person", 0, true], [["Sector"], "company", 1, undefined]]);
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
    expect(it).toMatchObject({ object: "company", kind: "ask", fieldObject: "person", fieldLabel: "Total Number of Investments", defaultUse: "new", label: "Total Number of Investments" });
    expect(peopleFieldWords(it.fieldLabel!)).toBe("In your People field Total Number of Investments, on each person at the firm");
  });

  it("goes on the firm by default, and leaves the People field alone", async () => {
    const db = await seeded();
    const r = await read(db, true);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 60_000 });
    expect(add.ok).toBe(true);
    const firmList = await readFieldList(ctx, "company", db);
    const made = firmList.items.find((f) => f.label === "Total Number of Investments")!;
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
    expect(firmList.items.some((f) => f.label === "Total Number of Investments")).toBe(false);
  });

  it("with the switch off, makes the firm's field without asking, as before", async () => {
    const r = await read(await seeded(), false);
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    expect(it).toMatchObject({ object: "company", kind: "new" });
    expect(it.fieldObject).toBeUndefined();
  });

  it("offers the People field an earlier list made for the second of two columns of its name", () => {
    const sheet = parseSheet("Firm,Website,Status,Contact Name,Email\nHarbour Row,harbourrow.test,Active,Jo Example,jo@harbourrow.test\nOak Lane,oaklane.test,Closed,Kim Sample,kim@oaklane.test");
    if (!sheet.ok) throw new Error(sheet.error);
    const second = { key: "fld_000000second", label: "Status (text)", type: "text", object: "person", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: null } as const;
    const { items } = planColumns(sheet.sheet, { person: [second as never], company: [] }, { check: true });
    expect(items).toMatchObject([{ object: "company", kind: "ask", label: "Status", fieldObject: "person", fieldLabel: "Status (text)", defaultUse: "new" }]);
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
  /** What becomes of a list's columns beside one text field of that name. */
  const plan = (object: "person" | "company", label: string, text: string) => {
    const sheet = parseSheet(text);
    if (!sheet.ok) throw new Error(sheet.error);
    const field = { key: FHQ, label, type: "text", object, archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: "usr_1" } as const;
    return planColumns(sheet.sheet, { person: [], company: [], [object]: [field] }, { check: true }).items;
  };

  it("asks before City, State and Country fill Fund HQ, starting at a new Location", async () => {
    const db = world();
    await addField(ctx, db, "person", FHQ, "Fund HQ", "text");
    const on = await read(db, true);
    const loc = on.batch.keep!.items.find((i) => i.headers.includes("Investor City"))!;
    expect(loc).toMatchObject({ object: "person", kind: "ask", fieldLabel: "Fund HQ", defaultUse: "new", label: "Location" });
  });

  it.each([
    ["Location", "Fund HQ"],
    ["Investor's Country", "Fund country"],
    // And the other way round: where the firm is, in where the person is.
    ["HQ", "Location"],
    ["Main office", "Location"],
    ["Company City", "City"],
    ["Company Country/Region", "Country"],
    ["Company Country", "Country/Region"],
    ["Company State", "State/Region"],
    ["HQ", "Based in"],
    ["Fund HQ", "Office location"],
  ])("asks before a person's %s on its own fills %s, but not before the column named for it does, or a firm's", (header, label) => {
    expect(plan("person", label, `Name,Email,${header}\nJo Example,jo@example.test,Norway`)).toMatchObject([{ object: "person", kind: "ask", fieldLabel: label, defaultUse: "new" }]);
    expect(plan("person", label, `Name,Email,${label}\nJo Example,jo@example.test,Norway`)).toMatchObject([{ object: "person", kind: "existing", fieldLabel: label }]);
    expect(plan("company", label, `Firm,Website,${header}\nHarbour Row,harbourrow.test,Norway`)).toMatchObject([{ object: "company", kind: "existing", fieldLabel: label }]);
  });

  it.each(["Headquarters City", "HQ City", "Head Office City", "City of HQ"])("starts %s at a field of its own beside the City someone is in, and at yours for a firm's", (header) => {
    for (const [label, start] of [["City", "new"], ["Home City", "new"], ["Company City", "existing"]] as const) {
      expect(plan("person", label, `Name,Email,${header}\nJo Example,jo@example.test,Oslo`), label).toMatchObject([{ kind: "ask", fieldLabel: label, defaultUse: start }]);
    }
  });

  const own = (key: string, label: string) => ({ key, label, type: "text", object: "person", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: "usr_1" }) as unknown as RecordField;

  it.each(["Supplier", "Client", "Employer", "Clinic", "Shop"])("starts %s City at a field of its own beside the City someone is in, on a list that says who they are and which that is", (whose) => {
    const list = `Contact Name,Email,${whose},${whose} City\nJo Example,jo@example.test,Mill Gate,Oslo`;
    const start = (label: string, text: string) => plan("person", label, text).filter((i) => i.fieldLabel === label).map((i) => [i.kind, i.defaultUse, i.label]);
    expect(start("City", list)).toEqual([["ask", "new", `${whose} City`]]);
    expect(start("City", list.replace(`${whose},`, `${whose} Name,`))).toEqual([["ask", "new", `${whose} City`]]);
    // Where their firm is, and where their supplier is, are both a firm's.
    expect(start("Company City", list)).toEqual([["ask", "existing", `${whose} City`]]);
    // The other way round, by the fields the brand has.
    const sheet = parseSheet("Contact Name,Email,City\nJo Example,jo@example.test,Leeds");
    if (!sheet.ok) throw new Error(sheet.error);
    const person = [own("fld_00000000whos", whose), own("fld_00000000city", `${whose} City`)];
    expect(planColumns(sheet.sheet, { person, company: [] }, { check: true }).items).toMatchObject([{ kind: "ask", fieldLabel: `${whose} City`, defaultUse: "new", label: "City" }]);
    // With no name for the person, or nothing that says which, it is most likely theirs.
    expect(start("City", `Email,${whose},${whose} City\njo@example.test,Mill Gate,Oslo`)).toEqual([["ask", "existing", `${whose} City`]]);
    expect(start("City", `Contact Name,Email,${whose} City\nJo Example,jo@example.test,Oslo`)).toEqual([["ask", "existing", `${whose} City`]]);
    // Contact City is theirs, whatever else is under Contact.
    expect(start("City", "Contact Name,Email,Contact,Contact City\nJo Example,jo@example.test,By phone,Oslo")).toEqual([["ask", "existing", "Contact City"]]);
  });

  it("fills where someone is before where their firm is, whichever field is first", () => {
    const [city, town] = [own("fld_00000000ccty", "Company City"), own("fld_00000000town", "Town")];
    const sheet = parseSheet("Name,Email,City\nJo Example,jo@example.test,Leeds");
    if (!sheet.ok) throw new Error(sheet.error);
    for (const person of [[city, town], [town, city]]) expect(planColumns(sheet.sheet, { person, company: [] }, { check: true }).items).toMatchObject([{ kind: "existing", fieldLabel: "Town" }]);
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

describe("review fixes", () => {
  const TNOI = "fld_00000000tnoi";
  const pf = (key: string, label: string, type = "text") => ({ key, label, type, object: "person", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", createdBy: null }) as unknown as RecordField;
  const plans = (text: string, person: RecordField[]) => {
    const out = [false, true].map((check) => {
      const sheet = parseSheet(text, { wide: check });
      if (!sheet.ok) throw new Error(sheet.error);
      return planColumns(sheet.sheet, { person, company: [] }, { check });
    });
    return { off: out[0]!, on: out[1]! };
  };
  const emails = (db: FakeFirestore, email: string) => (db.dump("contacts") as unknown as Array<Contact & { fields?: Record<string, unknown> }>).find((c) => c.email === email);

  it("never makes a twin: a person column keeps the People field a firm's column would have asked about", () => {
    const { off, on } = plans("Email,Website,Fund HQ,Location\nada@example.test,https://meadowseed.test,United States,Austin TX\n", [pf("fld_00000000loca", "Location")]);
    const loc = (p: typeof on) => p.items.find((i) => i.headers.includes("Location"))!;
    expect(loc(off)).toMatchObject({ kind: "existing", fieldLabel: "Location" });
    expect(loc(on)).toMatchObject({ kind: "existing", fieldLabel: "Location" });
    expect(on.items.some((i) => i.label === "Location 2")).toBe(false);
    expect(on.items.find((i) => i.headers.includes("Fund HQ"))?.fieldObject).toBeUndefined();
  });

  it("asks about a People field by the column with its name, not by one before it that means the same", () => {
    const { on } = plans("Fund,Website,Email,Focus,Sector\nHarbour Row,harbourrow.test,jo@harbourrow.test,B2B,Fintech\nOak Lane,oaklane.test,kim@oaklane.test,Consumer,Health", [pf("fld_00000000sect", "Sector")]);
    expect(on.items.map((i) => [i.headers.join(), i.object, i.kind, i.fieldObject, i.fieldLabel, i.defaultUse])).toEqual([
      ["Focus", "company", "new", undefined, null, undefined],
      ["Sector", "company", "ask", "person", "Sector", "new"],
    ]);
  });

  it("asks only about the place: other person columns keep the People field they had", () => {
    for (const [header, field, type] of [
      ["Role", "Role at firm", "text"],
      ["Employees", "Company size", "number"],
      ["Title", "Title at company", "text"],
    ] as const) {
      const { off, on } = plans(`Email,${header}\nada@example.test,${type === "number" ? "50" : "Partner"}\n`, [pf("fld_00000000pfld", field, type)]);
      const it = (p: typeof on) => p.items.find((i) => i.headers.includes(header))!;
      expect({ kind: it(on).kind, fieldLabel: it(on).fieldLabel, defaultUse: it(on).defaultUse }).toEqual({ kind: it(off).kind, fieldLabel: it(off).fieldLabel, defaultUse: it(off).defaultUse });
    }
  });

  it("never asks on a sheet with no people on it", async () => {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    const r = await read(db, true, "Website,Company Name,Total Number of Investments\nhttps://meadowseed.test,Meadow Seed Fund,155\nhttps://oaklane.test,Oak Lane Capital,48\n");
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    expect(it).toMatchObject({ object: "company", kind: "new" });
    expect(it.fieldObject).toBeUndefined();
  });

  it("keeps people already here on the card when the People field would fill them, and fills them when chosen", async () => {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    const first = await read(db, true, "Email,First Name,Website\nada@example.test,Ada,https://meadowseed.test\nbo@example.test,Bo,https://birch.test\n");
    expect((await addPasteBatch(ctx, first.batch.id, first.batch.rev, { ...deps(db), nowMs: T0 + 1000 })).ok).toBe(true);
    const second = await read(db, true, "Email,First Name,Website,Total Number of Investments\nada@example.test,Ada,https://meadowseed.test,155\nbo@example.test,Bo,https://birch.test,48\n");
    expect(second.batch.rows.filter((x) => x.kind === "person").map((x) => x.here)).toEqual([true, true]);
    const it = second.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    const add = await addPasteBatch(ctx, second.batch.id, second.batch.rev, { ...deps(db), nowMs: T0 + 2000, choices: { [it.id]: { use: "existing" } } });
    expect(add.ok).toBe(true);
    expect(emails(db, "ada@example.test")?.fields?.[TNOI]).toBe(155);
    expect(emails(db, "bo@example.test")?.fields?.[TNOI]).toBe(48);
  });

  it("gives each person at one firm their own row's value", async () => {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    const r = await read(db, true, "Email,Website,Total Number of Investments\nada@example.test,https://meadowseed.test,155\ncy@example.test,https://meadowseed.test,160\n");
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 1000, choices: { [it.id]: { use: "existing" } } });
    expect(emails(db, "ada@example.test")?.fields?.[TNOI]).toBe(155);
    expect(emails(db, "cy@example.test")?.fields?.[TNOI]).toBe(160);
  });

  it("counts a firm's value with no one at the firm as left out when the People field is chosen, and says why", async () => {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    const r = await read(db, true, "Email,Website,Total Number of Investments\nada@example.test,https://meadowseed.test,155\n,https://birch.test,48\n");
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 1000, choices: { [it.id]: { use: "existing" } } });
    if (!add.ok) throw new Error(JSON.stringify(add));
    expect(add.keep?.notKept).toBe(1);
    expect(add.keep?.noOneAtFirm).toBe(1);
    expect(keepAddedLines(add.keep!).join(" ")).toContain("firms with no one on the list");
  });

  it("stays on the firm when the People field was taken out of use before Add", async () => {
    const db = world();
    await addField(ctx, db, "person", TNOI, "Total Number of Investments", "number");
    const r = await read(db, true);
    const it = r.batch.keep!.items.find((i) => i.headers.includes("Total Number of Investments"))!;
    const list = await readFieldList(ctx, "person", db);
    expect((await saveFieldListChange(ctx, "person", { baseRev: list.rev, change: { op: "archive", key: TNOI }, by: { type: "member", id: "usr_1" } }, db)).ok).toBe(true);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db), nowMs: T0 + 60_000, choices: { [it.id]: { use: "existing" } } });
    expect(add.ok).toBe(true);
    expect((await readFieldList(ctx, "person", db)).items.some((f) => f.label === "Total Number of Investments" && !f.archivedAt)).toBe(false);
    const made = (await readFieldList(ctx, "company", db)).items.find((f) => f.label === "Total Number of Investments")!;
    expect(company(db, "meadowseed.test")?.fields?.[made.key]).toBe(155);
  });

  it("warns about a blank name in the middle, counting only the names written", () => {
    const sheet = parseSheet("Email,,Name\nada@example.test,x,Ada\nbo@example.test,y,Bo\n", { wide: true });
    if (!sheet.ok) throw new Error(sheet.error);
    const plan = planColumns(sheet.sheet, { person: [], company: [] }, { check: true });
    expect(plan.unnamed).toEqual([{ column: 2, example: "x" }]);
    expect(plan.wider).toEqual({ names: 2, cells: 3 });
  });

  it("says columns past 40 aren't read, and counts long lists of columns", () => {
    expect(widerWords(61, 1, [2, 3, 4, 5])).toContain("Columns past 40 aren't read.");
    expect(widerWords(61, 1, [2, 3, 4, 5])).toContain("4 columns with no name are left out until you name them.");
    expect(widerWords(16, 15, [16])).not.toContain("past 40");
  });
});
