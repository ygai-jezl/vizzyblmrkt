import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceDeps } from "@/lib/connectors/service";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { addPasteBatch } from "@/lib/crm/paste/apply";
import { linkedinKey } from "@/lib/audience/linkedin";
import { personIdOf } from "@/lib/audience/personSync";
import { archiveStage, boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { introContext } from "@/lib/raise/said/introContext";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Contact } from "@/lib/types/contact";
import type { FindDeps } from "./find";
import { reviewInvestors } from "./find";
import { isFoundFirmsEnabled } from "./flags";
import { addAtFirm, AtFirmBody, readFoundFirms, readReach } from "./foundFirms";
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
// The board's values, refused this many times as if someone else had just changed them.
const refuse = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/lib/audience/fields", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/audience/fields")>();
  return { ...real, setFieldValues: async (...a: Parameters<typeof real.setFieldValues>) => (refuse.times > 0 && refuse.times-- ? { ok: false as const, error: "stale" as const } : real.setFieldValues(...a)) };
});

const OTHER: TenantContext = { ...ADMIN, tenantId: "ten_b", userId: "u_b" };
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

beforeEach(async () => {
  refuse.times = 0;
  db = new FakeFirestore();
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
    expect(await readFoundFirms(ADMIN, deps())).toEqual({ show: true, firms: [], total: 0, stage: "Research" });
    const r = await reviewInvestors(ADMIN, { kind: "human", uid: "u_admin", role: "admin" }, { connectionId: CONNECTION, ask: {}, picked: ["harbourtable.example", "larch-capital.example"] }, all);
    if (!r.ok) throw new Error(r.error);
    expect(await addPasteBatch(ADMIN, r.value.batch.id, r.value.batch.rev, { db, nowMs: NOW.getTime() })).toMatchObject({ ok: true, added: { companies: 2 } });
    expect(await readFoundFirms(ADMIN, deps())).toEqual({
      show: true,
      total: 2,
      stage: "Research",
      firms: [
        { companyId: deterministicCompanyId("ten_a", "harbourtable.example"), name: "Harbour Table Ventures", place: "Denmark", investsAt: "Pre-seed, Seed", profile: "https://mcp.example.test/funds/one", people: [], more: 0 },
        { companyId: deterministicCompanyId("ten_a", "larch-capital.example"), name: "Larch Capital", place: "Germany", investsAt: "Seed", profile: "https://mcp.example.test/funds/one", people: [], more: 0 },
      ],
    });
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
  });

  it("name the people already there, three of them, the most recently active first", async () => {
    const id = seedFirm(db, "teal.example", "Teal Ventures");
    for (const [n, day] of [["Ana", 1], ["Bo", 4], ["Cy", 3], ["Di", 2]] as const) await link(await board.add({ email: `${n.toLowerCase()}@teal.example`, first: n, last: "Example", activeAt: `2026-12-0${day}T00:00:00.000Z` }), id);
    await link(await board.add({ email: "gone@teal.example", first: "Gone", outside: true }), id);
    const r = await readFoundFirms(ADMIN, deps());
    expect(r).toMatchObject({ show: true, firms: [{ name: "Teal Ventures", people: [{ name: "Bo Example" }, { name: "Cy Example" }, { name: "Di Example" }], more: 1 }] });
  });

  it("are nowhere on a funding board, or with the board's Stage out of use", async () => {
    seedFirm(db, "teal.example", "Teal Ventures");
    await archiveStage(ADMIN, db);
    expect(await readFoundFirms(ADMIN, deps())).toEqual({ show: false });
    db = new FakeFirestore();
    await boardWorld(db, { kit: "funding" });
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

  it("is on the board after the values are refused once, and in People with the words for it when they keep being", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    refuse.times = 1;
    expect(await addAtFirm(ADMIN, jo(firm), deps())).toMatchObject({ ok: true, status: 201, value: { outcome: "added", stage: "Research" } });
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
    await forTenant(ADMIN, db).contacts.update(id, { linkedin: "https://www.linkedin.com/in/jo-example" });
    expect(await addAtFirm(ADMIN, jo(firm, { reach: "https://uk.linkedin.com/in/Jo-Example/?trk=x" }), deps())).toMatchObject({ ok: true, value: { outcome: "placed", person: { id } } });
    expect(person(byProfile("jo-example"))).toBeUndefined();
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

  it("is read once more when someone else changed them meanwhile, and no more than that", async () => {
    const firm = seedFirm(db, "teal.example", "Teal Ventures");
    const [jo, sam] = [await board.add({ email: "jo@teal.example", first: "Jo" }), await board.add({ email: "sam@teal.example", first: "Sam" })];
    refuse.times = 1;
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: jo }, deps())).toMatchObject({ ok: true, value: { outcome: "placed", stage: "Research" } });
    refuse.times = 2;
    expect(await addAtFirm(ADMIN, { companyId: firm, personId: sam }, deps())).toMatchObject({ ok: false, status: 409, error: "not_placed", personId: sam });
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
});
