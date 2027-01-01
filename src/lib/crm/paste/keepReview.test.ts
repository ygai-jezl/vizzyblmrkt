import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import { personIdOf, signupPersonKey } from "@/lib/audience/personSync";
import { signupPhoneKey } from "@/lib/audience/personKeys";
import { recordHandConsent } from "@/lib/audience/addPerson";
import { readFieldList } from "@/lib/audience/fieldList";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { upsertContactFromSignup } from "@/lib/crm/contactService";
import { SignupInputSchema } from "@/lib/waitlist/signupInput";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import type { Signup } from "@/lib/types/signup";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { inferType } from "./keep";
import type { MeaningDeps } from "./meaning";
import { addField } from "./testing/world";

/**
 * The two independent reviews of Paste keeps everything, each finding as a test that failed on the
 * code before its fix. Made-up people and firms only.
 */

const contacts = (db: FakeFirestore) => db.dump("contacts") as unknown as Contact[];
const contact = (db: FakeFirestore, key: string) => db.raw("contacts", personIdOf(TENANT_ID, key)) as unknown as Contact | undefined;
const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
const JO = "https://www.linkedin.com/in/jo-example";

async function paste(db: FakeFirestore, text: string, at = T0, meaning: false | MeaningDeps = false) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, { db, nowMs: at, fields: true, keepAll: true, meaning });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}
async function pasteAndAdd(db: FakeFirestore, text: string, at = T0, choices?: Record<string, { use?: "new" | "existing" | "skip"; label?: string }>) {
  const r = await paste(db, text, at);
  return addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: at + 1000, fields: true, ...(choices ? { choices } : {}) });
}
function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  return db;
}

afterEach(() => vi.unstubAllEnvs());

describe("A: identity and privacy", () => {
  it("A1: a LinkedIn only row whose profile is on an email person fills that person, never a second one", async () => {
    const db = world();
    await pasteAndAdd(db, `Email,LinkedIn\njo@example.com,${JO}`);
    await pasteAndAdd(db, "Name,LinkedIn,Title\nJo Example,linkedin.com/in/jo-example,Partner", T0 + 60_000);
    expect(contacts(db).filter((c) => c.linkedin === JO).map((c) => c.contactKey)).toEqual(["jo@example.com"]);
    expect(contact(db, "jo@example.com")).toMatchObject({ firstName: "Jo", lastName: "Example" });
  });

  it("A1: one paste with a LinkedIn only row and an email row of one profile makes one person", async () => {
    const db = world();
    await pasteAndAdd(db, "Name,Email,LinkedIn,Title\nJo Example,,linkedin.com/in/jo-example,Partner\nJo Example,jo@example.com,linkedin.com/in/jo-example,");
    expect(contacts(db).map((c) => c.contactKey)).toEqual(["jo@example.com"]);
    const title = (await readFieldList(ctx, "person", db)).items.find((f) => f.label === "Title")!.key;
    expect(contact(db, "jo@example.com")!.fields?.[title]).toBe("Partner");
  });

  it("A2: two rows with one LinkedIn and different emails: one keeps it, the other is noted, nothing throws", async () => {
    const db = world();
    await pasteAndAdd(db, "Name,LinkedIn,Title\nJo Example,linkedin.com/in/jo-example,General Partner");
    const r = await paste(db, "Email,LinkedIn\njo@example.com,linkedin.com/in/jo-example\njo.other@example.com,linkedin.com/in/jo-example", T0 + 60_000);
    expect(r.batch.keep!.notes).toEqual([{ row: 3, note: "same_linkedin" }]);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 61_000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(contact(db, "jo@example.com")!.linkedin).toBe(JO);
    expect(contact(db, "jo.other@example.com")!.linkedin ?? null).toBeNull();
    expect(contact(db, "li:jo-example")).toBeUndefined();
    const title = (await readFieldList(ctx, "person", db)).items.find((f) => f.label === "Title")!.key;
    expect(contact(db, "jo@example.com")!.fields?.[title]).toBe("General Partner");
    expect(contact(db, "jo.other@example.com")!.fields?.[title]).toBeUndefined();
  });

  it("A2: a profile already on someone else with an email is left off a new row with another email", async () => {
    const db = world();
    await pasteAndAdd(db, `Email,LinkedIn\njo@example.com,${JO}`);
    const r = await paste(db, `Email,LinkedIn\nimposter@example.com,${JO}`, T0 + 60_000);
    expect(r.batch.keep!.notes).toEqual([{ row: 2, note: "linkedin_elsewhere" }]);
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 61_000, fields: true });
    expect(contacts(db).filter((c) => c.linkedin === JO)).toHaveLength(1);
  });

  it("A2: a join pressed twice, or whose LinkedIn only person is already gone, writes nothing twice", async () => {
    const db = world();
    await pasteAndAdd(db, "Name,LinkedIn\nJo Example,linkedin.com/in/jo-example");
    const r = await paste(db, `Email,LinkedIn\njo@example.com,${JO}`, T0 + 60_000);
    await forTenant(ctx, db).contacts.delete(personIdOf(TENANT_ID, "li:jo-example"));
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 61_000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { joined: 0 } });
    expect(contact(db, "jo@example.com")).toBeDefined();
  });

  it("A3 and I1: a public sign-up takes every phone it took before, and none ever becomes a reserved key", async () => {
    for (const phone of [
      "(415) 555-1234",
      "415.555.1234",
      "+44 20 7946 0958",
      "555-1234 x123",
      "555-1234 ext. 12",
      "030/1234567",
      "+ 44 20 7946 0958",
      "+44\u00a020 7946 0958",
      "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669",
      "1-800-FLOWERS",
      "(0)20 7946 0958",
      "+1 415 555 1234 #2",
      "li:jo-example",
    ]) {
      expect(SignupInputSchema.safeParse({ email: "jo@example.com", phone }).success, phone).toBe(true);
    }
    expect(signupPhoneKey("li:jo-example")).toBeNull();
    expect(signupPhoneKey("PU:abc")).toBeNull();
    expect(signupPersonKey({ email: null, phone: "li:jo-example" })).toBeNull();

    const db = world();
    await pasteAndAdd(db, "Name,LinkedIn\nJo Example,linkedin.com/in/jo-example");
    const signup = {
      id: "sgn_stranger00000000",
      tenantId: TENANT_ID,
      campaignId: "cmp_public",
      email: null,
      phone: "li:jo-example",
      firstName: "Stranger",
      status: "verified_active",
      createdAt: new Date(T0 + 120_000).toISOString(),
      updatedAt: new Date(T0 + 120_000).toISOString(),
    } as unknown as Signup;
    const out = await upsertContactFromSignup(ctx, {} as never, signup, { db, now: new Date(T0 + 120_000).toISOString() });
    expect(out).toBeNull();
    expect(contact(db, "li:jo-example")!.campaignIds ?? []).not.toContain("cmp_public");
  });

  it("A4: Vizzy's check never gets a text column's values, such as a firm list's Partner names", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000portf", "Portfolio size", "number");
    const prompts: string[] = [];
    const generate = vi.fn(async (p: string): Promise<string | null> => {
      prompts.push(p);
      return JSON.stringify({ matches: [] });
    });
    await paste(db, "Email,Website,Partner,Thesis,Deals done\njo@example.com,meadowseed.test,Jo Example,Fintech,12\nkim@example.com,oaklane.test,Kim Sample,Climate,4", T0, {
      generate: generate as unknown as NonNullable<MeaningDeps["generate"]>,
    });
    const p = prompts.join("\n");
    expect(p).toContain("Partner");
    expect(p).not.toContain("Jo Example");
    expect(p).not.toContain("Kim Sample");
    expect(p).toContain("e.g. 12; 4");
  });

  it("A5: a join keeps the name the email row lacked, and every value and link", async () => {
    const db = world();
    await pasteAndAdd(db, "Name,LinkedIn,Title,Website\nJo Example,linkedin.com/in/jo-example,Partner,meadowseed.test");
    await pasteAndAdd(db, `Email,LinkedIn\njo@example.com,${JO}`, T0 + 60_000);
    expect(contact(db, "li:jo-example")).toBeUndefined();
    const title = (await readFieldList(ctx, "person", db)).items.find((f) => f.label === "Title")!.key;
    // The firm fills only an empty link: a work address already linked them to its own firm.
    expect(contact(db, "jo@example.com")).toMatchObject({ firstName: "Jo", lastName: "Example", linkedin: JO, companyId: deterministicCompanyId(TENANT_ID, "example.com") });
    expect(contact(db, "jo@example.com")!.fields?.[title]).toBe("Partner");
    const history = db.dump("ontology_events") as Array<{ personId?: string }>;
    expect(history.some((e) => e.personId === personIdOf(TENANT_ID, "li:jo-example"))).toBe(false);
  });

  it("A5: consent recorded on a LinkedIn only person is never carried: they are kept apart, and the card says so", async () => {
    const db = world();
    await pasteAndAdd(db, "Name,LinkedIn\nJo Example,linkedin.com/in/jo-example");
    await recordHandConsent(ctx, personIdOf(TENANT_ID, "li:jo-example"), { how: "in_person", note: "Said yes at the event" } as never, { db, nowIso: new Date(T0 + 10_000).toISOString() });
    const r = await paste(db, `Email,LinkedIn\njo@example.com,${JO}`, T0 + 60_000);
    expect(r.batch.keep!.notes).toEqual([{ row: 2, note: "kept_apart_consent" }]);
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 61_000, fields: true });
    expect(contact(db, "li:jo-example")!.consent?.marketing_email).toBeDefined();
    expect(contact(db, "jo@example.com")!.consent?.marketing_email).toBeUndefined();
    const onEmail = (db.dump("ontology_events") as Array<{ personId?: string; kind?: string }>).filter((e) => e.personId === personIdOf(TENANT_ID, "jo@example.com"));
    expect(onEmail.some((e) => e.kind === "consent.recorded")).toBe(false);
  });

  it("A6: a keep-all card is gone once the switch, or fields, are off", async () => {
    const db = world();
    const r = await paste(db, "Name,LinkedIn,Title\nJo Example,linkedin.com/in/jo-example,General Partner");
    vi.stubEnv("PASTE_KEEP_ALL_ENABLED", "false");
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, { db, nowMs: T0 + 1000, fields: true })).toEqual({ ok: false, error: "paste_gone" });
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: false })).toEqual({ ok: false, error: "paste_gone" });
    expect(contact(db, "li:jo-example")).toBeUndefined();
    // With fields off, a paste reads as before.
    const off = await readPaste(ctx, { text: "Name,LinkedIn\nJo Example,linkedin.com/in/jo-example", source: "A test list", from: "box" }, { db, nowMs: T0, fields: false, keepAll: true });
    expect(off.ok && off.outcome === "ready" ? off.batch.keep : "nothing").toBe("nothing");
  });
});

describe("B: the look-alike check and the types", () => {
  it("B1: Company Size and AUM are two fields, and no value goes unkept", async () => {
    const db = world();
    const r = await paste(db, "Website,Company Size,AUM\na.test,11-50,$100M\nb.test,51-200,$20M");
    expect(r.batch.keep!.items.map((i) => [i.headers, i.label])).toEqual([
      [["Company Size"], "Company Size"],
      [["AUM"], "AUM"],
    ]);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { notKept: 0 } });
    expect(Object.values(company(db, "a.test")!.fields ?? {})).toEqual(expect.arrayContaining(["11-50", "$100M"]));
  });

  it("B1: two columns of one name that disagree are counted, never dropped quietly", async () => {
    const db = world();
    const r = await paste(db, "Website,Sector,Sectors\na.test,Food,Pets\nb.test,Food,Food");
    const it0 = r.batch.keep!.items[0]!;
    expect(it0.headers).toEqual(["Sector", "Sectors"]);
    expect(it0.conflicts).toBe(1);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { fieldsMade: 1, notKept: 1 } });
  });

  it("B1: two of other names that mean the same and disagree have a field each, so nothing is left to count", async () => {
    const db = world();
    const r = await paste(db, "Website,HQ,Headquarters\na.test,Berlin,Munich\nb.test,London,London");
    expect(r.batch.keep!.items.map((i) => [i.headers, i.label, i.conflicts])).toEqual([
      [["HQ"], "HQ", 0],
      [["Headquarters"], "Headquarters", 0],
    ]);
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { fieldsMade: 2, notKept: 0 } });
  });

  it("B2: a field that can't hold the values is never the default; Add makes a new one with its own name", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000invmd", "Investments made", "number");
    const r = await paste(db, 'Website,Recent Investments\na.test,"Acme, Brightpath"\nb.test,Dovetail');
    const it0 = r.batch.keep!.items[0]!;
    expect(it0).toMatchObject({ kind: "ask", fieldLabel: "Investments made", defaultUse: "new" });
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { fieldsMade: 1, notKept: 0 } });
    expect(company(db, "a.test")!.fields?.["fld_0000000invmd"]).toBeUndefined();
  });

  it("B2: Founded years into a date field: asked, a new field named apart by default, and an exact-name twin refused", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000found", "Founded", "date");
    const r = await paste(db, "Website,Founded\na.test,2015\nb.test,2019");
    const it0 = r.batch.keep!.items[0]!;
    expect(it0).toMatchObject({ kind: "ask", defaultUse: "new", label: "Founded (number)" });
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: { [it0.id]: { use: "new", label: "Founded" } } })).toMatchObject({
      ok: false,
      error: "name_taken",
    });
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add.ok).toBe(true);
    const firms = (await readFieldList(ctx, "company", db)).items;
    expect(firms.map((f) => [f.label, f.type])).toEqual([
      ["Founded", "date"],
      ["Founded (number)", "number"],
    ]);
  });

  it("refuses a name an admin types that a field has, also one that could take the values: theirs is never filled unasked", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000angle", "Angle", "text");
    const r = await paste(db, "Website,Verdict\na.test,Too early for us\nb.test,Ask again in June");
    const id = r.batch.keep!.items[0]!.id;
    const add = (label: string) => addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: { [id]: { use: "new", label } } });
    expect(await add("Angle")).toMatchObject({ ok: false, error: "name_taken", items: [id] });
    expect(company(db, "a.test")).toBeUndefined();
    expect(await add("Our verdict")).toMatchObject({ ok: true, keep: { fieldsMade: 1, notKept: 0 } });
  });

  it("B3: Create on a same-name question makes the new field once it has its own name", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000sectr", "Sectors", "multi_select", ["Robotics", "Biotech", "Fintech"]);
    const r = await paste(db, 'Website,Sectors\na.test,"AI, SaaS"\nb.test,"Health, Climate"\nc.test,"AI, Health"\nd.test,"Consumer, SaaS"');
    const it0 = r.batch.keep!.items[0]!;
    expect(it0.kind).toBe("ask");
    expect(await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: { [it0.id]: { use: "new", label: "Sectors" } } })).toMatchObject({
      ok: false,
      error: "name_taken",
    });
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: { [it0.id]: { use: "new", label: "Focus sectors" } } });
    expect(add).toMatchObject({ ok: true, keep: { fieldsMade: 1, optionsAdded: 0 } });
    const firms = (await readFieldList(ctx, "company", db)).items;
    expect(firms.find((f) => f.key === "fld_0000000sectr")!.options!.map((o) => o.label)).toEqual(["Robotics", "Biotech", "Fintech"]);
    expect(firms.map((f) => f.label)).toContain("Focus sectors");
  });

  it("B4: places, titles and codes stay text; lists need real repeats", () => {
    expect(inferType(["San Francisco, CA", "London, UK", "Berlin, Germany", "New York, NY", "San Francisco, CA", "San Francisco, CA"], "Fund HQ").type).toBe("text");
    expect(inferType(["Partner", "Partner", "Principal", "Partner", "Associate", "Partner"], "Title").type).toBe("text");
    expect(inferType(["Partner", "Partner", "Principal", "Partner", "Associate", "Partner"], "Level").type).toBe("text");
    expect(inferType(["0123", "0456", "0789"]).type).toBe("text");
    expect(inferType(["1,250", "300", "45"]).type).toBe("number");
    expect(inferType(["Austin, TX", "Boston, MA", "Denver, CO", "Austin, TX"], "Notes").type).toBe("text");
    expect(inferType(["Acme, Brightpath", "Dovetail, Ember", "Fable, Grove", "Hops, Ivy"]).type).toBe("text");
    expect(inferType(["AI, SaaS", "Health, AI", "SaaS, Climate", "Health, Climate"]).type).toBe("multi_select");
  });

  it("B5: the Vizzy column follows the switches, People only, and says why for a firm's field", async () => {
    const db = world();
    for (const sw of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "AUDIENCE_VIZZY_FIELDS_ENABLED"]) vi.stubEnv(sw, "true");
    const r = await paste(db, "Email,Website,Title,Fund HQ\njo@example.com,a.test,Partner,Berlin");
    const by = (h: string) => r.batch.keep!.items.find((i) => i.headers.includes(h))!;
    expect(by("Title")).toMatchObject({ vizzy: false, vizzyNote: null });
    expect(by("Fund HQ")).toMatchObject({ vizzy: false, vizzyNote: "No: Vizzy can't read company fields yet" });
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "true");
    const r2 = await paste(db, "Email,Website,Title\nkim@example.com,b.test,Partner");
    expect(r2.batch.keep!.items.find((i) => i.headers.includes("Title"))!.vizzy).toBe(true);
  });

  it("B6: options counted against 50, values that won't fit listed and counted", async () => {
    const db = world();
    const many = Array.from({ length: 48 }, (_, i) => `Seed opt ${i}`);
    await addField(ctx, db, "company", "fld_0000000sectr", "Sectors", "multi_select", many);
    const rows = ['a.test,"Seed opt 1, Seed opt 2, New A"', 'b.test,"Seed opt 3, New B"', 'c.test,"Seed opt 4, New C"', 'd.test,"Seed opt 5, Seed opt 6"'];
    const r = await paste(db, ["Website,Sectors", ...rows].join("\n"));
    const it0 = r.batch.keep!.items[0]!;
    expect(it0.optionBudgets.existing).toMatchObject({ field: "Sectors", now: 48, adds: 2, limit: 50, overflow: ["New C"] });
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { optionsAdded: 2 } });
    expect((add as { keep: { notKept: number } }).keep.notKept).toBeGreaterThanOrEqual(1);
  });
});

describe("nits", () => {
  it("both lists' new fields are made together, or neither", async () => {
    const db = world();
    const add = await pasteAndAdd(db, "Email,Website,Title,Fund HQ\njo@example.com,a.test,Partner,Berlin");
    expect(add.ok).toBe(true);
    const [people, firms] = await Promise.all([readFieldList(ctx, "person", db), readFieldList(ctx, "company", db)]);
    expect([people.rev, firms.rev]).toEqual([1, 1]);
  });

  it("a Vizzy match into a field with options needs the values to be its options", async () => {
    const db = world();
    await addField(ctx, db, "company", "fld_0000000stage", "Lifecycle", "select", ["Lead", "Customer", "Churned"]);
    const generate = vi.fn(async (): Promise<string | null> => JSON.stringify({ matches: [{ column: "c0", field: "fld_0000000stage" }] }));
    const r = await paste(db, "Website,Round\na.test,Seed\nb.test,Series A\nc.test,Seed", T0, { generate: generate as unknown as NonNullable<MeaningDeps["generate"]> });
    expect(r.batch.keep!.items[0]!.kind).toBe("new");
  });
});
