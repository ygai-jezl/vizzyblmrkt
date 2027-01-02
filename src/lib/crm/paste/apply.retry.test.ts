import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { type FieldListChange, readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { AgentAction } from "@/lib/types/agentAction";
import type { Company } from "@/lib/types/company";
import type { StoredEvent } from "@/lib/types/ontologyEvent";
import { addPasteBatch } from "./apply";
import { type PasteBatchView, readPaste } from "./batch";
import { firestoreSafe } from "./testing/firestoreShape";
import { DONE_WHEN_TSV } from "./testing/samples";
import { addField, F } from "./testing/world";

/**
 * What an add does when a write fails part way: the close tried again, a press again that closes
 * it with nobody added twice, a dismiss that lands while the adds run, and a company a stopped add
 * left without its record.created row.
 */

const trouble = vi.hoisted(() => ({ actedFails: 0, dismissFirst: false, companyRowFailsFor: null as string | null }));

vi.mock("@/lib/tenant", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...real,
    transitionAgentAction: vi.fn(async (...args: Parameters<typeof real.transitionAgentAction>) => {
      const [c, id, t, opts] = args;
      if (t.to === "acted" && trouble.dismissFirst) {
        trouble.dismissFirst = false;
        await real.transitionAgentAction(c, id, { to: "declined", reason: "dismissed", by: { type: "member", id: "usr_2" }, at: t.at, expectRev: t.expectRev, clearDetails: true }, opts);
      }
      if (t.to === "acted" && trouble.actedFails > 0) {
        trouble.actedFails -= 1;
        throw Object.assign(new Error("UNAVAILABLE"), { code: 14 });
      }
      return real.transitionAgentAction(...args);
    }),
    appendEvents: vi.fn(async (...args: Parameters<typeof real.appendEvents>) => {
      if (trouble.companyRowFailsFor && args[1].some((e) => e.subject.id === trouble.companyRowFailsFor)) throw Object.assign(new Error("UNAVAILABLE"), { code: 14 });
      return real.appendEvents(...args);
    }),
  };
});

const company = (db: FakeFirestore, domain: string) => db.raw("companies", deterministicCompanyId(TENANT_ID, domain)) as unknown as Company | undefined;
const created = (db: FakeFirestore) => (db.dump("ontology_events") as unknown as StoredEvent[]).filter((e) => e.kind === "record.created");
const action = (db: FakeFirestore, id: string) => db.raw("agent_actions", id) as unknown as AgentAction;

function seeded(): FakeFirestore {
  const db = new FakeFirestore();
  seedWorld(db);
  return db;
}

async function pasted(db = seeded(), text = DONE_WHEN_TSV, fields = false) {
  const r = await readPaste(ctx, { text, source: "Our advisers' sheet", from: "box" }, { db, nowMs: T0, fields });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return { db, id: r.batch.id, rev: r.batch.rev };
}

beforeEach(() => {
  trouble.actedFails = 0;
  trouble.dismissFirst = false;
  trouble.companyRowFailsFor = null;
});

describe("addPasteBatch when a write fails", () => {
  it("tries the close once more, and closes the card with its rows cleared", async () => {
    const { db, id, rev } = await pasted();
    trouble.actedFails = 1;
    expect(await addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 60_000 })).toMatchObject({ ok: true, added: { people: 10, companies: 3 } });
    expect(action(db, id)).toMatchObject({ state: "acted", proposal: null, basis: null });
  });

  it("throws when the close fails twice, leaving the card open, and a press again closes it with nobody added twice", async () => {
    const { db, id, rev } = await pasted();
    trouble.actedFails = 2;
    await expect(addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 60_000 })).rejects.toThrow("UNAVAILABLE");
    expect(action(db, id)).toMatchObject({ state: "proposed", rev });
    expect(action(db, id).proposal).not.toBeNull();
    expect(db.dump("contacts")).toHaveLength(10);

    const again = await addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 120_000 });
    expect(again).toEqual({ ok: true, added: { people: 0, companies: 0 }, already: { people: 10, companies: 3 }, fieldsNotSaved: 0 });
    expect(action(db, id)).toMatchObject({ state: "acted", proposal: null, basis: null });
    expect(db.dump("contacts")).toHaveLength(10);
    expect(db.dump("companies")).toHaveLength(3);
    expect(created(db)).toHaveLength(13);
  });

  it("answers its counts when the card was dismissed while the adds ran, and the rows stay cleared", async () => {
    const { db, id, rev } = await pasted();
    trouble.dismissFirst = true;
    expect(await addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 60_000 })).toMatchObject({ ok: true, added: { people: 10, companies: 3 } });
    expect(action(db, id)).toMatchObject({ state: "declined", declined: { reason: "dismissed" }, proposal: null, basis: null });
  });

  it("finishes a company a stopped add left without its row, at the company's own time, and keeps its fields", async () => {
    const db = seeded();
    await addField(ctx, db, "company", F.hq, "Fund HQ", "text");
    const text = ["Website\tCompany\tFund HQ", "meadow-seed.test\tMeadow Seed Fund\tLeeds", "oak-lane-lenders.test\tOak Lane Lenders\tYork"].join("\n");
    const { id, rev } = await pasted(db, text, true);
    const meadow = deterministicCompanyId(TENANT_ID, "meadow-seed.test");
    trouble.companyRowFailsFor = meadow;
    trouble.actedFails = 2;
    await expect(addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 60_000, fields: true })).rejects.toThrow("UNAVAILABLE");
    expect(company(db, "meadow-seed.test")).toMatchObject({ fields: { [F.hq]: "Leeds" } });
    expect(created(db).filter((e) => e.subject.id === meadow)).toHaveLength(0);
    const changesBefore = (db.dump("ontology_events") as unknown as StoredEvent[]).filter((e) => e.kind === "record.field_changed").length;

    trouble.companyRowFailsFor = null;
    const again = await addPasteBatch(ctx, id, rev, { db, nowMs: T0 + 120_000, fields: true });
    expect(again).toEqual({ ok: true, added: { people: 0, companies: 1 }, already: { people: 0, companies: 1 }, fieldsNotSaved: 0 });
    const row = created(db).filter((e) => e.subject.id === meadow);
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ at: company(db, "meadow-seed.test")!.createdAt, agentActionId: id, properties: { via: "paste", source: "Our advisers' sheet" } });
    // Its fields were already set by the first press, so they are left as they are.
    expect((db.dump("ontology_events") as unknown as StoredEvent[]).filter((e) => e.kind === "record.field_changed")).toHaveLength(changesBefore);
    expect(action(db, id)).toMatchObject({ state: "acted", proposal: null });
    expect(firestoreSafe([...db.dump("companies"), ...db.dump("agent_actions"), ...db.dump("ontology_events")])).toBeNull();
  });

  it("uses the fields a stopped add of the card made, a question's too, and makes no field twice", async () => {
    const db = seeded();
    await addField(ctx, db, "company", F.hq, "Country", "text");
    // Country focus is asked against Country, starting at a field of its own.
    const LIST = "Firm,Website,Country focus,Sector\nHarbour Row,harbourrow.test,Spain,Home\nOak Lane,oaklane.test,Kenya,Food";
    const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const card = await readPaste(ctx, { text: LIST, source: "A test list", from: "box" }, deps(0));
    if (!card.ok || card.outcome !== "ready") throw new Error("not ready");
    expect(card.batch.keep!.items.map((i) => [i.label, i.kind, i.defaultUse])).toEqual([["Country focus", "ask", "new"], ["Sector", "new", "new"]]);
    trouble.actedFails = 2;
    await expect(addPasteBatch(ctx, card.batch.id, card.batch.rev, deps(60_000))).rejects.toThrow("UNAVAILABLE");
    const made = (await readFieldList(ctx, "company", db)).items;
    expect(made.map((f) => f.label)).toEqual(["Country", "Country focus", "Sector"]);

    expect(await addPasteBatch(ctx, card.batch.id, card.batch.rev, deps(120_000))).toMatchObject({ ok: true, keep: { fieldsMade: 0, notKept: 0 } });
    expect((await readFieldList(ctx, "company", db)).items).toEqual(made);
    expect(company(db, "harbourrow.test")!.fields).toEqual({ [made[1]!.key]: "Spain", [made[2]!.key]: "Home" });
    expect(action(db, card.batch.id)).toMatchObject({ state: "acted" });
  });

  it("adds a card that waited while another made the same field, and still refuses a name the admin typed that is taken", async () => {
    const db = seeded();
    await addField(ctx, db, "company", F.hq, "Headquarters", "text");
    const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const card = async (text: string, at: number) => {
      const r = await readPaste(ctx, { text, source: `A list at ${at}`, from: "box" }, deps(at));
      if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
      return r.batch;
    };
    const one = await card("Firm,Website,Country\nHarbour Row,harbourrow.test,Spain", 0);
    const two = await card("Firm,Website,Country\nOak Lane,oaklane.test,Kenya", 1000);
    const three = await card("Firm,Website,Country\nMill Gate,millgate.test,France", 2000);
    expect(await addPasteBatch(ctx, one.id, one.rev, deps(60_000))).toMatchObject({ ok: true, keep: { fieldsMade: 1 } });
    expect(await addPasteBatch(ctx, two.id, two.rev, deps(61_000))).toMatchObject({ ok: true, keep: { fieldsMade: 0 } });
    const list = (await readFieldList(ctx, "company", db)).items;
    expect(list.map((f) => f.label)).toEqual(["Headquarters", "Country"]);
    expect(company(db, "oaklane.test")!.fields).toEqual({ [list[1]!.key]: "Kenya" });

    const id = three.keep!.items[0]!.id;
    const typed = (label: string, at: number) => addPasteBatch(ctx, three.id, three.rev, { ...deps(at), choices: { [id]: { use: "new" as const, label } } });
    expect(await typed("Countries", 62_000)).toEqual({ ok: false, error: "name_taken", items: [id] });
    expect(company(db, "millgate.test")).toBeUndefined();
    expect(await typed("Where they are", 63_000)).toMatchObject({ ok: true, keep: { fieldsMade: 1 } });
  });

  describe("a card that waited while another made a field that means the same", () => {
    type Choice = { use: "new"; label?: string };
    /** Both cards are read before either is added, then added in turn: with an answer about the first column of the second list, or of both. */
    const inTurn = async (lists: readonly [string, string], choices?: Choice, both?: Choice, db = seeded(), between = async () => {}) => {
      const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
      const cards: PasteBatchView[] = [];
      for (const [i, text] of lists.entries()) {
        const r = await readPaste(ctx, { text, source: `List ${i}`, from: "box" }, deps(i * 1000));
        if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
        cards.push(r.batch);
      }
      const answers = (i: number, c?: Choice) => (c ? { choices: { [cards[i]!.keep!.items[0]!.id]: c } } : {});
      expect(await addPasteBatch(ctx, cards[0]!.id, cards[0]!.rev, { ...deps(60_000), ...answers(0, both) })).toMatchObject({ ok: true, keep: { notKept: 0 } });
      await between();
      expect(await addPasteBatch(ctx, cards[1]!.id, cards[1]!.rev, { ...deps(61_000), ...answers(1, choices ?? both) })).toMatchObject({ ok: true, keep: { notKept: 0 } });
      const labels = async (object: "company" | "person") => (await readFieldList(ctx, object, db)).items.map((f) => f.label);
      const firms = (await readFieldList(ctx, "company", db)).items;
      const oak = company(db, "oaklane.test")?.fields ?? {};
      return { companies: await labels("company"), people: await labels("person"), oak: Object.fromEntries(Object.entries(oak).map(([k, v]) => [firms.find((f) => f.key === k)!.label, v])) };
    };
    const firms = (header: string, one: string, two: string) => [`Website,${header}`, `harbourrow.test,${one}`].join("\n").concat(two ? `\nmillgate.test,${two}` : "");
    const oak = (header: string, value: string) => `Website,${header}\noaklane.test,${value}`;

    it.each([
      ["HQ", "Headquarters", "Leeds", "York"],
      ["Headquarters", "HQ", "Leeds", "York"],
      ["Cheque size", "Check size", "£25k to £50k", "£100k"],
      ["Fund size", "AUM", "About £10m", "About £40m"],
      ["Town", "City", "Leeds", "York"],
      ["Stage focus", "Round", "Seed", "Series A"],
    ])("uses it, as the same list pasted then would: %s for %s", async (first, second, one, two) => {
      expect(await inTurn([firms(first, one, ""), oak(second, two)])).toMatchObject({ companies: [first], oak: { [first]: two } });
    });

    it("does so on People, and not for one that would be asked about", async () => {
      expect((await inTurn(["Email,Stage\njo@example.com,Seed", "Email,Round\nkim@example.com,Series A"])).people).toEqual(["Stage (text)"]);
      // A firm's Stage can be where it is with you.
      expect((await inTurn([firms("Stage", "Seed", ""), oak("Round", "Series A")])).companies).toEqual(["Stage", "Round"]);
      // Where someone is, and where their firm is.
      expect((await inTurn(["Email,Fund HQ\njo@example.com,Leeds", "Email,Location\nkim@example.com,York"])).people).toEqual(["Fund HQ", "Location"]);
    });

    it("makes its own when that one can't hold what it says, is another column's, or the admin named theirs", async () => {
      expect(await inTurn([firms("Cheque size", "5000", "7000"), oak("Check size", "About £40k")])).toMatchObject({ companies: ["Cheque size", "Check size"], oak: { "Check size": "About £40k" } });
      expect(await inTurn([firms("Headquarters", "Leeds", "Bath"), oak("HQ,Headquarters", "York,Hull")])).toMatchObject({ companies: ["Headquarters", "HQ"], oak: { HQ: "York", Headquarters: "Hull" } });
      expect(await inTurn([firms("Headquarters", "Leeds", ""), oak("HQ", "York")], { use: "new", label: "HQ" })).toMatchObject({ companies: ["Headquarters", "HQ"], oak: { HQ: "York" } });
    });

    it("gives it to one column of the card, and a person's column of its name is another list's", async () => {
      expect(await inTurn([firms("Headquarters", "Leeds", "Bath"), oak("HQ,Based in", "York,Hull")])).toMatchObject({ companies: ["Headquarters", "Based in"], oak: { Headquarters: "York", "Based in": "Hull" } });
      const mixed = "Name,Email,Company,Website,City,Country,HQ\nJo Example,jo@example.com,Oak Lane,oaklane.test,Leeds,Kenya,York";
      expect(await inTurn([firms("Location", "Leeds", "Bath"), mixed])).toMatchObject({ companies: ["Location"], people: ["Location"], oak: { Location: "York" } });
    });

    it("makes a new field where a question was answered with one, on both cards", async () => {
      const db = seeded();
      await addField(ctx, db, "company", F.hq, "First cheque", "text");
      expect(await inTurn([firms("Cheque size", "About £10k", ""), oak("Typical cheque", "About £40k")], undefined, { use: "new" }, db)).toMatchObject({ companies: ["First cheque", "Cheque size", "Typical cheque"], oak: { "Typical cheque": "About £40k" } });
    });

    it("keeps the card's word about a field that was there when it was read, whatever it is called since", async () => {
      const db = seeded();
      const change = async (to: FieldListChange) => {
        const { rev } = await readFieldList(ctx, "company", db);
        const saved = await saveFieldListChange(ctx, "company", { baseRev: rev, change: to, by: { type: "member", id: "usr_1" }, newFieldId: () => F.hq, nowIso: new Date(T0 - 60_000).toISOString() }, db);
        expect(saved.ok).toBe(true);
      };
      await change({ op: "add", label: "Came from", type: "text" });
      const renamed = () => change({ op: "rename", key: F.hq, label: "Headquarters" });
      expect(await inTurn([firms("Score", "5", "7"), oak("HQ", "York")], undefined, undefined, db, renamed)).toMatchObject({ companies: ["Headquarters", "Score", "HQ"], oak: { HQ: "York" } });
    });
  });

  it("refuses Countries once another card has made Country: where a firm works never goes in where it is", async () => {
    const lists = [["Country", "harbourrow.test,Spain"], ["Countries", "millgate.test,Kenya; Norway"]] as const;
    for (const [[first, one], [second, two]] of [lists, [lists[1], lists[0]] as const]) {
      const db = seeded();
      const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
      const card = async (text: string, at: number) => {
        const r = await readPaste(ctx, { text, source: `A list at ${at}`, from: "box" }, deps(at));
        if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
        return r.batch;
      };
      const [a, b] = [await card(`Website,${first}\n${one}`, 0), await card(`Website,${second}\n${two}`, 1000)];
      expect(await addPasteBatch(ctx, a.id, a.rev, deps(60_000))).toMatchObject({ ok: true, keep: { fieldsMade: 1 } });
      const id = b.keep!.items[0]!.id;
      expect(await addPasteBatch(ctx, b.id, b.rev, deps(61_000)), second).toEqual({ ok: false, error: "name_taken", items: [id] });
      expect(await addPasteBatch(ctx, b.id, b.rev, { ...deps(62_000), choices: { [id]: { use: "new", label: "Where else" } } })).toMatchObject({ ok: true, keep: { fieldsMade: 1, notKept: 0 } });
    }
  });

  it.each([
    ["a firm's Regions in its Region", ["Website,Region", "harbourrow.test,Wales"], ["Website,Regions", "millgate.test,Kent"]],
    ["someone's Countries in their Country", ["Email,Country", "jo@example.com,Spain"], ["Email,Countries", "kim@example.com,Norway"]],
  ])("still puts %s, once another card has made it", async (_what, first, second) => {
    const db = seeded();
    const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const cards = [];
    for (const [i, list] of [first, second].entries()) {
      const r = await readPaste(ctx, { text: list.join("\n"), source: `List ${i}`, from: "box" }, deps(i * 1000));
      if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
      cards.push(r.batch);
    }
    for (const [i, fieldsMade] of [1, 0].entries()) {
      expect(await addPasteBatch(ctx, cards[i]!.id, cards[i]!.rev, deps(60_000 + i * 1000))).toMatchObject({ ok: true, keep: { fieldsMade, notKept: 0 } });
    }
  });

  it("refuses a name another card took meanwhile for a field that can't hold these values, and adds nothing", async () => {
    const db = seeded();
    const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const card = async (text: string, at: number) => {
      const r = await readPaste(ctx, { text, source: `A list at ${at}`, from: "box" }, deps(at));
      if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
      return r.batch;
    };
    // Both cards are read before either is added: Score is a number on one and words on the other.
    const numbers = await card("Website,Score\nharbourrow.test,5\noaklane.test,7", 0);
    const words = await card("Website,Score\nmillgate.test,Warm\nelmyard.test,Cold", 1000);
    const more = await card("Website,Score\nfennelstreet.test,9", 2000);
    expect(await addPasteBatch(ctx, numbers.id, numbers.rev, deps(60_000))).toMatchObject({ ok: true, keep: { fieldsMade: 1 } });
    const id = words.keep!.items[0]!.id;
    expect(await addPasteBatch(ctx, words.id, words.rev, deps(61_000))).toEqual({ ok: false, error: "name_taken", items: [id] });
    expect(company(db, "millgate.test")).toBeUndefined();
    // Under a name of its own it goes in, and one the field can hold uses it.
    expect(await addPasteBatch(ctx, words.id, words.rev, { ...deps(62_000), choices: { [id]: { use: "new", label: "Warmth" } } })).toMatchObject({ ok: true, keep: { fieldsMade: 1, notKept: 0 } });
    expect(await addPasteBatch(ctx, more.id, more.rev, deps(63_000))).toMatchObject({ ok: true, keep: { fieldsMade: 0, notKept: 0 } });
    expect((await readFieldList(ctx, "company", db)).items.map((f) => [f.label, f.type])).toEqual([["Score", "number"], ["Warmth", "text"]]);
  });

  it("adds the choices a list made meanwhile lacks, when it is the same kind of field", async () => {
    const db = seeded();
    const deps = (at: number) => ({ db, nowMs: T0 + at, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const list = (from: number, choices: string[]) => ["Website,Group", ...Array.from({ length: 9 }, (_, i) => `firm${from + i}.test,${choices[i % choices.length]}`)].join("\n");
    const cards = [];
    for (const [i, text] of [list(0, ["Shops", "Clinics"]), list(20, ["Kilns", "Looms"])].entries()) {
      const r = await readPaste(ctx, { text, source: `List ${i}`, from: "box" }, deps(i * 1000));
      if (!r.ok || r.outcome !== "ready") throw new Error("not ready");
      expect(r.batch.keep!.items.map((x) => x.type)).toEqual(["select"]);
      cards.push(r.batch);
    }
    expect(await addPasteBatch(ctx, cards[0]!.id, cards[0]!.rev, deps(60_000))).toMatchObject({ ok: true, keep: { fieldsMade: 1 } });
    expect(await addPasteBatch(ctx, cards[1]!.id, cards[1]!.rev, deps(61_000))).toMatchObject({ ok: true, keep: { fieldsMade: 0, optionsAdded: 2, notKept: 0 } });
    expect((await readFieldList(ctx, "company", db)).items.map((f) => f.options?.map((o) => o.label))).toEqual([["Shops", "Clinics", "Kilns", "Looms"]]);
  });

  it("counts a pasted company from a list with another source as already here, and writes it no row", async () => {
    const db = seeded();
    const first = await pasted(db, "Website\nmeadow-seed.test");
    const second = await readPaste(ctx, { text: "Website\nmeadow-seed.test", source: "Another sheet", from: "box" }, { db, nowMs: T0 });
    if (!second.ok || second.outcome !== "ready") throw new Error("not ready");
    await addPasteBatch(ctx, first.id, first.rev, { db, nowMs: T0 + 60_000 });
    const r = await addPasteBatch(ctx, second.batch.id, second.batch.rev, { db, nowMs: T0 + 120_000 });
    expect(r).toMatchObject({ ok: true, added: { companies: 0 }, already: { companies: 1 } });
    expect(created(db)).toHaveLength(1);
  });
});
