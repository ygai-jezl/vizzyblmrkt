import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { personIdOf } from "@/lib/audience/personSync";
import { recordHandConsent } from "@/lib/audience/addPerson";
import { readFieldList } from "@/lib/audience/fieldList";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { planRaiseSetup } from "@/lib/raise/pipeline/setup";
import type { Contact } from "@/lib/types/contact";
import { choicesToSend, initialChoices } from "@/components/admin/crm/pasteApi";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { isPasteKeepAllActive } from "./flags";
import { addField } from "./testing/world";

/**
 * The verify pass on the review fixes: the sheet's default Add is never refused, one history row
 * per change, the right person for a profile, one profile on one record, one switch for words and
 * behaviour. Each failed on the code before its fix. Made-up people and firms only.
 */

const contact = (db: FakeFirestore, key: string) => db.raw("contacts", personIdOf(TENANT_ID, key)) as unknown as Contact | undefined;
const JO = "https://www.linkedin.com/in/jo-example";

function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  return db;
}

/** Read, take the sheet's own default choices, and Add: as a person pressing Add without changing anything. */
async function asTheSheetDoes(db: FakeFirestore, text: string, at: number) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, { db, nowMs: at, fields: true, keepAll: true, meaning: false });
  if (!r.ok) throw new Error(JSON.stringify(r));
  if (r.outcome === "nothing_to_add") return { read: r, add: null };
  const choices = choicesToSend(r.batch.keep!, initialChoices(r.batch.keep!));
  const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: at + 1000, fields: true, choices });
  return { read: r, add };
}

const KIT = [
  "First Name,Last Name,Title,Personal Linkedin URL,Company Name,Website,Company Linkedin URL,Investor City,Investor State,Investor's Country,Fund HQ,Total Number of Investments,Recent Investments,Sectors,Stages",
  'Jo,Example,General Partner,https://www.linkedin.com/in/jo-example,Meadow Seed Fund,meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,San Francisco,212,"Acme, Brightpath","Fintech, Health","Seed, Series A"',
  'Kim,Sample,Partner,linkedin.com/in/kim-sample,Oak Lane Capital,oaklane.test,https://www.linkedin.com/company/oak-lane,London,,United Kingdom,London,48,"Dovetail, Ember","Fintech, Climate","Pre-seed, Seed"',
  'Lee,Test,Principal,https://uk.linkedin.com/in/lee-test/,Cobble Street Capital,cobble.test,,Berlin,,Germany,Berlin,90,"Fable, Grove","Health, Climate","Seed"',
  'Ann,Demo,Partner,https://www.linkedin.com/in/ann-demo,Birch Ventures,birch.test,https://www.linkedin.com/company/birch,New York,NY,United States,New York,300,"Hops, Ivy","Fintech, Health","Seed, Series A"',
].join("\n");

afterEach(() => vi.unstubAllEnvs());

describe("I3: the sheet's default Add is never refused, twice in a row", () => {
  const cases: Array<{ name: string; seed: (db: FakeFirestore) => Promise<void>; text: string }> = [
    { name: "the owner's 15 headers on an empty brand", seed: async () => undefined, text: KIT },
    {
      name: "the 15 headers with look-alike fields there already",
      seed: async (db) => {
        await addField(ctx, db, "person", "fld_0000000title", "Title", "select", ["CEO", "CTO", "CFO"]);
        await addField(ctx, db, "company", "fld_0000000hqcty", "HQ city", "text");
        await addField(ctx, db, "company", "fld_0000000sectr", "Sector", "text");
        await addField(ctx, db, "company", "fld_0000000stage", "Stage", "select", ["Lead", "Customer", "Churned"]);
      },
      text: KIT,
    },
    {
      name: "a Title select and a list of job titles",
      seed: async (db) => addField(ctx, db, "person", "fld_0000000title", "Title", "select", ["CEO", "CTO", "CFO"]),
      text: "Email,Title\na@example.com,Partner\nb@example.com,Principal\nc@example.com,Associate",
    },
    {
      name: "Sector and Sectors columns while the brand has Sector",
      seed: async (db) => addField(ctx, db, "company", "fld_0000000sectr", "Sector", "text"),
      text: "Website,Sector,Sectors\na.test,Fintech,Payments\nb.test,Climate,Energy",
    },
    {
      name: "a company Stage select and a list of rounds",
      seed: async (db) => addField(ctx, db, "company", "fld_0000000stage", "Stage", "select", ["Lead", "Customer", "Churned"]),
      text: "Website,Stage\na.test,Seed\nb.test,Series A\nc.test,Pre-seed",
    },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const db = world();
      await c.seed(db);
      const first = await asTheSheetDoes(db, c.text, T0);
      expect(first.add, JSON.stringify(first.add)).toMatchObject({ ok: true });
      const fieldsAfterFirst = {
        person: (await readFieldList(ctx, "person", db)).items.length,
        company: (await readFieldList(ctx, "company", db)).items.length,
      };
      // The same list again: nothing new, at most gaps filled, and never refused.
      const second = await asTheSheetDoes(db, c.text, T0 + 60_000);
      if (second.add) {
        expect(second.add, JSON.stringify(second.add)).toMatchObject({ ok: true, added: { people: 0, companies: 0 }, keep: { fieldsMade: 0 } });
      } else {
        expect(second.read.outcome).toBe("nothing_to_add");
      }
      expect({
        person: (await readFieldList(ctx, "person", db)).items.length,
        company: (await readFieldList(ctx, "company", db)).items.length,
      }).toEqual(fieldsAfterFirst);
    });
  }

  it("a second paste with new rows fills the field the first one made, never asks for a twin", async () => {
    const db = world();
    await addField(ctx, db, "person", "fld_0000000title", "Title", "select", ["CEO", "CTO", "CFO"]);
    await asTheSheetDoes(db, "Email,Title\na@example.com,Partner\nb@example.com,Principal\nc@example.com,Associate", T0);
    const made = (await readFieldList(ctx, "person", db)).items.find((f) => f.key !== "fld_0000000title")!;
    expect(made.label).toBe("Title (text)");
    const { read, add } = await asTheSheetDoes(db, "Email,Title\nd@example.com,Partner\ne@example.com,Venture Partner\nf@example.com,Associate", T0 + 60_000);
    expect(read.ok && read.outcome === "ready" && read.batch.keep!.items[0]).toMatchObject({ kind: "existing", fieldLabel: "Title (text)" });
    expect(add).toMatchObject({ ok: true, keep: { fieldsMade: 0 } });
    expect(contact(db, "e@example.com")!.fields?.[made.key]).toBe("Venture Partner");
  });

  it("Sector and Sectors with the brand's Sector are one field, the second column's differences counted", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000sectr", "Sector", "text");
    const r = await readPaste(ctx, { text: "Website,Sector,Sectors\na.test,Fintech,Payments\nb.test,Climate,Energy", source: "A", from: "box" }, { db, nowMs: T0, fields: true, keepAll: true, meaning: false });
    if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
    expect(r.batch.keep!.items.map((i) => [i.headers, i.kind, i.fieldLabel, i.conflicts])).toEqual([[["Sector", "Sectors"], "existing", "Sector", 2]]);
  });
});

describe("I2: a refused name keeps the card", () => {
  it("answers name_taken with the columns to rename", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000found", "Founded", "date");
    const r = await readPaste(ctx, { text: "Website,Founded\na.test,2015\nb.test,2019", source: "A", from: "box" }, { db, nowMs: T0, fields: true, keepAll: true, meaning: false });
    if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
    const it0 = r.batch.keep!.items[0]!;
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: { [it0.id]: { use: "new", label: "Founded" } } });
    expect(add).toEqual({ ok: false, error: "name_taken", items: [it0.id] });
    // Nothing was added, and the card is still there to fix.
    expect(db.dump("companies")).toHaveLength(0);
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 2000, fields: true })).toMatchObject({ ok: true });
  });
});

describe("nits", () => {
  it("a join leaves one history row per change", async () => {
    const db = world();
    await addField(ctx, db, "person", "fld_0000000stage", "Round", "select", ["Contacted", "Meeting", "Passed"]);
    await asTheSheetDoes(db, "Name,LinkedIn,Round\nJo Example,linkedin.com/in/jo-example,Meeting", T0);
    await asTheSheetDoes(db, `Email,LinkedIn\njo@example.com,${JO}`, T0 + 60_000);
    const em = personIdOf(TENANT_ID, "jo@example.com");
    const changes = (db.dump("ontology_events") as Array<{ personId?: string; kind?: string; properties?: { fieldId?: string } }>).filter(
      (e) => e.personId === em && e.kind === "record.field_changed" && e.properties?.fieldId === "fld_0000000stage",
    );
    expect(changes).toHaveLength(1);
    expect(contact(db, "jo@example.com")!.fields?.["fld_0000000stage"]).toBeDefined();
  });

  it("a LinkedIn only row never lands on another row's person when the profile is someone else's", async () => {
    const db = world();
    await asTheSheetDoes(db, `Email,LinkedIn,Title\nann@example.com,${JO},CEO`, T0);
    await asTheSheetDoes(db, `Name,Email,LinkedIn,Title\nJo Example,,${JO},Partner\nBo Sample,bo@example.com,${JO},`, T0 + 60_000);
    const title = (await readFieldList(ctx, "person", db)).items.find((f) => f.label === "Title")!.key;
    expect(contact(db, "bo@example.com")).toMatchObject({ firstName: "Bo", lastName: "Sample" });
    expect(contact(db, "bo@example.com")!.fields?.[title]).toBeUndefined();
    expect(contact(db, "bo@example.com")!.linkedin ?? null).toBeNull();
    // Jo's row filled Ann, the person who has the profile, only where Ann had nothing.
    expect(contact(db, "ann@example.com")!.fields?.[title]).toBe("CEO");
  });

  it("kept apart for consent: the profile stays on the LinkedIn only person alone", async () => {
    const db = world();
    await asTheSheetDoes(db, "Name,LinkedIn\nJo Example,linkedin.com/in/jo-example", T0);
    await recordHandConsent(ctx, personIdOf(TENANT_ID, "li:jo-example"), { how: "in_person", note: "Yes" } as never, { db, nowIso: new Date(T0 + 10_000).toISOString() });
    await asTheSheetDoes(db, `Email,LinkedIn\njo@example.com,${JO}`, T0 + 60_000);
    expect(contact(db, "li:jo-example")!.linkedin).toBe(JO);
    expect(contact(db, "jo@example.com")!.linkedin ?? null).toBeNull();
  });

  it("one switch for the words and the paste: keep-all with fields off is off", () => {
    for (const sw of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_ADD_PERSON_ENABLED", "RAISE_PASTE_ENABLED", "PASTE_KEEP_ALL_ENABLED"]) vi.stubEnv(sw, "true");
    expect(isPasteKeepAllActive()).toBe(false);
    vi.stubEnv("AUDIENCE_FIELDS_ENABLED", "true");
    expect(isPasteKeepAllActive()).toBe(true);
  });

  it("each choice has its own option count", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000sectr", "Sectors", "multi_select", ["Robotics", "Biotech"]);
    const r = await readPaste(ctx, { text: 'Website,Sectors\na.test,"AI, SaaS"\nb.test,"Health, AI"\nc.test,"SaaS, Climate"\nd.test,"Health, Climate"', source: "A", from: "box" }, {
      db,
      nowMs: T0,
      fields: true,
      keepAll: true,
      meaning: false,
    });
    if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
    const it0 = r.batch.keep!.items[0]!;
    expect(it0.kind).toBe("ask");
    expect(it0.optionBudgets.existing).toMatchObject({ field: "Sectors", now: 2, adds: 4 });
    expect(it0.optionBudgets.new).toMatchObject({ field: "Sectors (new)", now: 0, adds: 4 });
  });

  it("Set up for raising pressed again with the look-alike check on adds nothing", () => {
    let n = 0;
    const o = (lookalikes: boolean) => ({ currency: "GBP", nowIso: "2026-12-04T00:00:00.000Z", userId: "u1", lookalikes, newFieldId: () => `fld_${String(n++).padStart(12, "0")}`, newOptionId: () => `opt_${String(n++).padStart(8, "0")}` });
    const extra = { key: "fld_0000000compy", label: "Company size", type: "number", object: "person", archivedAt: null, createdAt: "2026-12-01T00:00:00.000Z", createdBy: "u1" } as never;
    const first = planRaiseSetup([extra], "raising", o(false)) as unknown as { ok: true; items: never[] };
    for (const l of [false, true]) expect((planRaiseSetup(first.items, "raising", o(l)) as unknown as { nothing: boolean }).nothing).toBe(true);
  });
});
