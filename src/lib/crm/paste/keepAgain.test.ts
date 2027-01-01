import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList } from "@/lib/audience/fieldList";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import type { RecordFieldObject } from "@/lib/types/recordField";
import { addPasteBatch } from "./apply";
import { readPaste, type PasteDeps } from "./batch";
import { addField } from "./testing/world";
import { applyRaiseSetup } from "@/lib/raise/pipeline/setup";

/**
 * One list, pasted again: the fields its first paste made are the ones its second fills. So the same
 * list twice adds nothing, one more row adds only that row, and no two facts ever end up in one field.
 * Made-up firms and people only.
 */

const deps = (db: FakeFirestore, at: number): PasteDeps => ({ db, nowMs: at, fields: true, keepAll: true, columnCheck: true, meaning: false });

function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  let at = T0;
  const read = async (text: string) => {
    const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, deps(db, (at += 60_000)));
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r;
  };
  /** Add it as the card starts, or with every question answered one way. */
  const add = async (text: string, use?: "existing" | "new") => {
    const r = await read(text);
    if (r.outcome !== "ready") throw new Error(r.outcome);
    const asked = use ? r.batch.keep!.items.filter((i) => i.kind === "ask") : [];
    const done = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { ...deps(db, (at += 1000)), choices: Object.fromEntries(asked.map((i) => [i.id, { use: use! }])) });
    if (!done.ok) throw new Error(JSON.stringify(done));
    return done;
  };
  /** What each record holds, by the names of its fields. */
  const holds = async (object: RecordFieldObject, keys: readonly string[]) => {
    const list = (await readFieldList(ctx, object, db)).items;
    return keys.map((k) => {
      const row = object === "company" ? db.raw("companies", deterministicCompanyId(TENANT_ID, k)) : db.raw("contacts", personIdOf(TENANT_ID, k));
      return Object.fromEntries(Object.entries((row?.fields ?? {}) as Record<string, unknown>).map(([id, v]) => [list.find((f) => f.key === id)!.label, v]));
    });
  };
  return { db, read, add, holds };
}

/** Each list: its header, two rows and what they hold, then one more row and what that holds. */
const FIRMS: ReadonlyArray<{ what: string; header: string; rows: readonly [string, string, string]; hold: ReadonlyArray<Record<string, string | number>> }> = [
  {
    what: "its head office, where else it is and how many places it has",
    header: "HQ,Location,Locations",
    rows: ["Leeds,Oslo,3", "York,Rome,5", "Bath,Lima,12"],
    hold: [{ HQ: "Leeds", Location: "Oslo", "Locations (number)": 3 }, { HQ: "York", Location: "Rome", "Locations (number)": 5 }, { HQ: "Bath", Location: "Lima", "Locations (number)": 12 }],
  },
  {
    what: "the countries it works in and a Country nobody filled",
    header: "Country,Countries",
    rows: [",Kenya", ",Chile", ",Peru"],
    hold: [{ "Countries (text)": "Kenya" }, { "Countries (text)": "Chile" }, { "Countries (text)": "Peru" }],
  },
  {
    what: "the money it manages and the size of its fund",
    header: "AUM,Fund size",
    rows: ["£200m,£50m", "£900m,£120m", "£300m,£75m"],
    hold: [{ AUM: "£200m", "Fund size": "£50m" }, { AUM: "£900m", "Fund size": "£120m" }, { AUM: "£300m", "Fund size": "£75m" }],
  },
  {
    what: "the fund's own headquarters, last",
    header: "Fund HQ,Headquarters",
    rows: ["Leeds,Austin", "York,Boston", "Bath,Denver"],
    hold: [{ "Fund HQ": "Leeds", Headquarters: "Austin" }, { "Fund HQ": "York", Headquarters: "Boston" }, { "Fund HQ": "Bath", Headquarters: "Denver" }],
  },
  {
    what: "its companies and its latest investments",
    header: "Portfolio companies,Recent investments",
    rows: ["Mill Works,Oak Works", "Elm Works,Ash Works", "Fir Works,Yew Works"],
    hold: [{ "Portfolio companies": "Mill Works", "Recent investments": "Oak Works" }, { "Portfolio companies": "Elm Works", "Recent investments": "Ash Works" }, { "Portfolio companies": "Fir Works", "Recent investments": "Yew Works" }],
  },
  {
    what: "a header that is another's with Investor before it",
    header: "Investor type,Type",
    rows: ["VC,Fund", "Angel,Club", "Family,Office"],
    hold: [{ "Investor type": "VC", Type: "Fund" }, { "Investor type": "Angel", Type: "Club" }, { "Investor type": "Family", Type: "Office" }],
  },
  {
    what: "where it is based and the countries it works in, with none on the last row",
    header: "City,Country,Countries",
    rows: ["Leeds,United Kingdom,Kenya", "Austin,United States,Chile", "York,United Kingdom,"],
    hold: [{ City: "Leeds", Country: "United Kingdom", "Countries (text)": "Kenya" }, { City: "Austin", Country: "United States", "Countries (text)": "Chile" }, { City: "York", Country: "United Kingdom" }],
  },
  {
    what: "its state and the regions it works in, with none on the last row",
    header: "City,State,Country,Regions",
    rows: ["Austin,TX,United States,North America", "Boston,MA,United States,Europe", "Portland,OR,United States,"],
    hold: [{ City: "Austin", State: "TX", Country: "United States", Regions: "North America" }, { City: "Boston", State: "MA", Country: "United States", Regions: "Europe" }, { City: "Portland", State: "OR", Country: "United States" }],
  },
  {
    what: "one country and several",
    header: "Country,Countries",
    rows: ["United Kingdom,Kenya", "United States,Chile", "Spain,Peru"],
    hold: [{ Country: "United Kingdom", "Countries (text)": "Kenya" }, { Country: "United States", "Countries (text)": "Chile" }, { Country: "Spain", "Countries (text)": "Peru" }],
  },
  {
    what: "a column of its own for where it is based, beside its city",
    header: "City,HQ",
    rows: ["Leeds,Austin", "York,Boston", "Bath,Denver"],
    hold: [{ City: "Leeds", HQ: "Austin" }, { City: "York", HQ: "Boston" }, { City: "Bath", HQ: "Denver" }],
  },
  {
    what: "an empty column before one that means the same",
    header: "Invests at,Stage of investment",
    rows: [",Seed", ",Growth", ",Scaling"],
    hold: [{ "Stage of investment": "Seed" }, { "Stage of investment": "Growth" }, { "Stage of investment": "Scaling" }],
  },
  {
    what: "the rounds under two headings of one name, beside a third of its own",
    header: "Invests at,Stages,Stage",
    rows: ["Idea,Seed,Seed", "Prototype,,Growth", "Launched,Scaling,"],
    hold: [{ "Invests at": "Idea", Stages: "Seed" }, { "Invests at": "Prototype", Stages: "Growth" }, { "Invests at": "Launched", Stages: "Scaling" }],
  },
  {
    what: "a name Paste a list doesn't know, beside a typed one",
    header: "First cheque,Cheque size,Average check",
    rows: ["£50k,£100k,£20", "£25k,£75k,£40", "£30k,£60k,£35"],
    hold: [{ "First cheque": "£50k", "Cheque size": "£100k", "Average check": "£20" }, { "First cheque": "£25k", "Cheque size": "£75k", "Average check": "£40" }, { "First cheque": "£30k", "Cheque size": "£60k", "Average check": "£35" }],
  },
];

describe("a list of firms pasted again", () => {
  const SITES = ["harbourrow.test", "oaklane.test", "millgate.test"];
  const text = (l: (typeof FIRMS)[number], rows: number) => [`Firm,Website,${l.header}`, ...l.rows.slice(0, rows).map((r, i) => `Firm ${i},${SITES[i]},${r}`)].join("\n");

  it.each(FIRMS)("keeps $what apart, twice over and with a row more", async (l) => {
    const { read, add, holds } = world();
    expect((await add(text(l, 2))).keep).toMatchObject({ notKept: 0 });
    expect(await holds("company", SITES.slice(0, 2))).toEqual(l.hold.slice(0, 2));
    expect((await read(text(l, 2))).outcome).toBe("nothing_to_add");
    expect(await add(text(l, 3))).toMatchObject({ added: { companies: 1 }, keep: { fieldsMade: 0, notKept: 0, filled: { companies: 0, values: 0 } } });
    expect(await holds("company", SITES)).toEqual(l.hold);
  });

  it("keeps the same to its fields when its columns come in another order", async () => {
    const { add, holds } = world();
    await add("Firm,Website,AUM,Fund size\nHarbour Row,harbourrow.test,£200m,£50m\nOak Lane,oaklane.test,£900m,£120m");
    await add("Firm,Website,Fund size,AUM\nMill Gate,millgate.test,£75m,£300m\nElm Yard,elmyard.test,£10m,£20m");
    expect(await holds("company", ["millgate.test", "elmyard.test"])).toEqual([{ "Fund size": "£75m", AUM: "£300m" }, { "Fund size": "£10m", AUM: "£20m" }]);
  });
});

describe("two long headings that begin alike", () => {
  // As far as a field's name goes, both are the question.
  const ASKED = "What do you usually ask founders for before a first meeting?";
  it.each([
    ["the longer one first", `${ASKED} (numbers so far),${ASKED} (deck)`],
    ["the shorter one first", `${ASKED} (deck),${ASKED} (numbers so far)`],
  ])("keep a field each on every list with them: %s", async (_, header) => {
    const { read, add, holds } = world();
    const list = (...rows: string[]) => [`Firm,Website,${header}`, ...rows].join("\n");
    const [ONE, TWO] = ["Harbour Row,harbourrow.test,Yes always,Not often", "Moss Point,mosspoint.test,Yes always,Not often"];
    expect((await add(list(ONE!))).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    // The names can't tell them apart, so the list's order does.
    expect((await add(list(TWO!))).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    const [first, second] = await holds("company", ["harbourrow.test", "mosspoint.test"]);
    expect(first).toEqual({ [ASKED]: "Yes always", [`${ASKED.slice(0, 53)} (text)`]: "Not often" });
    expect(second).toEqual(first);
    expect((await read(list(ONE!, TWO!))).outcome).toBe("nothing_to_add");
  });
});

describe("why a column goes to a field", () => {
  it("is said of its own name, also when a field goes by one with a type after it", async () => {
    const w = world();
    for (const [i, label] of ["Headquarters", "Fund size", "Event notes", "Type"].entries()) await addField(ctx, w.db, "company", `fld_0000000why0${i}`, label, "text");
    await addField(ctx, w.db, "company", "fld_0000000why04", "Score", "number");
    const list = (...rows: string[]) => ["Firm,Website,HQ,AUM,Investor event,Investor type,Score", ...rows].join("\n");
    const first = "Harbour Row,harbourrow.test,Leeds,£200m,Shop fair,Angel group,Good";
    await w.add(list(first));
    const { batch } = (await w.read(list(first, "Oak Lane,oaklane.test,York,£900m,Trade day,Fund,Fair"))) as { batch: { keep: { items: Array<{ fieldLabel: string; why: string }> } } };
    expect(batch.keep.items.map((i) => [i.fieldLabel, i.why])).toEqual([
      ["Headquarters", "HQ and Headquarters both name where it is based."],
      ["Fund size", "AUM and Fund size both name the money it manages."],
      ["Event notes", 'Both names share the word "event".'],
      ["Type", "Same name as your field Type."],
      ["Score (text)", "Score (text) was made for Score by an earlier paste."],
    ]);
  });
});

describe("a list of people pasted again", () => {
  it.each([
    ["Role,Title", ["Lead,Partner", "Scout,Principal", "Chair,Founder"], [{ Role: "Lead", Title: "Partner" }, { Role: "Scout", Title: "Principal" }, { Role: "Chair", Title: "Founder" }]],
    ["Title,Role", ["Partner,Lead", "Principal,Scout", "Founder,Chair"], [{ Title: "Partner", Role: "Lead" }, { Title: "Principal", Role: "Scout" }, { Title: "Founder", Role: "Chair" }]],
    ["First check-in,Average ticket", ["2026-01-02,£20", "2026-02-03,£40", "2026-03-04,£60"], [{ "First check-in": "2026-01-02", "Average ticket": "£20" }, { "First check-in": "2026-02-03", "Average ticket": "£40" }, { "First check-in": "2026-03-04", "Average ticket": "£60" }]],
    // The investor board has a Stage and a Cheque, so one it couldn't use has its type after its name.
    ["Round,Stage", ["Seed,Pre-seed", "Series A,Seed", "Series B,Series A"], [{ Round: "Seed", "Stage (text)": "Pre-seed" }, { Round: "Series A", "Stage (text)": "Seed" }, { Round: "Series B", "Stage (text)": "Series A" }]],
    ["Stage,Invests at", ["Seed,Pre-seed", "Series A,Seed", "Series B,Series A"], [{ "Stage (text)": "Seed", "Invests at": "Pre-seed" }, { "Stage (text)": "Series A", "Invests at": "Seed" }, { "Stage (text)": "Series B", "Invests at": "Series A" }]],
    ["Check size,Cheque", ["£20k,£25k", "£40k,£50k", "£60k,£75k"], [{ "Check size": "£20k", "Cheque (text)": "£25k" }, { "Check size": "£40k", "Cheque (text)": "£50k" }, { "Check size": "£60k", "Cheque (text)": "£75k" }]],
    ["Cheque,Cheque size", ["£20k,£25k", "£40k,£50k", "£60k,£75k"], [{ "Cheque (text)": "£20k", "Cheque size": "£25k" }, { "Cheque (text)": "£40k", "Cheque size": "£50k" }, { "Cheque (text)": "£60k", "Cheque size": "£75k" }]],
  ])("keeps %s apart, twice over, with somebody new by themselves and with a row more", async (header, rows, hold) => {
    const { read, add, holds } = world();
    const people = ["jo@example.com", "kim@example.com", "lee@example.com"];
    const text = (to: number, from = 0) => [`Email,${header}`, ...rows.slice(from, to).map((r, i) => `${people[from + i]},${r}`)].join("\n");
    await add(text(2));
    expect(await holds("person", people.slice(0, 2))).toEqual(hold.slice(0, 2));
    expect((await read(text(2))).outcome).toBe("nothing_to_add");
    expect(await read(text(3, 2))).toMatchObject({ batch: { keep: { items: Object.keys(hold[0]!).map((fieldLabel) => ({ kind: "existing", fieldLabel })) } } });
    expect(await add(text(3))).toMatchObject({ added: { people: 1 }, keep: { fieldsMade: 0, notKept: 0, filled: { people: 0, values: 0 } } });
    expect(await holds("person", people)).toEqual(hold);
  });
});

describe("a brand's own field that can't hold a list's values", () => {
  it("gets one beside it, once: the next paste fills the one the first made", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000chequ", "Min cheque", "number");
    await addField(ctx, db, "company", "fld_0000000locat", "Location", "select", ["UK", "US", "Germany"]);
    const LIST = "Firm,Website,Min cheque,Location\nHarbour Row,harbourrow.test,About £50k,Spain\nOak Lane,oaklane.test,About £20k,Kenya\nMill Gate,millgate.test,About £10k,France";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    const made = { "Min cheque (text)": "About £50k", "Location (text)": "Spain" };
    expect((await holds("company", ["harbourrow.test"]))[0]).toEqual(made);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
    expect(await add(`${LIST}\nElm Yard,elmyard.test,About £5k,Chile`)).toMatchObject({ added: { companies: 1 }, keep: { fieldsMade: 0, filled: { companies: 0 } } });
    expect((await holds("company", ["elmyard.test"]))[0]).toEqual({ "Min cheque (text)": "About £5k", "Location (text)": "Chile" });
  });

  it("gets one with a number after its name when the one with a type is taken as well", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000score", "Score", "number");
    await addField(ctx, db, "company", "fld_000000score2", "Score (text)", "select", ["Gold", "Silver"]);
    const LIST = "Firm,Website,Score\nHarbour Row,harbourrow.test,Good\nOak Lane,oaklane.test,Fair";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ "Score (text) 2": "Good" }, { "Score (text) 2": "Fair" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
    // By its name alone, too: none of these firms is here.
    const other = await read("Firm,Website,Score\nElm Yard,elmyard.test,Poor");
    expect(other.outcome === "ready" && other.batch.keep!.items).toMatchObject([{ kind: "existing", fieldLabel: "Score (text) 2" }]);
  });

  it("gets one that takes the rest of the list too, though another field could hold that part", async () => {
    const { db, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000stage", "Stage", "number");
    await addField(ctx, db, "company", "fld_000000000inv", "Invests at", "select", ["Seed", "Growth"]);
    expect((await add("Firm,Website,Stage\nHarbour Row,harbourrow.test,First sales")).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect((await add("Firm,Website,Stage\nOak Lane,oaklane.test,Seed")).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ "Stage (text)": "First sales" }, { "Stage (text)": "Seed" }]);
  });

  it("gets one when too few still fit, though they are there from the last time", async () => {
    const { read, add, holds } = world();
    const LIST = "Firm,Website,Exits\nHarbour Row,harbourrow.test,\nOak Lane,oaklane.test,3\nMill Gate,millgate.test,5";
    await add(LIST);
    const NOW = LIST.replace("test,\n", "test,Many\n");
    expect((await add(NOW)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ "Exits (text)": "Many" }, { Exits: 3, "Exits (text)": "3" }]);
    expect((await read(NOW)).outcome).toBe("nothing_to_add");
  });

  describe("beside another that means the same", () => {
    const STAGES = "Firm,Website,Stage\nHarbour Row,harbourrow.test,Seed\nOak Lane,oaklane.test,Series A\nMill Gate,millgate.test,Pre-seed";
    /** A customer's Stage, and a second field with the rounds these firms back in it. */
    const brand = async (label: string, options?: string[]) => {
      const w = world();
      await addField(ctx, w.db, "company", "fld_0000000stage", "Stage", "select", ["Lead", "Won", "Lost"]);
      await addField(ctx, w.db, "company", "fld_000000000inv", label, options ? "select" : "text", options);
      return w;
    };
    const goes = async (w: ReturnType<typeof world>, text: string) => {
      const r = await w.read(text);
      return r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.label]) : r.outcome;
    };
    const others = (...rounds: string[]) => ["Firm,Website,Stage", ...rounds.map((x, i) => `Firm ${i},firm${i}.test,${x}`)].join("\n");

    it("leaves the column to that one when its values are there, but not on the strength of its name alone", async () => {
      const w = await brand("Invests at");
      await w.add(STAGES.replace("Stage", "Invests at"));
      expect(await goes(w, STAGES)).toBe("nothing_to_add");
      // A tracker's own stages would fit a field of words just as well.
      expect(await goes(w, others("Contacted", "Met"))).toEqual([["ask", "Stage", "Stage (text)"]]);
    });

    it("leaves it to that one when its values are its choices", async () => {
      const w = await brand("Invests at", ["Seed", "Series A", "Pre-seed"]);
      expect(await goes(w, others("Seed", "Series A"))).toEqual([["existing", "Invests at", "Stage"]]);
      expect(await goes(w, others("Contacted", "Met"))).toEqual([["ask", "Stage", "Stage (text)"]]);
      // Half of them are, of a field with another name.
      expect(await goes(await brand("Now", ["Seed", "Series A"]), others("Seed", "Series A", "Contacted", "Met"))).toEqual([["ask", "Stage", "Stage (text)"]]);
    });
  });

  it("gets one for a firm that has a value in that field already, so what the list says isn't lost", async () => {
    const { db, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000chequ", "Cheque size", "number");
    await add("Firm,Website,Cheque size\nHarbour Row,harbourrow.test,50000");
    expect((await add("Firm,Website,Cheque size\nHarbour Row,harbourrow.test,About £50k")).keep).toMatchObject({ fieldsMade: 1, filled: { companies: 1, values: 1 } });
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Cheque size": 50000, "Cheque size (text)": "About £50k" }]);
  });
});

describe("a column that is asked about, starting at a new field", () => {
  it.each([
    ["Based in", "Locations"],
    ["Investor City", "Cities"],
    ["Investor Country", "Countries"],
  ])("is asked once: %s, beside your %s, fills the field of its name from then on", async (header, has) => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000has", has, "text");
    const LIST = `Firm,Website,${header}\nHarbour Row,harbourrow.test,One\nOak Lane,oaklane.test,Two`;
    const first = await read(LIST);
    if (first.outcome !== "ready") throw new Error(first.outcome);
    expect(first.batch.keep!.items).toMatchObject([{ kind: "ask", fieldLabel: has, defaultUse: "new", label: header }]);
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ [header]: "One" }, { [header]: "Two" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
    expect(await add(`${LIST}\nElm Yard,elmyard.test,Three`)).toMatchObject({ added: { companies: 1 }, keep: { fieldsMade: 0 } });
  });
});

describe("a question about a field the brand has", () => {
  const start = async (text: string, read: ReturnType<typeof world>["read"]) => {
    const r = await read(text);
    return r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]) : r.outcome;
  };

  it("starts where the records say it was answered the last time, also with a row more", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000count", "Country", "text");
    const LIST = "Firm,Website,Country focus\nHarbour Row,harbourrow.test,Norway\nOak Lane,oaklane.test,Spain";
    expect(await start(LIST, read)).toEqual([["ask", "Country", "new"]]);
    expect((await add(LIST, "existing")).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await start(LIST, read)).toBe("nothing_to_add");
    expect(await start(`${LIST}\nElm Yard,elmyard.test,Kenya`, read)).toEqual([["ask", "Country", "existing"]]);
    // A firm on two rows keeps what its first one says.
    expect(await start(`${LIST}\nHarbour Row,harbourrow.test,Denmark\nElm Yard,elmyard.test,Kenya`, read)).toEqual([["ask", "Country", "existing"]]);
    // Those with no web address are left out, so they say nothing.
    expect(await start(`${LIST}\nElm Yard,elmyard.test,Kenya\nOld Mill,,Chad\nOld Barn,,Mali`, read)).toEqual([["ask", "Country", "existing"]]);
    // Not when a firm here has something else in it, or nothing, or most of the list is new.
    expect(await start(LIST.replace("Spain", "Chile"), read)).toEqual([["ask", "Country", "new"]]);
    await add("Firm,Website,Sector\nMill Gate,millgate.test,Food");
    expect(await start(`${LIST}\nMill Gate,millgate.test,Peru`, read)).toEqual([["ask", "Country", "new"]]);
    expect(await start(`${LIST}\n${["a", "b", "c"].map((n) => `Firm ${n},firm-${n}.test,Peru`).join("\n")}`, read)).toEqual([["ask", "Country", "new"]]);
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ Country: "Norway" }, { Country: "Spain" }]);
  });

  it("starts at a new one when a firm here has nothing in it that its choices could have taken", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_0000000count", "Country", "select", ["Norway", "Spain"]);
    await add("Firm,Website,Country\nHarbour Row,harbourrow.test,Norway\nOak Lane,oaklane.test,");
    expect(await start("Firm,Website,Country focus\nHarbour Row,harbourrow.test,Norway\nOak Lane,oaklane.test,Chile", read)).toEqual([["ask", "Country", "new"]]);
  });

  it("does so for someone known only by their LinkedIn page here, and by their email on People", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "person", "fld_000000000hqx", "Fund HQ", "text");
    await add("Email,LinkedIn\njo@example.com,https://www.linkedin.com/in/jo-example");
    const LIST = "LinkedIn,City,Country\nhttps://www.linkedin.com/in/jo-example,Leeds,United Kingdom";
    expect(await start(LIST, read)).toEqual([["ask", "Fund HQ", "new"]]);
    await add(LIST, "existing");
    expect(await holds("person", ["jo@example.com"])).toEqual([{ "Fund HQ": "Leeds, United Kingdom" }]);
    expect(await start(LIST, read)).toBe("nothing_to_add");
  });
});

describe("a firm's column that a People field already means", () => {
  it("is asked about, the firm first each time, until the firm has it", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "person", "fld_00000000sour", "Source", "text");
    const LIST = "Website,Email,Source\nharbourrow.test,jo@example.com,A meetup\noaklane.test,kim@example.com,A friend";
    const start = async (text: string) => {
      const r = await read(text);
      return r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]) : r.outcome;
    };
    expect(await start(LIST)).toEqual([["ask", "Source", "new"]]);
    await add(LIST, "existing");
    expect(await holds("person", ["jo@example.com", "kim@example.com"])).toEqual([{ Source: "A meetup" }, { Source: "A friend" }]);
    // The people having it says nothing about the firms, which nobody was asked about on a list of people.
    expect(await start(LIST)).toEqual([["ask", "Source", "new"]]);
    await add(LIST);
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ Source: "A meetup" }, { Source: "A friend" }]);
    expect(await start(LIST)).toBe("nothing_to_add");
  });

  it("is asked about once, so two never fill it", async () => {
    const { db, read } = world();
    await addField(ctx, db, "person", "fld_00000000coun", "Country", "text");
    const r = await read("Website,Email,Firm country,Fund country\nharbourrow.test,jo@example.com,Spain,Italy\noaklane.test,kim@example.com,Kenya,Chile");
    expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.headers[0], i.kind, i.fieldLabel])).toEqual([["Firm country", "ask", "Country"], ["Fund country", "new", null]]);
  });
});

describe("a Stage that went to your Deal stage", () => {
  it("is asked about it again on a list with no Stages beside it, though that made a field of nearly its name", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_0000000deals", "Deal stage", "text");
    await add("Firm,Website,Stage,Stages\nHarbour Row,harbourrow.test,Contacted,Seed\nOak Lane,oaklane.test,Met,Growth\nMill Gate,millgate.test,Passed,Angel");
    const r = await read("Firm,Website,Stage\nHarbour Row,harbourrow.test,Contacted\nOak Lane,oaklane.test,Met\nPine Yard,pineyard.test,Met");
    expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse])).toEqual([["ask", "Deal stage", "existing"]]);
  });
});

describe("a field with its type after its name, beside the one whose name it has", () => {
  it("is free for another column once its own has the other: a tracker's rounds, after Set up for raising", async () => {
    const { db, read, add } = world();
    await add("Name,Email,Stage\nJo Example,jo@example.com,Seed\nKim Sample,kim@example.com,Pre-seed\nLee Tester,lee@example.com,Seed");
    expect(await applyRaiseSetup(ctx, { kit: "raising", currency: "GBP", by: { type: "member", id: "u1" }, nowIso: new Date(T0 + 1000).toISOString() }, db)).toMatchObject({ ok: true });
    for (const header of ["Round", "Investment stage"]) {
      // Also when nobody is on the board yet, so its Stage has nothing in it.
      for (const [one, two, three] of [["Contacted", "Passed", "Contacted"], ["", "", ""]] as const) {
        const r = await read(`Name,Email,Stage,${header}\nMo Person,mo@example.com,${one},Seed\nAnn Demo,ann@example.com,${two},Series A\nBo Quill,bo@example.com,${three},Seed`);
        expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel]), `${header} ${one}`).toEqual([["existing", "Stage"], ["existing", "Stage (text)"]]);
      }
    }
  });

  it("is for rounds: a Stage changed, Stage notes or Deal stage is asked about, starting at a new field", async () => {
    const { db, read, add } = world();
    await add("Name,Email,Stage\nJo Example,jo@example.com,Seed\nKim Sample,kim@example.com,Pre-seed\nLee Tester,lee@example.com,Seed");
    expect(await applyRaiseSetup(ctx, { kit: "raising", currency: "GBP", by: { type: "member", id: "u1" }, nowIso: new Date(T0 + 1000).toISOString() }, db)).toMatchObject({ ok: true });
    for (const [header, one, two, three] of [["Stage changed", "2026-08-01", "2026-08-02", "2026-08-03"], ["Stage notes", "Liked the demo", "Too early", "Call again"], ["Deal stage", "First call", "Not now", "Second call"]] as const) {
      const r = await read(`Name,Email,Stage,${header}\nMo Person,mo@example.com,Contacted,${one}\nAnn Demo,ann@example.com,Passed,${two}\nBo Quill,bo@example.com,Contacted,${three}`);
      expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]), header).toEqual([["existing", "Stage", "existing"], ["ask", "Stage (text)", "new"]]);
    }
  });

  it("is free on a list of firms too", async () => {
    const { db, read } = world();
    for (const [i, label] of ["Stage", "Stages"].entries()) await addField(ctx, db, "company", `fld_0000000stag${i}`, label, "text");
    const r = await read("Firm,Website,Stage,Round\nHarbour Row,harbourrow.test,Contacted,Seed\nOak Lane,oaklane.test,Passed,Series A\nMill Gate,millgate.test,Met,Seed");
    expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel])).toEqual([["existing", "Stage"], ["existing", "Stages"]]);
  });
});

describe("the investor board's Cheque, by another name for one", () => {
  it("is asked about where people have other amounts there, starting at a new field, and filled where they don't", async () => {
    const { db, read, add, holds } = world();
    await add("Name,Email,Amount\nJo Example,jo@example.com,5000\nKim Sample,kim@example.com,10000");
    expect(await applyRaiseSetup(ctx, { kit: "raising", currency: "GBP", by: { type: "member", id: "u1" }, nowIso: new Date(T0 + 1000).toISOString() }, db)).toMatchObject({ ok: true });
    const start = async (text: string) => {
      const r = await read(text);
      return r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]) : r.outcome;
    };
    const LATER = "Name,Email,Check size\nJo Example,jo@example.com,25000\nKim Sample,kim@example.com,50000";
    expect(await start(LATER)).toEqual([["ask", "Amount", "new"]]);
    // It is the column asked about it, though Amount due has more of its name.
    expect(await start(LATER.replace("Email,", "Email,Amount due,").replaceAll(".com,", ".com,100,"))).toEqual([["new", null, "new"], ["ask", "Amount", "new"]]);
    expect(await start("Name,Email,Check size\nJo Example,jo@example.com,5000\nLee Tester,lee@example.com,7000")).toEqual([["existing", "Amount", "existing"]]);
    expect((await add(LATER)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("person", ["jo@example.com"])).toEqual([{ Amount: 5000, "Check size": 25000 }]);
    expect(await start("Name,Email,Ticket size\nLee Tester,lee@example.com,7000")).toEqual([["existing", "Check size", "existing"]]);
  });

  it("is filled without a question when it is called one, and so is the board's Tier, whatever changed since", async () => {
    const { db, read, add } = world();
    await add("Name,Email,Check size\nJo Example,jo@example.com,5000");
    expect(await applyRaiseSetup(ctx, { kit: "raising", currency: "GBP", by: { type: "member", id: "u1" }, nowIso: new Date(T0 + 1000).toISOString() }, db)).toMatchObject({ ok: true });
    await add("Name,Email,Investor tier\nJo Example,jo@example.com,A");
    const r = await read("Name,Email,Ticket size,Investor tier\nJo Example,jo@example.com,7000,B\nKim Sample,kim@example.com,9000,C");
    expect(r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel])).toEqual([["existing", "Check size"], ["existing", "Tier"]]);
  });
});

describe("a question about one of two fields whose names are only near", () => {
  it("is about the first of them, though only the other could hold the list's words", async () => {
    const { db, read } = world();
    await addField(ctx, db, "company", "fld_00000000made", "Investments made", "number");
    await addField(ctx, db, "company", "fld_00000000rece", "Recent investments", "text");
    const r = await read("Investor,Website,Investment thesis\nElm Yard,elmyard.test,Backs food founders early\nBlue Kiln,bluekiln.test,Climate and energy");
    expect(r.outcome === "ready" && r.batch.keep!.items).toMatchObject([{ kind: "ask", fieldLabel: "Investments made", defaultUse: "new" }]);
  });
});

describe("a list pasted again with its firms' web addresses", () => {
  it("gives each firm its facts, though the people here have them from the last time", async () => {
    const w = world();
    await w.add("Name,Email,Firm,Stage\nJo Example,jo@harbourrow.test,Harbour Row,Seed\nKim Sample,kim@oaklane.test,Oak Lane,Series A");
    const site = "Name,Email,Firm,Website,Stage\nJo Example,jo@harbourrow.test,Harbour Row,harbourrow.test,Seed\nKim Sample,kim@oaklane.test,Oak Lane,oaklane.test,Series A";
    await w.add(site);
    expect(await w.holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ Stage: "Seed" }, { Stage: "Series A" }]);
    expect((await w.read(site)).outcome).toBe("nothing_to_add");
  });

  it("gives them their headquarters too, when the people have the same town from a list headed Location", async () => {
    const w = world();
    const rows = (heading: string) => `Firm,Website,Contact Name,Email,${heading}\nHarbour Row,harbourrow.test,Jo Example,jo@harbourrow.test,Leeds\nOak Lane,oaklane.test,Kim Sample,kim@oaklane.test,Austin`;
    await w.add(rows("Location"));
    await w.add(rows("HQ"));
    expect(await w.holds("company", ["harbourrow.test", "oaklane.test"])).toEqual([{ HQ: "Leeds" }, { HQ: "Austin" }]);
    expect((await w.read(rows("HQ"))).outcome).toBe("nothing_to_add");
  });
});

describe("someone whose LinkedIn page is on another person here", () => {
  it("is still known by the email on their row, for what their record holds", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "person", "fld_000000000hqx", "Fund HQ", "text");
    await add("Email,LinkedIn,Fund HQ\njo@example.com,https://www.linkedin.com/in/jo-example,Oslo\njo.work@example.com,,\"Leeds, United Kingdom\"");
    const r = await read("Email,LinkedIn,City,Country,Team\njo.work@example.com,https://www.linkedin.com/in/jo-example,Leeds,United Kingdom,Sales");
    expect(r.outcome === "ready" && r.batch.keep!.items).toMatchObject([{ kind: "ask", fieldLabel: "Fund HQ", defaultUse: "existing" }, { kind: "new", label: "Team" }]);
  });
});

describe("a later list with one more column that means the same", () => {
  it.each(["company", "person"] as const)("gives it a field of its own, so none of its choices are lost (%s)", async (object) => {
    const { read, add, holds } = world();
    const ROWS = [["Food, Health", "Software, Media"], ["Health, Climate", "Media, Energy"], ["Food, Climate", "Software, Energy"], ["Retail, Food", "Media, Software"]];
    const who = ROWS.map((_, i) => (object === "company" ? `firm${i}.test` : `person${i}@example.com`));
    const list = (n: number) => [[object === "company" ? "Website" : "Email", ...["Sectors", "Industry focus"].slice(0, n)].join(","), ...ROWS.map((r, i) => [who[i], ...r.slice(0, n).map((v) => `"${v}"`)].join(","))].join("\n");
    await add(list(1));
    const before = await holds(object, who);
    expect((await add(list(2))).keep).toMatchObject({ fieldsMade: 1, notKept: 0, filled: { values: 4 } });
    const after = await holds(object, who);
    expect(after.map((h) => Object.keys(h))).toEqual(ROWS.map(() => ["Sectors", "Industry focus"]));
    expect(after.map((h) => h.Sectors)).toEqual(before.map((h) => h.Sectors));
    expect((await read(list(2))).outcome).toBe("nothing_to_add");
  });

  it.each([
    ["Category,Sector", "Food,Food", ["Sectors", "multi_select", ["Home", "Pets", "Energy"]], { Category: "Food" }],
    ["Round,Stage", "Seed,Seed", ["Invests at", "select", ["Pre-seed", "Growth", "Series B"]], { Round: "Seed" }],
  ] as const)("makes one field of two that say the same, and no second one the next time: %s", async (header, row, [label, type, options], hold) => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000own", label, type, [...options]);
    const LIST = `Firm,Website,${header}\nHarbour Row,harbourrow.test,${row}`;
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test"])).toEqual([hold]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });
});

describe("a field made with a number after its name, as they were until December 2026", () => {
  it("is found again by the column it was made for", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000inv", "Investments made", "number");
    await addField(ctx, db, "company", "fld_00000000inv2", "Investments made 2", "text");
    const LIST = "Firm,Website,Number of investments,Portfolio\nHarbour Row,harbourrow.test,12,Mill Works\nOak Lane,oaklane.test,40,Oak Works";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Investments made": 12, "Investments made 2": "Mill Works" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });

  it("goes to one column when two could take it, and the other gets one of its own", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000inv", "Invests at", "number");
    await addField(ctx, db, "company", "fld_00000000inv2", "Invests at 2", "text");
    const LIST = "Firm,Website,Round,Stage\nHarbour Row,harbourrow.test,Seed,Idea\nOak Lane,oaklane.test,Growth,Series A";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Invests at 2": "Seed", Stage: "Idea" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });

  it("is the brand's own when it is the column's name with a number: a column is asked about the field with its name", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000notes", "Notes", "number");
    await addField(ctx, db, "company", "fld_000000notes2", "Notes 2", "text");
    const list = (header: string) => `Firm,Website,${header}\nHarbour Row,harbourrow.test,Met in May`;
    const first = await read(list("Notes"));
    if (first.outcome !== "ready") throw new Error(first.outcome);
    expect(first.batch.keep!.items).toMatchObject([{ kind: "ask", fieldLabel: "Notes", defaultUse: "new", label: "Notes (text)" }]);
    await add(list("Notes"));
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Notes (text)": "Met in May" }]);
    expect((await read(list("Notes"))).outcome).toBe("nothing_to_add");
  });
});

describe("a brand's own field that can't hold one of a list's two countries", () => {
  it("gets one beside it whose name the other country would never take", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000icoun", "Investor Country", "select", ["Alpha", "Beta"]);
    const LIST = "Firm,Website,State,Country,Investor Country\nHarbour Row,harbourrow.test,TX,United States,Spain\nOak Lane,oaklane.test,MA,United States,Kenya";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 3, notKept: 0 });
    const hold = [{ State: "TX", Country: "United States", "Investor Country (text)": "Spain" }, { State: "MA", Country: "United States", "Investor Country (text)": "Kenya" }];
    expect(await holds("company", ["harbourrow.test", "oaklane.test"])).toEqual(hold);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });
});

describe("a brand's own field under a heading that shares its field with another", () => {
  it("is asked about once: the next paste fills the field the first made for both", async () => {
    for (const [header, made] of [["Investor type,Type", "Investor type (text)"], ["Type,Investor type", "Type"]] as const) {
      const { db, read, add, holds } = world();
      await addField(ctx, db, "company", "fld_0000000itype", "Investor type", "number");
      const LIST = `Firm,Website,${header}\nHarbour Row,harbourrow.test,Fund,Fund\nOak Lane,oaklane.test,Club,Club`;
      expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
      expect(await holds("company", ["harbourrow.test"])).toEqual([{ [made]: "Fund" }]);
      expect((await read(LIST)).outcome).toBe("nothing_to_add");
      expect(await add(`${LIST}\nElm Yard,elmyard.test,Trust,Trust`)).toMatchObject({ added: { companies: 1 }, keep: { fieldsMade: 0 } });
      expect(await holds("company", ["elmyard.test"])).toEqual([{ [made]: "Trust" }]);
    }
  });

  it("stays a field of its own beside one the brand made itself, unless all it does is repeat it", async () => {
    for (const [round, hold] of [["Growth", { Stage: "Seed", "Round (text)": "Growth" }], ["Seed", { Stage: "Seed" }]] as const) {
      const { db, read, add, holds } = world();
      await addField(ctx, db, "company", "fld_0000000stage", "Stage", "text");
      await addField(ctx, db, "company", "fld_0000000round", "Round", "number");
      const LIST = `Firm,Website,Stage,Round\nHarbour Row,harbourrow.test,Seed,${round}\nOak Lane,oaklane.test,Growth,Growth`;
      expect((await add(LIST)).keep).toMatchObject({ fieldsMade: round === "Seed" ? 0 : 1, notKept: 0 });
      expect(await holds("company", ["harbourrow.test"])).toEqual([hold]);
      expect((await read(LIST)).outcome).toBe("nothing_to_add");
    }
  });

  it("is asked about once when it is a firm's place", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000count", "Countries", "select", ["Alpha", "Beta"]);
    await addField(ctx, db, "company", "fld_0000000city0", "City", "number");
    const LIST = "Firm,Website,Countries,City\nHarbour Row,harbourrow.test,Kenya,Leeds\nOak Lane,oaklane.test,Chile,York";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Countries (text)": "Kenya", "City (text)": "Leeds" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });
});

describe("a firm's place that only shares its choices with the brand's own field", () => {
  it.each(["Location", "Investor Country", "Country"])("is asked about once: %s fills the field of its name an earlier paste made", async (header) => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000ships", "Ships to", "multi_select", ["United Kingdom", "Spain", "France"]);
    const LIST = `Firm,Website,${header}\nHarbour Row,harbourrow.test,United Kingdom\nOak Lane,oaklane.test,Spain\nMill Gate,millgate.test,France`;
    const first = await read(LIST);
    if (first.outcome !== "ready") throw new Error(first.outcome);
    expect(first.batch.keep!.items).toMatchObject([{ kind: "ask", fieldLabel: "Ships to", defaultUse: "new", label: header }]);
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ [header]: "United Kingdom" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });
});

describe("what the records on a list's rows hold", () => {
  const SITES = ["harbourrow.test", "oaklane.test", "millgate.test"] as const;
  /** Firms by their web address, with a row's other cells. */
  const list = (header: string, rows: Partial<Record<(typeof SITES)[number], string>>) => [`Website,${header}`, ...Object.entries(rows).map(([site, r]) => `${site},${r}`)].join("\n");
  const [HARBOUR, OAK, MILL] = SITES;
  const start = async (text: string, read: ReturnType<typeof world>["read"]) => {
    const r = await read(text);
    return r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel, i.defaultUse]) : r.outcome;
  };

  it.each([
    ["Cheque", "Cheque size", "£50k", "£50k to £150k"],
    ["AUM", "Fund size", "£200m", "£50m"],
    ["Round", "Invests at", "Seed", "Seed and Series A"],
  ])("don't matter to columns with fields of their names: %s keeps the one an earlier list made, and %s beside it gets another", async (first, second, one, two) => {
    for (const [header, row] of [[`${first},${second}`, `${one},${two}`], [`${second},${first}`, `${two},${one}`]] as const) {
      const { read, add, holds } = world();
      await add(list(first, { [HARBOUR]: one, [OAK]: one }));
      const BOTH = list(header, { [HARBOUR]: row, [OAK]: row });
      expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
      expect(await holds("company", [HARBOUR, OAK])).toEqual([{ [first]: one, [second]: two }, { [first]: one, [second]: two }]);
      expect((await read(BOTH)).outcome).toBe("nothing_to_add");
    }
  });

  it("say that your Stage is for the rounds, so a column of them isn't asked about it again", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_00000000stag", "Stage", "text");
    const first = list("Round", { [HARBOUR]: "Seed", [OAK]: "Growth" });
    expect(await start(first, read)).toEqual([["ask", "Stage", "existing"]]);
    await add(first, "existing");
    expect(await start(list("Round", { [HARBOUR]: "Seed", [OAK]: "Growth", [MILL]: "Series A" }), read)).toEqual([["existing", "Stage", "existing"]]);
  });

  it("leave a field to the column whose question was answered with it, not to one that means the same", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000foc", "Country focus", "text");
    await add(list("Countries", { [HARBOUR]: "Kenya", [OAK]: "Chile" }), "existing");
    expect(await holds("company", [HARBOUR])).toEqual([{ "Country focus": "Kenya" }]);
    const BOTH = list("Countries,Geography", { [HARBOUR]: "Kenya,East Africa", [OAK]: "Chile,South America" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Country focus": "Kenya", Geography: "East Africa" }, { "Country focus": "Chile", Geography: "South America" }]);
    expect((await read(BOTH)).outcome).toBe("nothing_to_add");
  });

  it("don't matter when a column's own field can't hold its words: they get one beside it, and one that means the same is left to another column", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000chequ", "Cheque", "select", ["Yes", "No", "Maybe"]);
    await addField(ctx, db, "company", "fld_000000000siz", "Cheque size", "text");
    await add(list("Cheque", { [HARBOUR]: "£50k", [OAK]: "£20k" }));
    const BOTH = list("Ticket size,Cheque", { [HARBOUR]: "£2m,£50k", [OAK]: "£1m,£20k" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Cheque (text)": "£50k", "Cheque size": "£2m" }, { "Cheque (text)": "£20k", "Cheque size": "£1m" }]);
    expect((await read(BOTH)).outcome).toBe("nothing_to_add");
  });

  it("keep a column to its field when another says the same: a firm based where it invests", async () => {
    const { read, add, holds } = world();
    await add(list("Invests in,Where it invests", { [HARBOUR]: "Home,Home", [OAK]: "Pets,Pets" }));
    expect(await holds("company", [HARBOUR])).toEqual([{ "Invests in": "Home", "Where it invests": "Home" }]);
    const MORE = list("Invests in,Countries of investment,Geographic focus", { [HARBOUR]: "Home,Home,Spain", [OAK]: "Pets,Pets,Italy" });
    expect((await add(MORE)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR])).toEqual([{ "Invests in": "Home", "Where it invests": "Home", "Geographic focus": "Spain" }]);
    expect((await read(MORE)).outcome).toBe("nothing_to_add");
  });

  it("leave a column to the field with its very name, though another has the same for a firm", async () => {
    const { db, add, holds } = world();
    for (const [i, label] of ["Typical cheque", "Cheque size"].entries()) await addField(ctx, db, "company", `fld_0000000very${i}`, label, "text");
    await add(list("Typical cheque", { [HARBOUR]: "£50k" }));
    await add(list("Cheque size", { [HARBOUR]: "£50k", [OAK]: "£200k" }));
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Typical cheque": "£50k", "Cheque size": "£50k" }, { "Cheque size": "£200k" }]);
  });

  it("leave a field to the column a plural s from its name, though another filled it the last time", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_0000000sect0", "Sectors", "text");
    await add(list("Industry", { [HARBOUR]: "Food", [OAK]: "Health" }));
    expect(await start(list("Industry,Sector", { [HARBOUR]: "Food,Retail", [OAK]: "Health,Clinics", [MILL]: "Home,Shops" }), read)).toEqual([["new", null, "new"], ["existing", "Sectors", "existing"]]);
  });

  it("leave a column to the field with its name, though another has all it says and that one has something else", async () => {
    const { db, read, add, holds } = world();
    for (const [i, label] of ["Sector", "Sector focus"].entries()) await addField(ctx, db, "company", `fld_0000000name${i}`, label, "text");
    await add(list("Sector focus", { [HARBOUR]: "Food", [OAK]: "Food", [MILL]: "Home" }));
    await add(list("Sector", { [HARBOUR]: "Drinks" }));
    const LIST = list("Sector", { [HARBOUR]: "Food", [OAK]: "Food", [MILL]: "Home" });
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 0, filled: { companies: 2 } });
    expect(await holds("company", [HARBOUR, OAK, MILL])).toEqual([
      { "Sector focus": "Food", Sector: "Drinks" },
      { "Sector focus": "Food", Sector: "Food" },
      { "Sector focus": "Home", Sector: "Home" },
    ]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });

  it("find a column where it went, though the list has made a field a plural s from its name since", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000sect0", "Sectors", "text");
    const LIST = list("Industries,Industry", { [HARBOUR]: "3,Food", [OAK]: "5,Health" });
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ Sectors: "Food", Industries: 3 }, { Sectors: "Health", Industries: 5 }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });

  it("don't matter to a column that only repeats another: it joins that one, beside a field that means the same", async () => {
    const { db, read, add, holds } = world();
    for (const [i, label] of ["Sector", "Industry"].entries()) await addField(ctx, db, "company", `fld_0000000both${i}`, label, "text");
    await add(list("Sector,Vertical", { [HARBOUR]: "Food,Food", [OAK]: "Law,Law" }));
    const MORE = list("Sector,Vertical,Category", { [HARBOUR]: "Food,Food,Bakery", [OAK]: "Law,Law,Patents" });
    expect((await add(MORE)).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([
      { Sector: "Food", Industry: "Bakery" },
      { Sector: "Law", Industry: "Patents" },
    ]);
    expect((await read(MORE)).outcome).toBe("nothing_to_add");
  });

  it("leave a field to the column with its name when another only says the same for the firms that are here", async () => {
    const { read, add, holds } = world();
    await add(list("Invests at", { [HARBOUR]: "Seed" }));
    const BOTH = list("Round,Invests at", { [HARBOUR]: "Seed,Seed", [OAK]: "Growth,Series A" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Invests at": "Seed", Round: "Seed" }, { "Invests at": "Series A", Round: "Growth" }]);
    expect((await read(BOTH)).outcome).toBe("nothing_to_add");
  });

  it("leave a field to the column with its name, though one whose name is only near now says what it did", async () => {
    const { read, add, holds } = world();
    await add(list("Price", { [HARBOUR]: "£20 a box", [OAK]: "£35 a box" }));
    const NOW = list("Old price,Price", { [HARBOUR]: "£20 a box,£25 a box", [OAK]: "£35 a box,£40 a box" });
    expect(await start(NOW, read)).toEqual([["new", null, "new"], ["existing", "Price", "existing"]]);
    await add(NOW);
    expect(await holds("company", [HARBOUR])).toEqual([{ Price: "£20 a box", "Old price": "£20 a box" }]);
  });

  it("leave a field to the column with its name, though a firm has another column's words in it", async () => {
    const { read, add, holds } = world();
    await add(list("Typical cheque", { [HARBOUR]: "£25k", [OAK]: "£50k" }));
    await add(list("Cheque", { [MILL]: "£2m" }));
    const BOTH = list("Cheque,Typical cheque", { [HARBOUR]: "£200k,£25k", [OAK]: "£500k,£50k", [MILL]: "£2m,£100k" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1 });
    expect(await holds("company", [HARBOUR, OAK, MILL])).toEqual([{ "Typical cheque": "£25k", Cheque: "£200k" }, { "Typical cheque": "£50k", Cheque: "£500k" }, { "Typical cheque": "£2m", Cheque: "£2m" }]);
    expect((await read(BOTH)).outcome).toBe("nothing_to_add");
  });

  it("don't give a field an earlier paste made for one column to another that says the same here", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000indus", "Industry", "select", ["Retail", "Finance", "Health"]);
    await add(list("Industry", { [HARBOUR]: "Food and drink" }));
    const BOTH = list("Sector,Industry", { [HARBOUR]: "Food and drink,Food and drink", [OAK]: "Home,Home and garden" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Industry (text)": "Food and drink", Sector: "Food and drink" }, { "Industry (text)": "Home and garden", Sector: "Home" }]);
    expect((await read(BOTH)).outcome).toBe("nothing_to_add");
  });

  it("go back to an older field that only shares a word, though another column's own is nearer since", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_0000000exits", "Notable exits", "text");
    await add(list("Exit,Exit count", { [HARBOUR]: "Tansy Kiln,12", [OAK]: "Elm Yard,40" }));
    expect(await start(list("Exit,Exit count", { [MILL]: "Fern Works,7" }), read)).toEqual([["ask", "Notable exits", "existing"], ["existing", "Exit count", "existing"]]);
  });

  it("go back to a field that means nearly the same, though another list has since made one that means the same", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000portf", "Portfolio companies", "text");
    const FIRST = list("Portfolio,Number of investments", { [HARBOUR]: "Tansy Kiln,12", [OAK]: "Elm Yard,40" });
    await add(FIRST);
    await add(list("Deals", { [OAK]: "Fern Works", [MILL]: "Sage Loom" }));
    expect((await read(FIRST)).outcome).toBe("nothing_to_add");
    expect(await holds("company", [HARBOUR])).toEqual([{ "Portfolio companies": "Tansy Kiln", "Number of investments": 12 }]);
  });

  it("don't send a column to a field that only has the same for one of them", async () => {
    const { db, read, add } = world();
    for (const [i, label] of ["Round", "Invests at", "Investment notes"].entries()) await addField(ctx, db, "company", `fld_0000000same${i}`, label, "text");
    await add(list("Round,Investment notes", { [HARBOUR]: "Seed,Idea", [OAK]: "Growth," }));
    expect(await start(list("Stage of investment", { [HARBOUR]: "Seed", [OAK]: "Idea" }) + "\nelmyard.test,Growth", read)).toEqual([["existing", "Round", "existing"]]);
    expect(await start(list("Stage of investment", { [HARBOUR]: "Idea", [MILL]: "Seed" }), read)).toEqual([["existing", "Round", "existing"]]);
  });

  it("start a question at a new field when they have something else in the one it is about", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_000000000int", "Warm intro", "text");
    await add(list("Warm intro", { [HARBOUR]: "Yes", [OAK]: "Not yet" }));
    expect(await start(list("Intro from", { [HARBOUR]: "A founder", [OAK]: "A friend" }), read)).toEqual([["ask", "Warm intro", "new"]]);
    expect(await start(list("Intro from", { [MILL]: "A founder" }), read)).toEqual([["ask", "Warm intro", "existing"]]);
  });

  it("start it at the field when more of them have the same in it than something else", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_000000000int", "Warm intro", "text");
    await add(list("Warm intro", { [HARBOUR]: "Yes", [OAK]: "Not yet", [MILL]: "Asked" }));
    const now = (said: Record<string, string>) => start(`${list("Intro from", said)}\nelmyard.test,An event`, read);
    expect(await now({ [HARBOUR]: "Yes", [OAK]: "Not yet", [MILL]: "A founder" })).toEqual([["ask", "Warm intro", "existing"]]);
    expect(await now({ [HARBOUR]: "Yes", [OAK]: "A friend", [MILL]: "A founder" })).toEqual([["ask", "Warm intro", "new"]]);
  });

  it("start it at the field with their values beside more new rows, though another column has a nearer one", async () => {
    const { db, read, add } = world();
    for (const [i, label] of ["Stage of investment", "Invests at"].entries()) await addField(ctx, db, "company", `fld_0000000near${i}`, label, "text");
    const rows = ["harbourrow.test,Seed,Growth", "oaklane.test,Pre-seed,Series B"];
    await add(["Website,Stage of investment,Invests at", ...rows].join("\n"));
    const more = ["pine.test,Seed,Series A", "moss.test,Growth,Seed", "fern.test,Seed,Growth"];
    expect(await start(["Website,Stage focus,Stage", ...rows, ...more].join("\n"), read)).toEqual([["existing", "Stage of investment", "existing"], ["ask", "Invests at", "existing"]]);
  });

  it("start the second of two columns of one name at the field it was put in the last time", async () => {
    const { db, read, add, holds } = world();
    for (const [i, label] of ["Status", "Account status"].entries()) await addField(ctx, db, "company", `fld_0000status${i}0`, label, "text");
    const LIST = "Website,Status,Status\nharbourrow.test,Active,Happy\noaklane.test,Paused,Quiet\nmillgate.test,Won,At risk";
    expect(await start(LIST, read)).toEqual([["existing", "Status", "existing"], ["ask", "Account status", "new"]]);
    await add(LIST, "existing");
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ Status: "Active", "Account status": "Happy" }]);
    expect(await start(`${LIST}\npine.test,Active,New`, read)).toEqual([["existing", "Status", "existing"], ["ask", "Account status", "existing"]]);
  });

  it("keep a field with the column that filled it when a later list has one with a nearer name", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_00000avcheqs", "Average cheque size", "text");
    await add(list("Ticket", { [HARBOUR]: "£50k", [OAK]: "£25k" }));
    expect(await holds("company", [HARBOUR])).toEqual([{ "Average cheque size": "£50k" }]);
    const BOTH = list("Cheque size,Ticket", { [HARBOUR]: "£2m,£50k", [OAK]: "£1m,£25k" });
    expect((await add(BOTH)).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR])).toEqual([{ "Average cheque size": "£50k", "Cheque size": "£2m" }]);
    expect(await start(BOTH, read)).toBe("nothing_to_add");
  });

  it.each([
    ["Sales this month,Sales last month", ["120,95", "80,82"], ["140,120", "75,80"], "33,30", { "Sales this month": 33, "Sales last month": 30 }],
    // Two that mean the same, each with a field of its own.
    ["Stage,Round", ["Seed,Pre-seed", "Series A,Seed"], ["Series A,Seed", "Series B,Series A"], "Seed,Angel", { Stage: "Seed", Round: "Angel" }],
  ])("leave a tracker's columns (%s) to their own fields when it comes back with its values moved on", async (header, first, later, one, hold) => {
    const start = async () => {
      const w = world();
      await w.add(list(header, { [HARBOUR]: first[0]!, [OAK]: first[1]! }));
      return { ...w, before: await w.holds("company", [HARBOUR, OAK]) };
    };
    const { read, add, holds, before } = await start();
    const LATER = list(header, { [HARBOUR]: later[0]!, [OAK]: later[1]! });
    expect((await read(LATER)).outcome).toBe("nothing_to_add");
    expect((await add(`${LATER}\n${MILL},${one}`)).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK, MILL])).toEqual([...before, hold]);
    // Nor when only one of them comes back, saying what the other did.
    for (const [at, other] of [[0, 1], [1, 0]] as const) {
      const w = await start();
      const said = (row: string) => row.split(",")[other]!;
      await w.add(list(header.split(",")[at]!, { [HARBOUR]: said(first[0]!), [OAK]: said(first[1]!), [MILL]: said(one) }));
      const [label, value] = [Object.keys(hold)[at]!, Object.values(hold)[other]!];
      expect(await w.holds("company", [HARBOUR, OAK, MILL])).toEqual([...before, { [label]: value }]);
    }
  });

  it("leave a field with the column that filled it, though only one firm here has it and another's name is nearer", async () => {
    const { db, add, holds } = world();
    await addField(ctx, db, "company", "fld_0000000teams", "Team size", "text");
    await add(list("Employees", { [HARBOUR]: "12", [OAK]: "40" }));
    await add(`Website,Employees,Company size\n${HARBOUR},12,11-50\n${MILL},70,51-200`);
    expect(await holds("company", [HARBOUR, MILL])).toEqual([{ "Team size": "12", "Company size": "11-50" }, { "Team size": "70", "Company size": "51-200" }]);
  });

  it("don't choose between two fields as close to a column: the question is about the first", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_000000000int", "Warm intro", "text");
    await addField(ctx, db, "company", "fld_000000000rou", "Intro route", "text");
    await add(list("Intro route", { [HARBOUR]: "A founder" }));
    expect(await start(list("Intro from", { [HARBOUR]: "A founder", [OAK]: "A friend", [MILL]: "An event" }), read)).toEqual([["ask", "Warm intro", "existing"]]);
  });

  it("start a question where it was answered, also with a value the field can't hold", async () => {
    const { read, add } = world();
    await add(list("Fund size", { [HARBOUR]: "200", [OAK]: "300" }));
    const LIST = list("AUM", { [HARBOUR]: "200", [OAK]: "300", [MILL]: "Undisclosed" });
    // Not for a firm that is new: what its row says would be lost.
    expect(await start(LIST, read)).toEqual([["ask", "Fund size", "new"]]);
    await add(LIST, "existing");
    expect(await start(LIST, read)).toEqual([["ask", "Fund size", "existing"]]);
    // With nothing it can hold, there is no telling that it was.
    expect(await start(list("AUM", { [MILL]: "Undisclosed" }), read)).toEqual([["ask", "Fund size", "new"]]);
  });

  /** The first list again after a later one, which made a field its columns could go to as well. */
  it.each([
    ["one that means the same as two columns that share one", "Where it invests,Geography", { [HARBOUR]: "Kenya,Kenya", [OAK]: "Chile,Chile" }, "Where it invests,Country focus", { [HARBOUR]: "Kenya,Norway" }],
    ["one that has the same for a firm by chance", "Industry,Sector", { [HARBOUR]: "Food,Food", [OAK]: "Health,Health" }, "Industry,Focus", { [HARBOUR]: "Food,Food", [MILL]: "Home,Pets" }],
  ] as const)("find each column's own field again beside %s", async (_, header, rows, later, laterRows) => {
    const { read, add, holds } = world();
    const LIST = list(header, rows);
    await add(LIST, "existing");
    const before = await holds("company", [HARBOUR, OAK]);
    expect((await add(list(later, laterRows))).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toMatchObject(before);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
  });

  it("find a column where its question was answered, though there is a better field for it since", async () => {
    // A later list's, with a nearer name.
    const { db, read, add } = world();
    await addField(ctx, db, "company", "fld_0000000maxch", "Max cheque", "text");
    const LIST = list("First cheque", { [HARBOUR]: "£50k", [OAK]: "£25k" });
    await add(LIST, "existing");
    expect((await add(list("Cheque", { [HARBOUR]: "£2m", [OAK]: "£1m" }))).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    expect(await start(LIST, read)).toBe("nothing_to_add");
    expect(await start(`${LIST}\n${MILL},£10k`, read)).toEqual([["ask", "Max cheque", "existing"]]);
    // One that means the same, but holds how many of them, is no place for their names.
    for (const [names, count] of [["Portfolio companies", "Number of investments"], ["Recent deals", "Portfolio size"]] as const) {
      for (const [few, many] of [["20", "150"], ["20+", "150+"]] as const) {
        const n = world();
        await n.add(`Website,${count},${names}\n${HARBOUR},${few},Backed Ada\n${OAK},${many},Backed Lin`);
        for (const rows of [[`${HARBOUR},Backed Ada`, `${OAK},Backed Lin`, `${MILL},Backed Kim`], [`${MILL},Backed Kim`]]) expect(await start(["Website,Portfolio", ...rows].join("\n"), n.read), names).toEqual([["ask", names, "existing"]]);
      }
    }
    // One that means the same needs no question, though the brand has added one with a nearer name.
    const v = world();
    await addField(ctx, v.db, "company", "fld_000000averag", "Average cheque", "text");
    const SIZE = list("Cheque size", { [HARBOUR]: "£50k", [OAK]: "£25k" });
    await v.add(SIZE);
    await addField(ctx, v.db, "company", "fld_0000000check", "Check size", "text");
    expect(await start(`${SIZE}\n${MILL},£10k`, v.read)).toEqual([["existing", "Average cheque", "existing"]]);
    expect(await start(list("Cheque size", { [MILL]: "£10k" }), v.read)).toEqual([["existing", "Check size", "existing"]]);
    // On People, where the field is their firm's, and a later one only shares a word.
    const p = world();
    await addField(ctx, p.db, "person", "fld_000000firmhq", "Company HQ", "text");
    const PEOPLE = "Name,Email,Location\nJo Example,jo@example.com,Leeds\nKim Sample,kim@example.com,York";
    await p.add(PEOPLE, "existing");
    await addField(ctx, p.db, "person", "fld_000000prefer", "Preferred location", "text");
    expect(await start(PEOPLE, p.read)).toBe("nothing_to_add");
    // Another column's, that means the same.
    const w = world();
    await addField(ctx, w.db, "company", "fld_000000recent", "Recent investments", "text");
    const BOTH = list("Deals,Number of investments", { [HARBOUR]: "Tansy Kiln,12", [OAK]: "Elm Yard,40" });
    await w.add(BOTH);
    expect(await w.holds("company", [HARBOUR])).toEqual([{ "Recent investments": "Tansy Kiln", "Number of investments": 12 }]);
    expect(await start(BOTH, w.read)).toBe("nothing_to_add");
    // Nor is one that means the same, made since for another column.
    const q = world();
    await addField(ctx, q.db, "company", "fld_000000000cos", "Portfolio companies", "text");
    const DEALS = list("Deals,Number of investments", { [HARBOUR]: "Tansy Kiln,12 so far", [OAK]: "Elm Yard,About 40" });
    await q.add(DEALS, "existing");
    await q.add(list("Deals,Number of investments,Portfolio", { [HARBOUR]: "Tansy Kiln,12 so far,Fern Works", [OAK]: "Elm Yard,About 40,Moss and Sons" }), "existing");
    expect(await q.holds("company", [HARBOUR])).toEqual([{ "Portfolio companies": "Tansy Kiln", "Number of investments": "12 so far", Portfolio: "Fern Works" }]);
    expect(await start(DEALS, q.read)).toBe("nothing_to_add");
  });

  it("find a column in the field of one that is blank on this list, though another field means the same since", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "person", "fld_0000000posit", "Position", "text");
    const list = (header: string, blank = "") => `Name,Email,${header}\nJo Example,jo@example.com,${blank}Buyer\nKim Sample,kim@example.com,${blank}Founder`;
    await add(list("Job Title"));
    expect(await holds("person", ["jo@example.com", "kim@example.com"])).toEqual([{ Position: "Buyer" }, { Position: "Founder" }]);
    await addField(ctx, db, "person", "fld_0000000title", "Title", "text");
    expect((await read(list("Position,Job Title", ","))).outcome).toBe("nothing_to_add");
  });

  it("don't hold a column of no values to a field when another only repeats a third", async () => {
    const { add, holds } = world();
    await add(list("Stage of investment,Stage,Invests at", { [HARBOUR]: "Seed,Growth,Seed" }));
    expect((await add(list("Stage of investment,Stage,Invests at", { [OAK]: "Pre-seed,,Pre-seed" }))).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await holds("company", [HARBOUR, OAK])).toEqual([{ "Stage of investment": "Seed", Stage: "Growth" }, { "Stage of investment": "Pre-seed" }]);
  });
});

describe("a field an earlier paste named with a type after it", () => {
  it("is read by the name before it: no second one is made for a column that means the same", async () => {
    const { db, read, add, holds } = world();
    await addField(ctx, db, "company", "fld_000000000cat", "Category", "select", ["Food", "Home"]);
    const text = (header: string, ...rows: string[]) => [`Website,${header}`, ...rows].join("\n");
    const FIRST = text("Category", "harbourrow.test,Grocery", "oaklane.test,Interiors");
    await add(FIRST);
    expect(await holds("company", ["harbourrow.test"])).toEqual([{ "Category (text)": "Grocery" }]);
    for (const row of ["millgate.test,Toys", "harbourrow.test,Grocery"]) {
      const r = await read(text("Industries", row));
      expect(r.outcome === "ready" ? r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel]) : r.outcome).toEqual(row.startsWith("mill") ? [["existing", "Category (text)"]] : "nothing_to_add");
    }
    expect((await read(FIRST)).outcome).toBe("nothing_to_add");
  });

  it("is the brand's own when it ends in a number and there is none of its name without one", async () => {
    const { db, read } = world();
    await addField(ctx, db, "company", "fld_00000000inv2", "Invests at 2", "text");
    const start = async () => {
      const r = await read("Website,Round\nharbourrow.test,Seed");
      return r.outcome === "ready" && r.batch.keep!.items.map((i) => [i.kind, i.fieldLabel]);
    };
    expect(await start()).toEqual([["new", null]]);
    await addField(ctx, db, "company", "fld_00000000inv1", "Invests at", "number");
    expect(await start()).toEqual([["existing", "Invests at 2"]]);
  });
});

describe("columns of one name that differ", () => {
  it("keep a firm's Status and its contact's apart, on every paste", async () => {
    const { read, add, holds } = world();
    const LIST = "Firm,Website,Status,Contact Name,Email,Status\nHarbour Row,harbourrow.test,Active,Jo Example,jo@harbourrow.test,Emailed\nOak Lane,oaklane.test,Closed,Kim Sample,kim@oaklane.test,Replied\nMill Gate,millgate.test,Paused,,,To contact";
    expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    expect(await holds("company", ["harbourrow.test", "oaklane.test", "millgate.test"])).toEqual([{ Status: "Active", "Status (text)": "Emailed" }, { Status: "Closed", "Status (text)": "Replied" }, { Status: "Paused", "Status (text)": "To contact" }]);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
    // As a firm's are beside two people's emails.
    const two = world();
    const PARTNERS = LIST.split("\n").map((r, i) => `${r},${["Email address", "lee@harbourrow.test", "ann@oaklane.test", ""][i]}`).join("\n");
    expect((await two.add(PARTNERS)).keep).toMatchObject({ notKept: 0 });
    expect(await two.holds("company", ["harbourrow.test", "oaklane.test"])).toMatchObject([{ Status: "Active", "Status (text)": "Emailed" }, { Status: "Closed", "Status (text)": "Replied" }]);
  });

  it("find their own fields by what is in them when the list has the two the other way round", async () => {
    const { read, add, holds } = world();
    const list = (rows: ReadonlyArray<readonly [string, string]>) => ["Firm,Website,Tier,Tier", ...rows.map(([a, b], i) => `Firm ${i},firm${i}.test,${a},${b}`)].join("\n");
    const rows = [["A", "Gold"], ["B", "Silver"], ["C", "Bronze"], ["A", "Tin"]] as const;
    expect((await add(list(rows))).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    expect((await read(list(rows.map(([a, b]) => [b, a] as const)))).outcome).toBe("nothing_to_add");
    expect(await holds("company", ["firm0.test"])).toEqual([{ Tier: "A", "Tier (text)": "Gold" }]);
    // Also two of words, either of which could take them all, beside a new row.
    const words = world();
    const NOTES = [["Met at a fair", "Sent the deck"], ["Old friend", "Wants numbers"], ["Cold email", "Called twice"]] as const;
    const notes = (all: ReadonlyArray<readonly [string, string]>) => list(all).replace("Tier,Tier", "Notes,Notes");
    expect((await words.add(notes(NOTES))).keep).toMatchObject({ fieldsMade: 2, notKept: 0 });
    expect((await words.add(notes([...NOTES.map(([a, b]) => [b, a] as const), ["On leave", "Warm intro"]]))).keep).toMatchObject({ fieldsMade: 0, notKept: 0 });
    expect(await words.holds("company", ["firm0.test", "firm3.test"])).toEqual([{ Notes: "Met at a fair", "Notes (text)": "Sent the deck" }, { Notes: "Warm intro", "Notes (text)": "On leave" }]);
  });

  it("make no second field on later pastes when the first of two names has nothing in it", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "person", "fld_00000000indu", "Industry", "text");
    const FOCUS = ["Amber", "Birch", "Coral", "Dune"];
    const people = (header: string, row: (i: number) => string) => [`Name,Email,${header}`, ...FOCUS.map((_, i) => `Person ${i},p${i}@example.com,${row(i)}`)].join("\n");
    await add(people("Industry", (i) => FOCUS[i]!));
    const LIST = people("Industry focus,Industry,Industries", (i) => `${FOCUS[i]},,${["", "Elm", "Flint", "Gorse"][i]}`);
    await add(LIST);
    expect((await read(LIST)).outcome).toBe("nothing_to_add");
    // One with nothing in it anywhere still finds the field an earlier list made of its name, so no other is offered.
    await addField(ctx, db, "company", "fld_000000status", "Status (text)", "text");
    const empty = await read("Firm,Website,Sector,Status,Status\nHarbour Row,harbourrow.test,Home,,");
    expect(empty.outcome === "ready" && empty.batch.keep!.items.map((i) => [i.headers, i.kind, i.fieldLabel ?? i.label])).toEqual([[["Sector"], "new", "Sector"], [["Status", "Status"], "existing", "Status (text)"]]);
  });

  it("go where each went the last time when only new rows are pasted, though the first paste made a field nearer to one", async () => {
    const who = ["jo", "kim", "lee", "ash", "pat", "max"].map((n) => `${n}@example.com`);
    const sites = ["harbourrow", "oaklane", "millgate", "pineyard", "reedworks", "mossgate"].map((n) => `${n}.test`);
    const three = [["Contacted", "Seed"], ["Met", "Series A"], ["Passed", "Pre-seed"]];
    const cheques = [["Large", "2 of 25k"], ["Small", "1 of 50k"], ["Medium", "3 of 10k"]];
    const places = [["Leeds", "Kenya"], ["Cork", "Chile"], ["Bath", "Peru"]];
    for (const [object, yours, [a, b], rows, made] of [
      // Where someone is with you, and the rounds they back.
      ["person", "Deal stage", ["Stage", "Stages"], three, "Stages (text)"],
      ["person", "Round", ["Stages", "Stage"], three.map(([x, y]) => [y!, x!]), "Stage"],
      ["person", "Invests at", ["Stages", "Stage"], three.map(([x, y]) => [y!, x!]), "Stage"],
      ["person", "Cheque size", ["Cheque", "Cheques"], cheques, "Cheques (text)"],
      ["company", "Invests at", ["Stages", "Stage"], three.map(([x, y]) => [y!, x!]), "Stage (text)"],
      ["person", "Role", ["Title", "Job title"], [["Dr", "Partner"], ["Ms", "Buyer"], ["Mr", "Founder"]], "Job title"],
      ["company", "HQ City", ["HQ", "Location"], places, "Location"],
    ] as const) {
      const why = `${object} ${yours} ${a}`;
      const { db, read, add, holds } = world();
      await addField(ctx, db, object, "fld_0000000yours", yours, "text");
      const keys = object === "person" ? who : sites;
      // By its name, for one that is a choice of a select.
      const say = async (some: readonly string[]) => {
        const choices = (await readFieldList(ctx, object, db)).items.flatMap((f) => f.options ?? []);
        return (await holds(object, some)).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, choices.find((o) => o.id === v)?.label ?? v])));
      };
      const text = (all: ReadonlyArray<readonly (string | undefined)[]>, from = 0) => [`${object === "person" ? "Email" : "Firm,Website"},${a},${b}`, ...all.map((r, i) => `${object === "person" ? "" : `Firm ${from + i},`}${keys[from + i]},${r.join(",")}`)].join("\n");
      expect((await add(text(rows))).keep, why).toMatchObject({ fieldsMade: 1, notKept: 0 });
      expect(await say(keys.slice(0, 1)), why).toEqual([{ [yours]: rows[0]![0], [made]: rows[0]![1] }]);
      // One row more, then one the second says nothing on.
      expect((await add(text([rows[1]!], 3))).keep, why).toMatchObject({ fieldsMade: 0, notKept: 0 });
      expect((await add(text([[rows[0]![0], ""]], 4))).keep, why).toMatchObject({ fieldsMade: 0, notKept: 0 });
      expect(await say(keys.slice(3, 5)), why).toEqual([{ [yours]: rows[1]![0], [made]: rows[1]![1] }, { [yours]: rows[0]![0] }]);
      expect((await read(text([...rows, rows[1]!, [rows[0]![0], ""]]))).outcome, why).toBe("nothing_to_add");
    }
  });

  it("are asked about starting at the field with their values, though one was changed on the list since", async () => {
    const { db, read, add } = world();
    await addField(ctx, db, "person", "fld_0000000lastc", "Last contact", "select", ["2026-12-01", "2026-12-02", "2026-12-03"]);
    const list = (last: string) => `Name,Email,Date,Date\nJo Example,jo@example.com,2026-10-01,2026-12-01\nKim Sample,kim@example.com,2026-10-02,2026-12-02\nLee Tester,lee@example.com,2026-10-03,2026-12-03\nAsh Proof,ash@example.com,2026-10-04,${last}\nPat Trial,pat@example.com,2026-10-05,2026-12-01`;
    expect((await add(list("2026-12-02"))).keep).toMatchObject({ fieldsMade: 1, notKept: 0 });
    const again = await read(`${list("2026-12-03")}\nMax Dummy,max@example.com,2026-10-06,2026-12-01`);
    expect(again.outcome === "ready" && again.batch.keep!.items.map((i) => [i.headers, i.kind, i.fieldLabel ?? i.label, i.defaultUse])).toEqual([[["Date"], "existing", "Date", "existing"], [["Date"], "ask", "Last contact", "existing"]]);
  });

  it("go where each went the last time, though a field of yours took one of them, and so do new rows", async () => {
    for (const [header, yours, type, made, uses] of [["Status", "Fund status", "text", "Status (text)", "ask"], ["Industry", "Sector", "text", "Industry (text)", "existing"]] as const) {
      const { db, read, add, holds } = world();
      await addField(ctx, db, "company", "fld_0000000yours", yours, type);
      const LIST = `Firm,Website,${header},Contact Name,Email,${header}\nHarbour Row,harbourrow.test,Active,Jo Example,jo@harbourrow.test,Emailed\nOak Lane,oaklane.test,Closed,Kim Sample,kim@oaklane.test,Replied\nMill Gate,millgate.test,Paused,Lee Tester,lee@millgate.test,Bounced`;
      expect((await add(LIST)).keep, header).toMatchObject({ fieldsMade: 1, notKept: 0 });
      expect((await read(LIST)).outcome, header).toBe("nothing_to_add");
      for (const more of [["quill"], ["fennel", "cobble", "elm", "birch", "slate"]]) {
        const later = `${LIST}\n${more.map((x) => `${x} Partners,${x}.test,Active,Mo Person,mo@${x}.test,Replied`).join("\n")}`;
        const card = await read(later);
        if (card.outcome !== "ready") throw new Error(card.outcome);
        expect(card.batch.keep!.items.map((i) => [i.kind, i.fieldLabel]), header).toEqual([[uses, yours], ["existing", made]]);
        expect((await add(later)).keep, header).toMatchObject({ fieldsMade: 0, notKept: 0 });
        expect(await holds("company", ["harbourrow.test", ...more.map((x) => `${x}.test`)])).toEqual([{ [yours]: "Active", [made]: "Emailed" }, ...more.map(() => ({ [yours]: "Active", [made]: "Replied" }))]);
      }
      // Also before anybody has written to the contacts on the new rows, so the second has nothing in it.
      const unwritten = await read(`Firm,Website,${header},Contact Name,Email,${header}\nPine Yard,pine.test,Closed,Max Dummy,max@pine.test,\nReed Works,reed.test,Active,Pat Trial,pat@reed.test,`);
      expect(unwritten.outcome === "ready" && unwritten.batch.keep!.items.map((i) => [i.headers, i.kind, i.fieldLabel, i.defaultUse]), header).toEqual([[[header, header], uses, yours, "existing"]]);
      // Also when only the new rows are pasted, however few, and nothing says which was which.
      for (const more of [["moss", "sedge", "rush"], ["fern", "lark"], ["wren"]]) {
        const says = ["Active,Mo Person,mo,Replied", "Closed,Ann Demo,ann,Emailed", "Paused,Bo Dummy,bo,Bounced"].map((s) => s.split(","));
        const rows = more.map((x, i) => `${x} Partners,${x}.test,${says[i]![0]},${says[i]![1]},${says[i]![2]}@${x}.test,${says[i]![3]}`);
        expect((await add([LIST.split("\n")[0], ...rows].join("\n"))).keep, header).toMatchObject({ fieldsMade: 0, notKept: 0 });
        expect(await holds("company", more.map((x) => `${x}.test`)), header).toEqual(more.map((_, i) => ({ [yours]: says[i]![0], [made]: says[i]![3] })));
      }
    }
  });

  it("never ask about a select that has all they say, though their choices have commas in them", async () => {
    const { read, add } = world();
    const list = (stages: string[]) => `Name,Email,Stage\n${stages.map((s, i) => `Person ${i},p${i}@example.com,"${s}"`).join("\n")}`;
    const stages = ["Contacted, waiting", "Contacted, waiting", "Contacted, waiting", "Replied, waiting", "Replied, waiting", "Passed, too early", "Passed, too early", "Passed, too small"];
    await add(list(stages));
    const card = await read(list([...stages, "Contacted, waiting"]));
    if (card.outcome !== "ready") throw new Error(card.outcome);
    expect(card.batch.keep!.items.map((i) => [i.kind, i.label])).toEqual([["existing", "Stage"]]);
  });

  it("share a field with no other column, so the same list in any order adds nothing twice", async () => {
    for (const [header, row] of [["Stages,Stage,Stage of investment", "Seed,Growth,Seed"], ["Stage of investment,Stages,Stage", "Seed,Seed,Growth"]]) {
      const { read, add, holds } = world();
      const LIST = `Website,${header}\nharbourrow.test,${row}`;
      expect((await add(LIST)).keep).toMatchObject({ fieldsMade: 2, notKept: 1 });
      expect(await holds("company", ["harbourrow.test"])).toMatchObject([{ Stages: "Seed", "Stage of investment": "Seed" }]);
      expect((await read(LIST)).outcome).toBe("nothing_to_add");
    }
  });
});

describe("a column the card starts unticked", () => {
  it("is never counted as filled: the firms are here, and Add would fill nothing", async () => {
    const { read, add } = world();
    const firms = Array.from({ length: 12 }, (_, i) => `Firm ${i},firm${i}.test,Seed,${i ? "" : "Met in May"}`);
    const LIST = ["Firm,Website,Stage,Notes", ...firms].join("\n");
    await add(LIST);
    const again = await read(LIST);
    if (again.outcome !== "ready") throw new Error(again.outcome);
    // The one row with a note stays, so its box can still be ticked.
    expect(again.batch.rows).toHaveLength(1);
    expect(again.batch.keep!.fills).toEqual({ people: 0, companies: 0, values: 0 });
    expect(again.batch.keep!.items.find((i) => i.label === "Notes")).toMatchObject({ ticked: false, filled: 1 });
  });
});
