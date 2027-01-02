import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceDeps } from "@/lib/connectors/service";
import { upsertContactFromSignup } from "@/lib/crm/contactService";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { addPasteBatch } from "@/lib/crm/paste/apply";
import { addField, optionId } from "@/lib/crm/paste/testing/world";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { linkedinKey } from "@/lib/audience/linkedin";
import { personIdOf } from "@/lib/audience/personSync";
import { archiveStage, boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { introContext } from "@/lib/raise/said/introContext";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Contact } from "@/lib/types/contact";
import type { Signup } from "@/lib/types/signup";
import type { FindDeps } from "./find";
import { reviewInvestors } from "./find";
import { isFoundFirmsEnabled } from "./flags";
import { addAtFirm, AtFirmBody, readFoundFirms, readReach } from "./foundFirms";
import { withNobody } from "./onBoard";
import { ADMIN, CONNECTION, findWorld, foundFirmsSwitches, fundServer, HARBOUR, LARCH, NOW, seedFirm } from "./testing/world";
import { FIND_MESSAGES } from "./words";

/** A person at each firm you found (RAISE_FOUND_FIRMS_ENABLED). Every firm and person is made up. */

vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { testFirmsManifest } = await import("@/lib/connectors/testing/mcpServer");
  const m = parseManifest(testFirmsManifest);
  return { ...real, listConnectors: () => [m], getConnector: (id: string) => (id === m.id ? m : real.getConnector(id)), knownConnector: (id: string) => (id === m.id ? m : real.knownConnector(id)) };
});
// The board's values: refused this many times as if someone else had just changed them, or saved with no answer coming back.
const refuse = vi.hoisted(() => ({ times: 0 }));
const lose = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/lib/audience/fields", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/audience/fields")>();
  return {
    ...real,
    setFieldValues: async (...a: Parameters<typeof real.setFieldValues>) => {
      if (refuse.times > 0 && refuse.times--) return { ok: false as const, error: "stale" as const };
      const r = await real.setFieldValues(...a);
      if (lose.times > 0 && lose.times--) throw new Error("no answer");
      return r;
    },
  };
});
// Nothing here can reach a real database, whatever opens the default one.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const OTHER: TenantContext = { ...ADMIN, tenantId: "ten_b", userId: "u_b" };
const PAGE = "https://www.linkedin.com/in/jo-example";
const deps = () => ({ db, now: NOW });
let db: FakeFirestore;
let board: BoardWorld;
const person = (id: string) => db.raw("contacts", id) as unknown as Contact | undefined;
const byProfile = (handle: string) => personIdOf("ten_a", linkedinKey({ handle }));
const link = (id: string, companyId: string) => forTenant(ADMIN, db).contacts.update(id, { companyId });
const names = async () => {
  const r = await readFoundFirms(ADMIN, deps());
  return r.show ? r.firms.map((f) => f.name) : null;
};
const jo = (companyId: string, over: Record<string, unknown> = {}) => ({ companyId, firstName: "Jo", lastName: "Example", reach: "linkedin.com/in/jo-example", ...over });
/** Many people at a firm, none of them on the board. */
const crowd = (companyId: string, n: number, from = 0) => {
  for (let i = from; i < from + n; i++) {
    const id = `ct_${(i + 1).toString(16).padStart(40, "0")}`;
    db.seed("contacts", id, { tenantId: "ten_a", contactKey: `p${i}@crowd.example`, email: `p${i}@crowd.example`, companyId, memberOf: ["all"], sortKey: `2026-11-01T00:00:00.000Z|${id}` });
  }
};
/** Someone else's write, landing just after the next plain read of a person. */
const afterRead = (id: string, write: () => void) => {
  db.getFails = (c, d) => {
    if (c === "contacts" && d === id) {
      db.getFails = undefined;
      queueMicrotask(write);
    }
    return false;
  };
};
/** An admin takes a stage out of use in Data model. */
const changeFields = async (change: Parameters<typeof saveFieldListChange>[2]["change"]) => {
  const { rev } = await readFieldList(ADMIN, "person", db);
  const r = await saveFieldListChange(ADMIN, "person", { baseRev: rev, change, by: { type: "member", id: "u_admin" } }, db);
  if (!r.ok) throw new Error(r.error);
};
const archiveOption = (preset: string) => changeFields({ op: "archive_option", key: board.ids.stage, optionId: board.stage(preset) });

beforeEach(async () => {
  refuse.times = 0;
  lose.times = 0;
  db = new FakeFirestore();
  store.db = db;
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  board = await boardWorld(db);
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is on only with finding investors, a LinkedIn page enough and the Intro panel", () => {
    expect(isFoundFirmsEnabled()).toBe(true);
    for (const k of ["RAISE_FOUND_FIRMS_ENABLED", "CONNECTOR_INVESTORS_ENABLED", "PASTE_KEEP_ALL_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_REASONS_ENABLED", "RAISE_KIT_ENABLED"]) {
      vi.stubEnv(k, "1");
      expect(isFoundFirmsEnabled(), k).toBe(false);
      vi.stubEnv(k, "true");
    }
  });
});

describe("the firms that wait for a person", () => {
  it("are the ones a search's card added, with what the card saved about them", async () => {
    db = new FakeFirestore();
    const funds = { now: [HARBOUR, LARCH] as unknown[] };
    const server = fundServer(funds);
    const all: FindDeps & ServiceDeps = { db, transport: server.transport, limit: async () => false, log: () => {}, now: NOW, newId: () => CONNECTION, tenant: (async () => ({})) as unknown as FindDeps["tenant"], meaning: false };
    await findWorld(db, all);
    expect(await readFoundFirms(ADMIN, deps())).toEqual({ show: true, firms: [], total: 0, added: 0, stage: "Research" });
    const r = await reviewInvestors(ADMIN, { kind: "human", uid: "u_admin", role: "admin" }, { connectionId: CONNECTION, ask: {}, picked: ["harbourtable.example", "larch-capital.example"] }, all);
    if (!r.ok) throw new Error(r.error);
    expect(await addPasteBatch(ADMIN, r.value.batch.id, r.value.batch.rev, { db, nowMs: NOW.getTime() })).toMatchObject({ ok: true, added: { companies: 2 } });
    expect(await readFoundFirms(ADMIN, deps())).toEqual({
      show: true,
      total: 2,
      added: 2,
      stage: "Research",
      firms: [
        { companyId: deterministicCompanyId("ten_a", "harbourtable.example"), name: "Harbour Table Ventures", place: "Denmark", investsAt: "Pre-seed, Seed", profile: "https://mcp.example.test/funds/one", people: [], more: 0 },
        { companyId: deterministicCompanyId("ten_a", "larch-capital.example"), name: "Larch Capital", place: "Germany", investsAt: "Seed", profile: "https://mcp.example.test/funds/one", people: [], more: 0 },
      ],
    });
  });

  it("say the rounds and the place from the field that has them, when the brand has two that mean the same", async () => {
    await addField(ADMIN, db, "company", "fld_00000located", "Location", "text");
    // Funding stage takes one choice, so the card filled the one that can hold two; and it made a field beside the brand's own Headquarters, whose choices are something else.
    await addField(ADMIN, db, "company", "fld_00000funding", "Funding stage", "select", ["Seed", "Series A"]);
    await addField(ADMIN, db, "company", "fld_000000rounds", "Stage focus", "text");
    await addField(ADMIN, db, "company", "fld_000000region", "Headquarters", "select", ["North", "South"]);
    await addField(ADMIN, db, "company", "fld_000000000hq2", "Headquarters (text)", "text");
    // One whose name is only near is never read for them, nor the brand's own stages.
    await addField(ADMIN, db, "company", "fld_0000000notes", "Headquarters notes", "text");
    await addField(ADMIN, db, "company", "fld_0000000stage", "Stage", "select", ["Lead", "Customer"]);
    seedFirm(db, "teal.example", "Teal Ventures", { fields: { fld_000000rounds: "Seed, Series A", fld_000000000hq2: "Denmark" } });
    seedFirm(db, "moss.example", "Moss Fund", { fields: { fld_0000000notes: "By the river", fld_0000000stage: optionId("fld_0000000stage", 1) } });
    // With something in two of them, the one with the column's own name says it.
    seedFirm(db, "rowan.example", "Rowan Fund", { fields: { fld_00000located: "London", fld_000000000hq2: "Norway" } });
    const r = await readFoundFirms(ADMIN, deps());
    expect(r.show && r.firms.map((f) => [f.name, f.investsAt, f.place]).sort()).toEqual([["Moss Fund", null, null], ["Rowan Fund", null, "Norway"], ["Teal Ventures", "Seed, Series A", "Denmark"]]);
  });

  it("are the newest first, for 30 days, and never a pasted company, one of another brand's or one somebody is on the board for", async () => {
    const at = (day: string, via = "tool") => ({ addedBy: { kind: "member", id: "u_admin", at: `${day}T09:00:00.000Z`, via, source: "Acme Funds" } });
    seedFirm(db, "teal.example", "Teal Ventures", at("2026-12-01"));
    seedFirm(db, "moss.example", null, at("2026-12-20"));
    seedFirm(db, "old.example", "Old Oak", at("2026-11-23"));
    seedFirm(db, "pasted.example", "Pasted Partners", at("2026-12-23", "paste"));
    seedFirm(db, "work.example", "Work Domain", { addedBy: undefined });
    seedFirm(db, "theirs.example", "Theirs", {}, "ten_b");
    // Passed is on the board too: someone there has been asked.
    await link(await board.add({ email: "lee@fern.example", stage: "passed" }), seedFirm(db, "fern.example", "Fern Fund"));
    expect(await names()).toEqual(["moss.example", "Teal Ventures"]);
    // Three a tool found in that time, one of them with someone on the board.
    expect(await readFoundFirms(ADMIN, deps())).toMatchObject({ total: 2, added: 3 });
  });

  it("name the people already there, three of them, the most recently active first", async () => {
    const id = seedFirm(db, "teal.example", "Teal Ventures");
    for (const [n, day] of [["Ana", 1], ["Bo", 4], ["Cy", 3], ["Di", 2]] as const) await link(await board.add({ email: `${n.toLowerCase()}@teal.example`, first: n, last: "Example", activeAt: `2026-12-0${day}T00:00:00.000Z` }), id);
    await link(await board.add({ email: "gone@teal.example", first: "Gone", outside: true }), id);
    const r = await readFoundFirms(ADMIN, deps());
    expect(r).toMatchObject({ show: true, firms: [{ name: "Teal Ventures", people: [{ name: "Bo Example" }, { name: "Cy Example" }, { name: "Di Example" }], more: 1 }] });
  });

  it("are listed beside firms with more people than are read at once, and never one that has that many by itself", async () => {
    crowd(seedFirm(db, "big.example", "Big Fund"), 1000);
    seedFirm(db, "teal.example", "Teal Ventures");
    expect(await names()).toEqual(["Teal Ventures"]);
    db = new FakeFirestore();
    await boardWorld(db);
    // A few people each, and 1,020 between them.
    for (let i = 0; i < 30; i++) crowd(seedFirm(db, `fund-${i}.example`, `Fund ${i}`), 34, i * 34);
    expect(await names()).toHaveLength(30);
  });

  it("include one added today, however many were added before it", async () => {
    const old = { addedBy: { kind: "member", id: "u_admin", at: "2026-06-01T09:00:00.000Z", via: "tool", source: "Acme Funds on 1 Jun 2026" } };
    for (let i = 0; i < 1000; i++) seedFirm(db, `old-${i}.example`, `Old ${i}`, old);
    seedFirm(db, "teal.example", "Teal Ventures");
    expect(await names()).toEqual(["Teal Ventures"]);
  });

  it("say when two share a name, so a Firm typed on the board leaves neither out", async () => {
    const one = seedFirm(db, "blue-horizon.example", "Blue Horizon");
    seedFirm(db, "bluehorizon-capital.example", "Blue horizon ");
    seedFirm(db, "teal.example", "Teal Ventures");
    await addAtFirm(ADMIN, jo(one), deps());
    const r = await readFoundFirms(ADMIN, deps());
    if (!r.show) throw new Error("no board");
    expect(r.firms.map((f) => [f.name, f.sameName])).toEqual([
      ["Blue horizon", true],
      ["Teal Ventures", undefined],
    ]);
    expect(withNobody(r.firms, ["Blue Horizon", "Teal Ventures"]).map((f) => f.name)).toEqual(["Blue horizon"]);
  });

  it("start people at the board's first stage in play once Research is out of use, never a loan's or a grant's", async () => {
    await boardWorld(db, { kit: "funding" });
    await board.refresh();
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    await archiveOption("research");
    expect(await readFoundFirms(ADMIN, deps())).toMatchObject({ show: true, total: 1, stage: "Contacted" });
    const r = await addAtFirm(ADMIN, jo(firm), deps());
    expect(r).toMatchObject({ ok: true, value: { outcome: "added", stage: "Contacted" } });
    expect(person(byProfile("jo-example"))?.fields?.[board.ids.stage]).toBe(board.stage("contacted"));
  });

  it("are nowhere on a funding board, or with the board's Stage out of use", async () => {
    seedFirm(db, "teal.example", "Teal Ventures");
    await archiveStage(ADMIN, db);
    expect(await readFoundFirms(ADMIN, deps())).toEqual({ show: false });
    db = new FakeFirestore();
    board = await boardWorld(db, { kit: "funding" });
    // A stage of the team's own, which is no reason to put an investor on a board of loans and grants.
    await changeFields({ op: "add_option", key: board.ids.stage, label: "Talking" });
    const id = seedFirm(db, "teal.example", "Teal Ventures");
    expect(await readFoundFirms(ADMIN, deps())).toEqual({ show: false });
    expect(await addAtFirm(ADMIN, jo(id), deps())).toMatchObject({ ok: false, status: 409, error: "not_set_up" });
  });
});

describe("someone new at a firm", () => {
  it("is added by hand from a LinkedIn page: linked to the firm, on the first stage, never with consent", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const r = await addAtFirm(ADMIN, jo(firm), deps());
    const id = byProfile("jo-example");
    expect(r).toEqual({ ok: true, status: 201, value: { outcome: "added", person: { id, name: "Jo Example" }, stage: "Research", intro: true } });
    expect(person(id)).toMatchObject({
      companyId: firm,
      email: null,
      linkedin: "https://www.linkedin.com/in/jo-example",
      reach: "no",
      addedBy: { kind: "member", id: "u_admin", at: NOW.toISOString(), via: "form", source: "Acme Funds on 24 Dec 2026" },
      fields: { [board.ids.stage]: board.stage("research"), [board.ids.firm]: "Teal Ventures" },
    });
    expect(person(id)).not.toHaveProperty("consent");
    expect(person(id)).not.toHaveProperty("consents");
    const events = db.dump("ontology_events") as unknown as Array<{ kind: string; personId: string; properties: Record<string, unknown> }>;
    expect(events.filter((e) => e.personId === id && e.kind === "record.created").map((e) => e.properties)).toEqual([{ object: "person", via: "form", source: "Acme Funds on 24 Dec 2026" }]);
    expect(events.some((e) => e.kind === "consent.recorded")).toBe(false);
    expect(db.raw("companies", firm)).toMatchObject({ contactCount: 1 });
    expect(await names()).toEqual([]);
    // They never gave the brand their details, so their first intro starts with the line that says so.
    expect(await introContext(ADMIN, id, { db, granted: async () => true })).toMatchObject({ fromPaste: true, onBoard: true, firm: "Teal Ventures", company: { id: firm } });
  });

  it("is one person however their page is written, and when it is sent twice at once", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const both = await Promise.all([addAtFirm(ADMIN, jo(firm), deps()), addAtFirm({ ...ADMIN, userId: "u_two" }, jo(firm), deps())]);
    expect(both.every((r) => r.ok)).toBe(true);
    for (const reach of ["HTTPS://UK.LinkedIn.com/IN/Jo-Example/", "https://m.linkedin.com/in/jo-example?trk=x#about", "http://www.linkedin.com/in/jo%2Dexample/details/experience/"]) {
      expect(await addAtFirm(ADMIN, jo(firm, { reach }), deps()), reach).toMatchObject({ ok: true, value: { outcome: "here" } });
    }
    expect(db.dump("contacts")).toHaveLength(1);
    const events = db.dump("ontology_events") as unknown as Array<{ kind: string }>;
    expect(events.filter((e) => e.kind === "record.created")).toHaveLength(1);
    expect(db.raw("companies", firm)).toMatchObject({ contactCount: 1 });
  });

  it("is counted at the firm beside someone added at the same moment", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    await Promise.all([addAtFirm(ADMIN, jo(firm), deps()), addAtFirm(ADMIN, jo(firm, { firstName: "Sam", reach: "sam@teal.example" }), deps())]);
    expect(db.dump("contacts")).toHaveLength(2);
    expect(db.raw("companies", firm)).toMatchObject({ contactCount: 2 });
  });

  it("works at that firm whatever their address says", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const r = await addAtFirm(ADMIN, jo(firm, { reach: "Jo@TealVC.example", lastName: undefined }), deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.value.person.name).toBe("Jo");
    expect(person(r.value.person.id)).toMatchObject({ email: "jo@tealvc.example", companyId: firm, lastName: null });
  });

  it("is turned down in words when a name or a way to reach them is missing or wrong, writing nothing", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    for (const [over, error] of [
      [{ firstName: "" }, "name_needed"],
      [{ reach: "" }, "reach_needed"],
      [{ reach: "Jo at Teal" }, "bad_reach"],
      [{ reach: "https://www.linkedin.com/company/teal" }, "company_page"],
    ] as const)
      expect(await addAtFirm(ADMIN, jo(firm, over), deps())).toEqual({ ok: false, status: 400, error, message: FIND_MESSAGES[error] });
    expect(db.dump("contacts")).toEqual([]);
  });

  it("is on the board after the values are refused once, or saved with no answer, and in People with the words for it when they keep being refused", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    refuse.times = 1;
    expect(await addAtFirm(ADMIN, jo(firm), deps())).toMatchObject({ ok: true, status: 201, value: { outcome: "added", stage: "Research" } });
    lose.times = 1;
    expect(await addAtFirm(ADMIN, jo(firm, { firstName: "Eve", reach: "linkedin.com/in/eve-example" }), deps())).toMatchObject({ ok: true, status: 201, value: { outcome: "added", stage: "Research" } });
    refuse.times = 9;
    const sam = await addAtFirm(ADMIN, { companyId: firm, firstName: "Sam", reach: "sam@teal.example" }, deps());
    expect(sam).toMatchObject({ ok: false, status: 409, error: "not_placed", message: FIND_MESSAGES.not_placed });
    if (sam.ok) throw new Error("added");
    expect(person(sam.personId!)).toMatchObject({ firstName: "Sam", companyId: firm });
    expect(person(sam.personId!)?.fields?.[board.ids.stage]).toBeUndefined();
  });
});

describe("someone already in People", () => {
  it("goes on the board with only what was empty filled", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@teal.example", first: "Joanna", tier: "a" });
    const r = await addAtFirm(ADMIN, jo(firm, { reach: "jo@teal.example" }), deps());
    expect(r).toEqual({ ok: true, status: 200, value: { outcome: "placed", person: { id, name: "Joanna Example" }, stage: "Research", intro: true } });
    expect(person(id)).toMatchObject({ firstName: "Joanna", lastName: "Example", companyId: firm, fields: { [board.ids.stage]: board.stage("research"), [board.ids.firm]: "Teal Ventures", [board.ids.tier]: expect.any(String) } });
    // They weren't added here, so nothing says so.
    expect(person(id)).not.toHaveProperty("addedBy");
    expect(await names()).toEqual([]);
  });

  it("is found by a LinkedIn page they have beside an address", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@teal.example", first: "Jo" });
    await forTenant(ADMIN, db).contacts.update(id, { linkedin: PAGE });
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "https://uk.linkedin.com/in/Jo-Example/?trk=x" }), deps())).toMatchObject({ ok: true, value: { outcome: "placed", person: { id } } });
    expect(person(byProfile("jo-example"))).toBeUndefined();
  });

  it("is found by LinkedIn's own member id typed in lower case, when their page has its capitals", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@home.example", first: "Jo" });
    const word = "acoaabcdefghijklmnopqrstuvwxyz0123456789";
    await forTenant(ADMIN, db).contacts.update(id, { searchTokens: ["jo", word], linkedin: "https://www.linkedin.com/in/ACoAABcDeFgHiJkLmNoPqRsTuVwXyZ0123456789" });
    // Someone at this firm with the same word to search by, and another page, isn't who was typed.
    const other = await board.add({ email: "lee@home.example", first: "Lee" });
    await forTenant(ADMIN, db).contacts.update(other, { companyId: firm, searchTokens: ["lee", word], linkedin: PAGE });
    expect(await addAtFirm(ADMIN, jo(firm, { reach: `linkedin.com/in/${word}` }), deps())).toMatchObject({ ok: true, value: { person: { id } } });
    expect(db.dump("contacts")).toHaveLength(2);
  });

  it("is found by LinkedIn's own member id, which used to be kept in lower case", async () => {
    const page = "https://www.linkedin.com/in/ACoAABcDeFgHiJkLmNoPqRsTuVwXyZ012345678";
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@example.com", first: "Jo" });
    await forTenant(ADMIN, db).contacts.update(id, { linkedin: page.toLowerCase() });
    expect(await addAtFirm(ADMIN, jo(firm, { reach: page }), deps())).toMatchObject({ ok: true, value: { person: { id } } });
    // Someone new keeps its capitals: their page doesn't open without them.
    const other = page.replace("012345678", "876543210");
    expect(await addAtFirm(ADMIN, jo(firm, { firstName: "Lee", reach: other }), deps())).toMatchObject({ ok: true, status: 201 });
    expect((db.dump("contacts") as unknown as Contact[]).map((c) => c.linkedin).sort()).toEqual([other, page.toLowerCase()].sort());
  });

  it("is the one the board can show, when someone who left holds the same page", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const left = await board.add({ email: "jo.old@home.example", first: "Jo", outside: true });
    const here = await board.add({ email: "jo@teal.example", first: "Jo" });
    for (const id of [left, here]) await forTenant(ADMIN, db).contacts.update(id, { linkedin: PAGE });
    expect(await addAtFirm(ADMIN, jo(firm), deps())).toMatchObject({ ok: true, value: { person: { id: here } } });
  });

  it("is the one already at this firm, when someone at another firm holds the same page", async () => {
    const [teal, moss] = [seedFirm(db, "teal.example", "Teal Ventures"), seedFirm(db, "moss.example", "Moss Partners")];
    await addAtFirm(ADMIN, jo(moss), deps());
    expect(person(byProfile("jo-example"))).toMatchObject({ companyId: moss });
    const id = await board.add({ email: "jo@teal.example", first: "Jo" });
    await forTenant(ADMIN, db).contacts.update(id, { companyId: teal, linkedin: PAGE });
    expect(await addAtFirm(ADMIN, jo(teal), deps())).toMatchObject({ ok: true, value: { outcome: "placed", person: { id } } });
  });

  it("goes on the board straight after they sign up, before anything has put them in Everyone", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const at = NOW.toISOString();
    const signup = { id: "sig_1", tenantId: "ten_a", campaignId: "launch", email: "jo@teal.example", firstName: "Jo", lastName: null, phone: null, status: "verified_active", verified: true, createdAt: at, amountReferred: 0, score: 1, referralToken: "ABCDEFGHJ" } as unknown as Signup;
    db.seed("signups", signup.id, signup as unknown as Record<string, unknown>);
    // As the sign up route leaves them until its own sync, a moment later, or the sweep's.
    expect((await upsertContactFromSignup(ADMIN, { id: "launch" } as Campaign, signup, { db, now: at }))?.contact).toMatchObject({ needsSync: true });
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "jo@teal.example" }), deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
  });

  it("keeps the stage they are at, and the firm leaves the list once they are linked to it", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@teal.example", first: "Jo", stage: "contacted", firm: "Teal" });
    expect(await names()).toEqual(["Teal Ventures"]);
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps())).toEqual({ ok: true, status: 200, value: { outcome: "here", person: { id, name: "Jo" }, stage: "Contacted", intro: true } });
    expect(person(id)).toMatchObject({ companyId: firm, fields: { [board.ids.stage]: board.stage("contacted"), [board.ids.firm]: "Teal" } });
    expect(await names()).toEqual([]);
    expect(db.raw("companies", firm)).toMatchObject({ contactCount: 1 });
  });

  it("with only a phone number goes on the board, but no intro can go to them", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@teal.example", first: "Jo" });
    await forTenant(ADMIN, db).contacts.update(id, { email: null, phone: "+44 20 7946 0000" });
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research", intro: false } });
  });

  it("is read twice more when someone else changed them meanwhile, and no more than that", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const [jo, sam] = [await board.add({ email: "jo@teal.example", first: "Jo" }), await board.add({ email: "sam@teal.example", first: "Sam" })];
    refuse.times = 2;
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: jo }, deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
    refuse.times = 3;
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: sam }, deps())).toMatchObject({ ok: false, status: 409, error: "not_placed", personId: sam });
  });

  it("isn't said to have missed the board, or to have been on it, when they were saved with no answer", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@teal.example", first: "Jo" });
    lose.times = 1;
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
  });

  it("put on the board at two firms at once ends at one, the one its answer names", async () => {
    const [teal, moss] = [seedFirm(db, "teal.example", "Teal Ventures"), seedFirm(db, "moss.example", "Moss Partners")];
    const id = await board.add({ email: "jo@home.example", first: "Jo" });
    const answers = await Promise.all([teal, moss].map((companyId) => addAtFirm(ADMIN, { companyId, personId: id }, deps())));
    expect(answers.map((a) => (a.ok ? a.value.outcome : a.error)).sort()).toEqual(["elsewhere", "placed"]);
    const [companyId, firm] = answers[0]!.ok ? [teal, "Teal Ventures"] : [moss, "Moss Partners"];
    expect(person(id)).toMatchObject({ companyId, fields: { [board.ids.firm]: firm } });
  });

  it("keeps a name and a company saved by someone else in between", async () => {
    const [teal, moss] = [seedFirm(db, "teal.example", "Teal Ventures"), seedFirm(db, "moss.example", "Moss Partners")];
    const id = await board.add({ email: "jo@home.example" });
    await forTenant(ADMIN, db).contacts.update(id, { linkedin: PAGE });
    afterRead(id, () => db.seed("contacts", id, { ...(db.raw("contacts", id) as object), firstName: "Joanna", lastName: "Rivers", companyId: moss }));
    expect(await addAtFirm(ADMIN, jo(teal), deps())).toMatchObject({ ok: false, error: "elsewhere" });
    expect(person(id)).toMatchObject({ firstName: "Joanna", lastName: "Rivers", companyId: moss });
  });

  it("at another company is left alone, and the answer says where", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const id = await board.add({ email: "jo@moss.example", first: "Jo" });
    await link(id, seedFirm(db, "moss.example", "Moss Partners"));
    const before = JSON.stringify([db.dump("contacts"), db.dump("companies"), db.dump("ontology_events")]);
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "jo@moss.example" }), deps())).toEqual({
      ok: false,
      status: 409,
      error: "elsewhere",
      message: "Jo Example is already in People, at Moss Partners. Nothing was changed. To put them on the board, set Stage on their page.",
      personId: id,
    });
    expect(JSON.stringify([db.dump("contacts"), db.dump("companies"), db.dump("ontology_events")])).toBe(before);
    // On the board already, so there is nothing to set. Jo's last name isn't Sam's.
    const sam = await board.add({ email: "sam@moss.example", first: "Sam", stage: "contacted" });
    await link(sam, deterministicCompanyId("ten_a", "moss.example"));
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "sam@moss.example" }), deps())).toMatchObject({ ok: false, error: "elsewhere", message: "Sam is already on the board, at Moss Partners. Nothing was changed." });
  });

  it("is put at this firm when their only company was worked out from their address, and isn't in Companies", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const guess = deterministicCompanyId("ten_a", "tealvc.example");
    const id = await board.add({ email: "jo@tealvc.example", first: "Jo" });
    await link(id, guess);
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "jo@tealvc.example" }), deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
    expect(person(id)).toMatchObject({ companyId: firm, fields: { [board.ids.firm]: "Teal Ventures" } });
    expect(await names()).toEqual([]);
    // With no name typed and none missing, their link is still put right.
    const sam = await board.add({ email: "sam@tealvc.example", first: "Sam" });
    await link(sam, guess);
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: sam }, deps())).toMatchObject({ ok: true });
    expect(person(sam)).toMatchObject({ companyId: firm });
  });

  it("whose Firm names another firm is left alone, linked to none in Companies or not", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    // From a list with a firm's name and no website, so there was no company to link.
    const id = await board.add({ email: "jo@home.example", first: "Jo", stage: "contacted", firm: "Larch Capital" });
    const before = JSON.stringify([db.dump("contacts"), db.dump("companies"), db.dump("ontology_events")]);
    const answer = { ok: false, status: 409, error: "elsewhere", message: "Jo Example is already on the board, at Larch Capital. Nothing was changed.", personId: id };
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "jo@home.example" }), deps())).toEqual(answer);
    expect(JSON.stringify([db.dump("contacts"), db.dump("companies"), db.dump("ontology_events")])).toBe(before);
    await link(id, deterministicCompanyId("ten_a", "home.example"));
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "jo@home.example" }), deps())).toEqual(answer);
    // Someone types it while they are being put on the board.
    const sam = await board.add({ email: "sam@home.example", first: "Sam" });
    afterRead(sam, () => db.seed("contacts", sam, { ...(db.raw("contacts", sam) as object), fields: { [board.ids.firm]: "Moss Partners" } }));
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: sam }, deps())).toMatchObject({ ok: false, error: "elsewhere", message: expect.stringContaining("at Moss Partners.") });
    expect(person(sam)).not.toHaveProperty("companyId");
  });

  it("who has moved here is no longer at the company they are still linked to, as their Firm says", async () => {
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    const [teal, moss] = [seedFirm(db, "teal.example", "Teal Ventures"), seedFirm(db, "moss.example", "Moss Partners")];
    const id = await board.add({ email: "jo@moss.example", first: "Jo", stage: "contacted", firm: "Teal Ventures" });
    await link(id, moss);
    expect(await addAtFirm(ADMIN, jo(teal, { reach: "jo@moss.example" }), deps())).toMatchObject({ ok: true, value: { outcome: "here", stage: "Contacted" } });
    // Their link stays, and only the name they had none of is filled.
    expect(person(id)).toMatchObject({ companyId: moss, lastName: "Example", fields: { [board.ids.firm]: "Teal Ventures" } });
    const sam = await board.add({ email: "sam@moss.example", first: "Sam", firm: "Teal Ventures" });
    await link(sam, moss);
    expect(await addAtFirm(ADMIN, { companyId: teal, personId: sam }, deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
    // A Firm that could be either, or names a third, moves nobody.
    // Nor does one only like this firm's name, as the page looks for the whole of it.
    for (const [i, named] of ["-", "Larch Capital", "Teal"].entries()) {
      const other = await board.add({ email: `r${i}@moss.example`, first: "Ana", firm: named });
      await link(other, moss);
      expect(await addAtFirm(ADMIN, { companyId: teal, personId: other }, deps()), named).toMatchObject({ ok: false, error: "elsewhere" });
    }
    // As today while the page is off.
    vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
    expect(await addAtFirm(ADMIN, { companyId: teal, personId: sam }, deps())).toMatchObject({ ok: false, error: "elsewhere" });
  });

  it("whose Firm is this one's name another way is linked to it, and keeps it as it was written", async () => {
    const firm = seedFirm(db, "asbergvc.example", "Åsberg & Søn Ventures");
    for (const [i, named] of ["Asberg & Son", "The Åsberg & Søn Ventures LLP", "Asberg and Son VC", "AsbergVC", "-", "N/A"].entries()) {
      const id = await board.add({ email: `p${i}@home.example`, first: "Jo", firm: named });
      expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps()), named).toMatchObject({ ok: true, value: { outcome: "placed" } });
      expect(person(id)).toMatchObject({ companyId: firm, fields: { [board.ids.firm]: named } });
    }
    for (const [i, named] of ["Åsberg Harbour Capital", "Son"].entries()) {
      const id = await board.add({ email: `q${i}@home.example`, first: "Jo", firm: named });
      expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps()), named).toMatchObject({ ok: false, error: "elsewhere" });
      // Someone linked them to this firm since, and that says more than a Firm typed on the board.
      await link(id, firm);
      expect(await addAtFirm(ADMIN, { companyId: firm, personId: id }, deps()), named).toMatchObject({ ok: true, value: { outcome: "placed" } });
      expect(person(id)?.fields?.[board.ids.firm]).toBe(named);
    }
    // Two names with nothing but words any firm can have are two firms.
    const plain = seedFirm(db, "seedfund.example", "The Seed Fund");
    const id = await board.add({ email: "sam@home.example", first: "Sam", firm: "Capital Partners" });
    expect(await addAtFirm(ADMIN, { companyId: plain, personId: id }, deps())).toMatchObject({ ok: false, error: "elsewhere" });
  });

  it("keeps the name they have when another's is typed with an address the firm shares", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const add = (firstName: string, lastName?: string) => addAtFirm(ADMIN, { companyId: firm, firstName, ...(lastName ? { lastName } : {}), reach: "hello@teal.example" }, deps());
    const first = await add("Jo");
    if (!first.ok) throw new Error(first.error);
    expect(await add("Sam", "Sample")).toMatchObject({ ok: true, value: { outcome: "here", person: { name: "Jo" } } });
    expect(person(first.value.person.id)).toMatchObject({ firstName: "Jo", lastName: null });
    // Theirs, once it is typed in full.
    expect(await add("JOANNA", "Sandford")).toMatchObject({ ok: true, value: { person: { name: "Jo Sandford" } } });
    expect(person(first.value.person.id)).toMatchObject({ firstName: "Jo", lastName: "Sandford", searchTokens: expect.arrayContaining(["jo", "sandford"]) });
    // A last name of another's gives no first name either, and a whole name kept as a first name has its last name already.
    for (const [has, name] of [[{ firstName: null, lastName: "Rivers" }, "Rivers"], [{ firstName: "Jo Example", lastName: null }, "Jo Example"]] as const) {
      await forTenant(ADMIN, db).contacts.update(first.value.person.id, has);
      expect(await add("Jo", "Example")).toMatchObject({ ok: true, value: { person: { name } } });
      expect(person(first.value.person.id)).toMatchObject(has);
    }
  });

  it("isn't put on the board once they have left Everyone, been erased, or belong to another brand", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const left = await board.add({ email: "left@teal.example", first: "Jo", outside: true });
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: left }, deps())).toMatchObject({ ok: false, status: 409, error: "not_in_everyone", personId: left });
    expect(person(left)).not.toHaveProperty("companyId");
    const theirs = await (await boardWorld(db, { ctx: OTHER })).add({ email: "jo@teal.example", first: "Jo" });
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: theirs }, deps())).toMatchObject({ ok: false, status: 404, error: "person_gone" });
    expect(person(theirs)).not.toHaveProperty("companyId");
  });
});

describe("the firm asked for", () => {
  it("must be one a tool found for this brand", async () => {
    const theirs = seedFirm(db, "theirs.example", "Theirs", {}, "ten_b");
    const pasted = seedFirm(db, "pasted.example", "Pasted Partners", { addedBy: { kind: "member", id: "u_admin", at: NOW.toISOString(), via: "paste", source: "A list" } });
    for (const id of [theirs, pasted, deterministicCompanyId("ten_a", "nowhere.example")]) expect(await addAtFirm(ADMIN, jo(id), deps())).toMatchObject({ ok: false, status: 404, error: "firm_gone" });
    expect(db.dump("contacts")).toEqual([]);
  });

  it("comes with a person typed in or one already here, never both or anything else", () => {
    const companyId = deterministicCompanyId("ten_a", "teal.example");
    const personId = byProfile("jo-example");
    expect(AtFirmBody.safeParse(jo(companyId)).success && AtFirmBody.safeParse({ companyId, personId }).success).toBe(true);
    for (const bad of [{ companyId }, { ...jo(companyId), personId }, { ...jo(companyId), tenantId: "ten_b" }, jo("co_/../x"), jo("ct_1"), { companyId, personId: "u_1" }, jo(companyId, { firstName: "x".repeat(101) })]) expect(AtFirmBody.safeParse(bad).success).toBe(false);
  });
});

describe("readReach", () => {
  it("takes a person's LinkedIn page or an address, and names a firm's page", () => {
    expect(readReach(" https://www.linkedin.com/in/Jo-Example/details/ ")).toEqual({ email: null, profile: { handle: "jo-example", url: "https://www.linkedin.com/in/jo-example" } });
    expect(readReach("jo@teal.example")).toEqual({ email: "jo@teal.example", profile: null });
    for (const v of ["linkedin.com", "linkedin.com/sales/lead/x", "jo@", `${"x".repeat(320)}@teal.example`]) expect(readReach(v)).toEqual({ error: "bad_reach" });
    expect(readReach("linkedin.com/school/teal")).toEqual({ error: "company_page" });
  });

  it("reads either as people paste them, with what a copy brings along", () => {
    const zero = String.fromCharCode(0x200b);
    // Marks that say which way text runs, as a copy from a mail app brings them, and a hyphen only a line break shows.
    const [from, to, soft] = [0x202a, 0x202c, 0xad].map((c) => String.fromCharCode(c));
    for (const v of ["mailto:jo@teal.example", "mailto:jo@teal.example?subject=Hi", "<jo@teal.example>", "Jo Example <jo@teal.example>", '"Jo Example" <jo@teal.example>;', "jo@teal.example,", "(jo@teal.example).", `${zero}jo@teal.example${zero}`, `${from}jo@teal.example${to}`, `jo@teal${soft}.example`, "“jo@teal.example”", "‘jo@teal.example’,", "«jo@teal.example»", "„jo@teal.example“", "‚jo@teal.example‘", "‹jo@teal.example›", "`jo@teal.example`"])
      expect(readReach(v), v).toEqual({ email: "jo@teal.example", profile: null });
    for (const v of [`${PAGE}.`, `<${PAGE}>`, `${zero}${PAGE}/`]) expect(readReach(v), v).toEqual({ email: null, profile: { handle: "jo-example", url: PAGE } });
    expect(readReach("jo.o'example+seed@teal.example")).toEqual({ email: "jo.o'example+seed@teal.example", profile: null });
  });

  it("never takes a page on another site for an address", () => {
    for (const v of ["https://social.example/@jo.example", "social.example/@jo@social.example", "https://jo@teal.example", "jo@teal.example?x=1", "sam@teal.example,jo@teal.example", "Jo„jo@teal.example“"]) expect(readReach(v), v).toEqual({ error: "bad_reach" });
  });
});

describe("a firm on the brand's own lists (RAISE_BRIEF_ENABLED)", () => {
  const pasted = (over: Record<string, unknown> = {}) => seedFirm(db, "harbour-row.example", "Harbour Row Capital", { addedBy: { kind: "member", id: "u_admin", at: "2026-12-20T09:00:00.000Z", via: "paste", source: "An event list" }, investor: true, ...over });
  beforeEach(() => {
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    // As production has it: no tool, and no list of firms found.
    for (const k of ["RAISE_FOUND_FIRMS_ENABLED", "CONNECTOR_INVESTORS_ENABLED"]) vi.stubEnv(k, "false");
  });

  it("takes a person too, who keeps where the firm came from", async () => {
    const firm = pasted();
    const id = byProfile("jo-example");
    expect(await addAtFirm(ADMIN, jo(firm), deps())).toEqual({ ok: true, status: 201, value: { outcome: "added", person: { id, name: "Jo Example" }, stage: "Research", intro: true } });
    expect(person(id)).toMatchObject({ companyId: firm, reach: "no", addedBy: { via: "form", source: "An event list" }, fields: { [board.ids.stage]: board.stage("research"), [board.ids.firm]: "Harbour Row Capital" } });
    expect(person(id)).not.toHaveProperty("consent");
  });

  it("takes one on a list pasted before investors were marked, and at a company marked as one that came another way", async () => {
    expect(await addAtFirm(ADMIN, jo(pasted({ investor: undefined })), deps())).toMatchObject({ ok: true, status: 201 });
    const firm = seedFirm(db, "fennel-street.example", "Fennel Street Angels", { addedBy: undefined, investor: true });
    expect(await addAtFirm(ADMIN, jo(firm, { firstName: "Sam", reach: "sam@fennel-street.example" }), deps())).toMatchObject({ ok: true, status: 201 });
    // Nothing says where the firm came from, and their first intro still tells them where their details did.
    const sam = personIdOf("ten_a", "sam@fennel-street.example");
    expect(person(sam)?.addedBy).toMatchObject({ via: "form", source: "your list of investors" });
    expect(await introContext(ADMIN, sam, { db, granted: async () => true })).toMatchObject({ fromPaste: true });
  });

  it("is the only other company that does: never one that came another way, or another brand's", async () => {
    const customer = seedFirm(db, "a-customer.example", "A Customer", { addedBy: undefined });
    const theirs = seedFirm(db, "theirs.example", "Theirs", { investor: true }, "ten_b");
    for (const id of [customer, theirs, deterministicCompanyId("ten_a", "nobody.example")]) expect(await addAtFirm(ADMIN, jo(id), deps())).toMatchObject({ ok: false, status: 404, error: "firm_gone" });
    expect(db.dump("contacts")).toEqual([]);
  });

  it("takes nobody with the switch off, as before", async () => {
    vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
    expect(await addAtFirm(ADMIN, jo(pasted()), deps())).toMatchObject({ ok: false, status: 404, error: "firm_gone" });
  });
});
