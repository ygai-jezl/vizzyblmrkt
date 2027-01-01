import { afterEach, describe, expect, it, vi } from "vitest";
import { getRoomLink } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { roomLinkIdOf, saveRoomQuestion } from "@/lib/raise/room/chat/store";
import { makeRoomLink, readRoomLinks, roomTokenHash } from "@/lib/raise/room/links";
import { addPerson } from "@/lib/audience/addPerson";
import { readFieldList } from "@/lib/audience/fieldList";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicAgentActionId, deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import { FIELD_LIMITS } from "@/lib/types/recordField";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { addField, optionId } from "./testing/world";
import type { MeaningDeps } from "./meaning";

/** Made-up firms and people only, at .test and example.com. */

const KIT = [
  "First Name,Last Name,Title,Personal Linkedin URL,Company Name,Website,Company Linkedin URL,Investor City,Investor State,Investor's Country,Fund HQ,Total Number of Investments,Recent Investments,Sectors,Stages",
  'Jo,Example,General Partner,https://www.linkedin.com/in/jo-example,Meadow Seed Fund,meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,San Francisco,212,"Acme, Brightpath, Coastline","Fintech, Health","Seed, Series A"',
  'Kim,Sample,Partner,linkedin.com/in/kim-sample,Oak Lane Capital,oaklane.test,https://www.linkedin.com/company/oak-lane,London,,United Kingdom,London,48,"Dovetail, Ember","Fintech, Climate","Pre-seed, Seed"',
  'Mo,Person,Associate,https://www.linkedin.com/in/mo-person,Meadow Seed Fund,meadowseed.test,https://www.linkedin.com/company/meadow-seed,Austin,TX,United States,San Francisco,212,"Acme","Fintech","Seed"',
  'Ann,Demo,Partner,https://www.linkedin.com/in/ann-demo,Birch Ventures,birch.test,https://www.linkedin.com/company/birch,New York,NY,United States,New York,300,"Hops, Ivy","Health, Climate","Seed, Series A"',
  'Bo,Demo,Principal,https://www.linkedin.com/in/bo-demo,Elm Partners,elm.test,https://www.linkedin.com/company/elm,Boston,MA,United States,Boston,75,"Jade, Kite","Fintech, Health","Series A"',
].join("\n");

const contact = (db: FakeFirestore, key: string) => db.raw("contacts", personIdOf(TENANT_ID, key)) as unknown as Contact | undefined;
const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
const member = { ...ctx, role: "member" as const };
const other = { ...ctx, tenantId: "ten_other", userId: "usr_9" };

async function read(text: string, db: FakeFirestore, meaning: false | MeaningDeps = false) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, { db, nowMs: T0, fields: true, keepAll: true, meaning });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r;
}

afterEach(() => vi.unstubAllEnvs());

describe("Paste keeps everything: reading", () => {
  it("keeps every column on a card of the second shape, with the plan and LinkedIn only people", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const keep = r.batch.keep!;
    expect(r.batch.columns.left).toEqual([]);
    expect(keep.items.map((i) => [i.label, i.object, i.kind])).toEqual([
      ["Location", "person", "new"],
      ["Title", "person", "new"],
      ["Company Linkedin URL", "company", "new"],
      ["Fund HQ", "company", "new"],
      ["Total Number of Investments", "company", "new"],
      ["Recent Investments", "company", "new"],
      ["Sectors", "company", "new"],
      ["Stages", "company", "new"],
    ]);
    expect(keep.linkedinOnly).toBe(5);
    expect(keep.budget.person).toEqual({ live: 0, adds: 2, limit: 100 });
    expect(r.batch.counts).toMatchObject({ people: 5, companies: 4 });
    expect(r.batch.rows.find((x) => x.kind === "person")).toMatchObject({ reach: "linkedin", firm: "meadowseed.test" });
  });

  it("with the switch off, reads exactly as before", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const r = await readPaste(ctx, { text: KIT, source: "A test list", from: "box" }, { db, nowMs: T0, fields: true, keepAll: false });
    if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
    expect(r.batch.keep).toBeUndefined();
    expect(r.batch.counts).toMatchObject({ people: 0, companies: 4 });
    expect(r.batch.columns.left).toContain("Title");
  });

  it("is off unless the switch says exactly true", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    vi.stubEnv("PASTE_KEEP_ALL_ENABLED", "yes");
    vi.stubEnv("RAISE_PASTE_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ADD_PERSON_ENABLED", "true");
    const r = await readPaste(ctx, { text: KIT, source: "A test list", from: "box" }, { db, nowMs: T0, fields: true });
    if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
    expect(r.batch.keep).toBeUndefined();
  });

  it("sends Vizzy's meaning check names, types and safe samples only, and turns its match into a question", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addField(ctx, db, "company", "fld_0000000portf", "Portfolio size", "number");
    await addField(ctx, db, "company", "fld_0000000dealn", "Deal notes", "text");
    const prompts: string[] = [];
    const generate = vi.fn(async (prompt: string): Promise<string | null> => {
      prompts.push(prompt);
      const id = /id (c\d+) \| about a firm \| name: Recent Investments/.exec(prompt)?.[1];
      return JSON.stringify({ matches: [{ column: id, field: "fld_0000000dealn" }, { column: "c99", field: "fld_nothere000000" }] });
    });
    const r = await read(KIT, db, { generate: generate as unknown as NonNullable<MeaningDeps["generate"]> });
    if (r.outcome !== "ready") throw new Error("not ready");
    const keep = r.batch.keep!;
    expect(keep.items.find((i) => i.headers.includes("Total Number of Investments"))).toMatchObject({ kind: "existing", fieldLabel: "Portfolio size" });
    expect(keep.items.find((i) => i.headers.includes("Recent Investments"))).toMatchObject({ kind: "ask", fieldLabel: "Deal notes" });
    const p = prompts.join("\n");
    expect(p).not.toMatch(/linkedin\.com|@|meadowseed\.test|jo-example|Jo|Example/);
    expect(p).toContain("Recent Investments");
  });
});

describe("Paste keeps everything: adding", () => {
  it("makes the ticked fields as one change per list, adds LinkedIn only people linked to their firms, and every value", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    expect(add).toMatchObject({ ok: true, added: { people: 5, companies: 4 }, keep: { fieldsMade: 8, joined: 0 } });

    const people = await readFieldList(ctx, "person", db);
    const firms = await readFieldList(ctx, "company", db);
    expect(people.items.map((f) => [f.label, f.type])).toEqual([
      ["Location", "text"],
      ["Title", "text"],
    ]);
    expect(people.items.find((f) => f.label === "Title")!.vizzyReads).toBe(true);
    expect(firms.items.map((f) => [f.label, f.type])).toEqual([
      ["Company Linkedin URL", "link"],
      ["Fund HQ", "text"],
      ["Total Number of Investments", "number"],
      ["Recent Investments", "text"],
      ["Sectors", "multi_select"],
      ["Stages", "multi_select"],
    ]);
    expect(people.rev).toBe(1);
    expect(firms.rev).toBe(1);

    const jo = contact(db, "li:jo-example")!;
    const meadow = deterministicCompanyId(TENANT_ID, "meadowseed.test");
    const byLabel = (list: typeof people, label: string) => list.items.find((f) => f.label === label)!.key;
    expect(jo).toMatchObject({ email: null, linkedin: "https://www.linkedin.com/in/jo-example", reach: "no", companyId: meadow });
    expect(jo.fields).toEqual({ [byLabel(people, "Location")]: "Austin, TX, United States", [byLabel(people, "Title")]: "General Partner" });
    const firm = company(db, "meadowseed.test")!;
    const sectors = firms.items.find((f) => f.label === "Sectors")!;
    expect(firm.fields?.[sectors.key]).toEqual(sectors.options!.filter((o) => ["Fintech", "Health"].includes(o.label)).map((o) => o.id));
    expect(firm.fields?.[byLabel(firms, "Total Number of Investments")]).toBe(212);
    expect(firm.fields?.[byLabel(firms, "Company Linkedin URL")]).toBe("https://www.linkedin.com/company/meadow-seed");
    expect(firm.contactCount).toBe(2);
  });

  it("follows the admin's choices: an unticked column makes no field, a rename is kept, a close match uses the field you have", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addField(ctx, db, "company", "fld_00000000note", "Investment notes", "text");
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const keep = r.batch.keep!;
    const id = (h: string) => keep.items.find((i) => i.headers.includes(h))!.id;
    // One question per field: the first column that looks like it asks, the next is a new field.
    expect(keep.items.find((i) => i.headers.includes("Total Number of Investments"))).toMatchObject({ kind: "ask", fieldLabel: "Investment notes" });
    expect(keep.items.find((i) => i.headers.includes("Recent Investments"))!.kind).toBe("new");
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, {
      keepAll: true,
      db,
      nowMs: T0 + 60_000,
      fields: true,
      choices: { [id("Title")]: { use: "skip" }, [id("Fund HQ")]: { use: "new", label: "Base" }, [id("Total Number of Investments")]: { use: "new" } },
    });
    expect(add).toEqual(expect.objectContaining({ ok: true }));
    const people = await readFieldList(ctx, "person", db);
    const firms = await readFieldList(ctx, "company", db);
    expect(people.items.map((f) => f.label)).toEqual(["Location"]);
    expect(firms.items.map((f) => f.label)).toEqual(expect.arrayContaining(["Base", "Total Number of Investments", "Recent Investments"]));
    expect(firms.items.map((f) => f.label)).not.toContain("Fund HQ");
    expect(company(db, "meadowseed.test")!.fields?.["fld_00000000note"]).toBeUndefined();

    // Left as asked, the close match fills the field you have.
    const db2 = new FakeFirestore();
    seedWorld(db2);
    await addField(ctx, db2, "company", "fld_00000000note", "Recent investments 2026", "text");
    const r2 = await read(KIT, db2);
    if (r2.outcome !== "ready") throw new Error("not ready");
    expect(r2.batch.keep!.items.find((i) => i.headers.includes("Recent Investments"))).toMatchObject({ kind: "ask", fieldLabel: "Recent investments 2026", defaultUse: "existing" });
    await addPasteBatch(ctx, r2.batch.id, r2.batch.rev, { keepAll: true, db: db2, nowMs: T0 + 60_000, fields: true });
    expect(company(db2, "meadowseed.test")!.fields?.["fld_00000000note"]).toBe("Acme, Brightpath, Coastline");
  });

  it("adds missing options to a field you have, with variants as one", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addField(ctx, db, "company", "fld_0000000sectr", "Sectors", "multi_select", ["FinTech", "Health"]);
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { optionsAdded: 1 } });
    const sectors = (await readFieldList(ctx, "company", db)).items.find((f) => f.key === "fld_0000000sectr")!;
    expect(sectors.options!.map((o) => o.label)).toEqual(["FinTech", "Health", "Climate"]);
    expect(company(db, "meadowseed.test")!.fields?.["fld_0000000sectr"]).toEqual([optionId("fld_0000000sectr", 0), optionId("fld_0000000sectr", 1)]);
  });

  it("refuses before writing anything when a list would pass 100 fields in use", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    for (let i = 0; i < FIELD_LIMITS.liveFields - 1; i++) await addField(ctx, db, "person", `fld_${String(i).padStart(12, "0")}`, `Field ${i} zz`, "number");
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    expect(add).toEqual({ ok: false, error: "fields_full" });
    expect(db.dump("contacts")).toHaveLength(0);
    expect(db.dump("companies")).toHaveLength(0);
  });

  it("a second paste fills only what is empty, and changes nothing already there", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const first = await read(KIT, db);
    if (first.outcome !== "ready") throw new Error("not ready");
    await addPasteBatch(ctx, first.batch.id, first.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    const firms = await readFieldList(ctx, "company", db);
    const hq = firms.items.find((f) => f.label === "Fund HQ")!.key;
    // Someone edits a value, and another empties.
    const meadowId = deterministicCompanyId(TENANT_ID, "meadowseed.test");
    const m = company(db, "meadowseed.test")!;
    db.seed("companies", meadowId, { ...m, fields: { ...m.fields, [hq]: "Typed by hand" } });
    const again = await read(KIT, db);
    expect(again.outcome).toBe("nothing_to_add");

    const more = KIT.replace("General Partner", "Managing Partner") + "\nLee,Test,Principal,https://www.linkedin.com/in/lee-test,Cobble Street Capital,cobble.test,,Berlin,,Germany,Berlin,90,Fable,Health,Seed";
    const r = await read(more, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    expect(r.batch.counts).toMatchObject({ people: 1, companies: 1 });
    await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 120_000, fields: true });
    expect(company(db, "meadowseed.test")!.fields?.[hq]).toBe("Typed by hand");
    const people = await readFieldList(ctx, "person", db);
    const title = people.items.find((f) => f.label === "Title")!.key;
    expect(contact(db, "li:jo-example")!.fields?.[title]).toBe("General Partner");
  });

  it("joins a LinkedIn only person to the person with their email when both come on one row", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(
      ctx,
      { email: null, phone: null, firstName: "Jo", lastName: "Example", fields: {}, via: "paste", agreed: null, draftId: null, source: "Earlier", agentActionId: deterministicAgentActionId(TENANT_ID, "paste:x"), linkedin: "linkedin.com/in/jo-example" },
      { db, nowIso: new Date(T0).toISOString() },
    );
    const r = await read("Email,First Name,LinkedIn\njo@example.com,Jo,https://www.linkedin.com/in/jo-example", db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    expect(add).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(contact(db, "li:jo-example")).toBeUndefined();
    expect(contact(db, "jo@example.com")).toMatchObject({ linkedin: "https://www.linkedin.com/in/jo-example" });
    const history = db.dump("ontology_events") as Array<{ personId?: string }>;
    expect(history.some((e) => e.personId === personIdOf(TENANT_ID, "li:jo-example"))).toBe(false);
  });

  /** Jo, kept by LinkedIn only with a room link, and a card whose row brings their email. */
  const joWithLink = async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await addPerson(
      ctx,
      { email: null, phone: null, firstName: "Jo", lastName: "Example", fields: {}, via: "paste", agreed: null, draftId: null, source: "Earlier", agentActionId: deterministicAgentActionId(TENANT_ID, "paste:x"), linkedin: "linkedin.com/in/jo-example" },
      { db, nowIso: new Date(T0).toISOString() },
    );
    const was = personIdOf(TENANT_ID, "li:jo-example");
    const now = personIdOf(TENANT_ID, "jo@example.com");
    const made = await makeRoomLink(ctx, was, { fresh: false }, { db });
    if (!made.ok) throw new Error(made.error);
    await saveRoomQuestion(ctx, { roomLinkId: roomLinkIdOf(made.link.token), personId: was, question: "How many clinics?", reply: "r", outcome: "handed_off", sources: [], trick: false }, { db });
    const r = await read("Email,First Name,LinkedIn,Company Name,Website\njo@example.com,Jo,https://www.linkedin.com/in/jo-example,Meadow Seed Fund,meadowseed.test", db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = () => addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    return { db, was, now, link: made.link, add };
  };

  it("takes their data room link along when a LinkedIn only person is joined, whatever its switches say", async () => {
    const { db, now, link, add } = await joWithLink();
    expect(await add()).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(await readRoomLinks(ctx, db)).toEqual({ [now]: link });
    expect(await getRoomLink(roomTokenHash(link.token), db)).toMatchObject({ tenantId: TENANT_ID, personId: now });
    expect(db.dump("room_questions").map((q) => q.personId)).toEqual([now]);
  });

  it("does the rest and leaves the card open when their data room link can't follow, and a press again takes it along", async () => {
    const { db, now, link, add } = await joWithLink();
    const real = db.collection.bind(db);
    const spy = vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "room_links") throw new Error("UNAVAILABLE");
      return real(name);
    });
    await expect(add()).rejects.toThrow("UNAVAILABLE");
    spy.mockRestore();
    expect(contact(db, "li:jo-example")).toBeUndefined();
    expect(company(db, "meadowseed.test")).toMatchObject({ contactCount: 1 });
    expect(await add()).toMatchObject({ ok: true });
    expect(await readRoomLinks(ctx, db)).toEqual({ [now]: link });
    expect(await getRoomLink(roomTokenHash(link.token), db)).toMatchObject({ personId: now });
    expect(db.dump("contacts")).toHaveLength(1);
  });

  it("keeps nothing of their data room when they are erased as they are joined", async () => {
    const { db, was, now, add } = await joWithLink();
    const real = db.collection.bind(db);
    // The list entries follow first: their record goes just before them.
    const spy = vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "list_entries" && !db.raw("contacts", was)) db.cols.get("contacts")!.delete(now);
      return real(name);
    });
    await add();
    spy.mockRestore();
    const left = JSON.stringify([db.dump("raise_docs"), db.dump("room_links"), db.dump("room_questions")]);
    for (const id of [was, now]) expect(left).not.toContain(id);
  });

  it("another brand's card is gone here, and its records untouched", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const r = await read(KIT, db);
    if (r.outcome !== "ready") throw new Error("not ready");
    const add = await addPasteBatch(other, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 60_000, fields: true });
    expect(add).toEqual({ ok: false, error: "paste_gone" });
    expect(db.dump("contacts")).toHaveLength(0);
    void member;
  });
});
