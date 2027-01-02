import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { signCanvasContext } from "@/lib/canvas/auth";
import { NO_AGENT_GRANT } from "@/lib/connectors/agentApi";
import { setGrants, type ServiceDeps } from "@/lib/connectors/service";
import { toolCalls } from "@/lib/connectors/testing/mcpServer";
import { addField, optionId } from "@/lib/crm/paste/testing/world";
import { BRIEF_WORDS, cantRead, LISTS_AGENT, someoneAt, thereCount } from "@/lib/raise/brief/words";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { findAgentGate, findAgentRun, matchFilters } from "./agentApi";
import type { FindDeps, FindTool } from "./find";
import { ADMIN, CONNECTION, findSwitches, findWorld, foundFirmsSwitches, fund, fundServer, HARBOUR, LARCH, NO_SITE, NOW, seedFirm } from "./testing/world";
import { findForVizzy } from "./vizzy";
import { FIND_AGENT, FIND_WORDS, showingFirms } from "./words";

/** Vizzy's find_investors, against a made-up tool on a made-up MCP server. Every firm is invented. */

vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { testFirmsManifest } = await import("@/lib/connectors/testing/mcpServer");
  const m = parseManifest(testFirmsManifest);
  return { ...real, listConnectors: () => [m], getConnector: (id: string) => (id === m.id ? m : real.getConnector(id)), knownConnector: (id: string) => (id === m.id ? m : real.knownConnector(id)) };
});
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const decks = vi.hoisted(() => ({ now: [] as unknown[] }));
vi.mock("@/lib/raise/docs/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/raise/docs/store")>()), listRaiseDocs: async () => decks.now }));

const human = { kind: "human", uid: "u_admin", role: "admin" } as const;
const funds = { now: [HARBOUR, LARCH, NO_SITE] as unknown[], total: undefined as number | undefined };
let db: FakeFirestore;
let server: ReturnType<typeof fundServer>;
const deps = (): FindDeps & ServiceDeps => ({
  db,
  transport: server.transport,
  limit: async () => false,
  log: () => {},
  now: NOW,
  newId: () => CONNECTION,
  tenant: (async () => ({})) as unknown as FindDeps["tenant"],
  meaning: false,
});
const run = (body: unknown) => findAgentRun(ADMIN, body, deps());
const searches = () => toolCalls(server.requests).filter((c) => c.name === "find_funds");
/** What Vizzy reads the brand's own lists with: Find investors' own page, and Companies fields. */
const ownLists = () => ["RAISE_BRIEF_ENABLED", "AUDIENCE_VIZZY_FIELDS_ENABLED", "AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED"].forEach((k) => vi.stubEnv(k, "true"));
const allow = () => setGrants(ADMIN, human, CONNECTION, { grants: [{ to: "agent:vizzy", can: "read" }] }, deps());

beforeEach(() => {
  __resetRateLimitState();
  decks.now = [];
  funds.now = [HARBOUR, LARCH, NO_SITE];
  funds.total = undefined;
  db = new FakeFirestore();
  store.db = db;
  server = fundServer(funds);
  findSwitches((k, v) => vi.stubEnv(k, v));
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "made-up-signing-key-for-tests");
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate", () => {
  const ask = (role = "admin", token?: string) =>
    findAgentGate(new Request("http://localhost/api/agent/raise/investors", { method: "POST", headers: { "x-canvas-context": token ?? signCanvasContext({ ...ADMIN, role: role as "admin" }) } }), { db });

  it("takes a signed token for an admin only, with the switches on", async () => {
    expect(await ask()).toMatchObject({ ok: true, ctx: { tenantId: "ten_a", role: "admin" } });
    expect(await ask("member")).toMatchObject({ result: { status: 403, body: { message: FIND_AGENT.notYours } } });
    expect(await ask("admin", "junk")).toMatchObject({ result: { status: 401 } });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await ask()).toMatchObject({ result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "false");
    expect(await ask()).toMatchObject({ result: { status: 503 } });
    // The brand's own lists need no tool that finds investors, only Vizzy reading what is on them.
    ownLists();
    expect(await ask()).toMatchObject({ ok: true });
    expect(await ask("member")).toMatchObject({ result: { status: 403 } });
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "false");
    expect(await ask()).toMatchObject({ result: { status: 503 } });
  });
});

describe("a search in words", () => {
  it("is turned down in words until a tool is connected and an admin lets Vizzy read it", async () => {
    await findWorld(db, deps(), { connected: false });
    expect(await run({})).toMatchObject({ status: 409, body: { message: FIND_AGENT.noneConnected } });
    db = new FakeFirestore();
    await findWorld(db, deps());
    // The same for a stage the tool doesn't have: its choices are no use while Vizzy can't search it.
    for (const stage of ["seed", "growth"]) expect(await run({ stage })).toEqual({ status: 403, body: { ok: false, error: "no_agent_grant", message: NO_AGENT_GRANT } });
    expect(searches()).toEqual([]);
  });

  it("says what it searched for, each firm, which can go on a card, and the deck's stage only when none was said", async () => {
    await findWorld(db, deps());
    await allow();
    decks.now = [{ id: "rd_1", audience: "investor", stage: "seed", fund: null, updatedAt: "2026-12-01T00:00:00.000Z" }];
    funds.total = 35;
    const r = await run({ place: "denmark", closedMonths: 3 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "found", tool: "Acme Funds", searched: ["Denmark", "Closed a fund: in the last 6 months"], reads: expect.stringContaining("of your 300 reads used") });
    expect(r.body.showing).toBe("Showing 3 of 35 that match. Add a filter to see the others.");
    expect(r.body.firms).toEqual([
      expect.objectContaining({ name: "Harbour Table Ventures", domain: "harbourtable.example", canAdd: true }),
      expect.objectContaining({ name: "Larch Capital", fundSize: null, canAdd: true }),
      expect.objectContaining({ name: "Quiet Oak Capital", domain: null, canAdd: false, why: FIND_WORDS.noSite }),
    ]);
    expect(searches()).toHaveLength(1);
    expect((await run({ stage: "Seed" })).body).not.toHaveProperty("deckStage");
  });

  it("turns down a word the tool doesn't know with its choices, before any search", async () => {
    await findWorld(db, deps());
    await allow();
    const r = await run({ stage: "growth" });
    expect(r).toMatchObject({ status: 400, body: { error: "unknown_choice", choices: expect.arrayContaining(["Seed"]) } });
    expect(await run({ place: "Atlantis" })).toMatchObject({ status: 400, body: { message: "Acme Funds has no place called Atlantis. Give a country's full English name, or a region from choices." } });
    expect(await run({ tool: "Other Tool" })).toMatchObject({ status: 400, body: { choices: ["Acme Funds"] } });
    expect(await run({ connectionId: CONNECTION })).toMatchObject({ status: 400, body: { error: "invalid_input" } });
    expect(searches()).toEqual([]);
  });

  it("matches words however they are written, a country before a region of the same name", () => {
    const tool = {
      name: "Fund Finder",
      stages: [{ value: "pre_seed", label: "Pre-seed" }, { value: "series_a", label: "Series A" }],
      sectors: [],
      regions: [{ value: "UK", label: "United Kingdom" }, { value: "EU", label: "European Union" }],
      countries: [{ value: "GB", label: "United Kingdom" }, { value: "DE", label: "Germany" }],
      closed: false,
    } as unknown as FindTool;
    expect(matchFilters(tool, { stage: "Pre Seed", place: "United Kingdom" })).toMatchObject({ ok: true, ask: { stage: "pre_seed", country: "GB" } });
    expect(matchFilters(tool, { stage: "SERIES-A", place: "uk" })).toMatchObject({ ok: true, ask: { stage: "series_a", region: "UK" } });
    expect(matchFilters(tool, { place: "de" })).toMatchObject({ ok: true, ask: { country: "DE" } });
    expect(matchFilters(tool, { sector: "fintech" })).toMatchObject({ ok: false, message: "Fund Finder can't search by sector." });
    expect(matchFilters(tool, { closedMonths: 6 })).toMatchObject({ ok: false, message: "Fund Finder can't search by latest close." });
  });
});

describe("the firms named, on a card", () => {
  it("makes one card proposed by Vizzy from the tool's own answer, and adds nothing", async () => {
    await findWorld(db, deps());
    await allow();
    const r = await run({ stage: "seed", add: ["https://www.harbourtable.example/about", "gone.example"] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: "ready",
      summary: "1 firm is on one card, ready to add. Nothing is in Companies until an admin opens it and adds it. It waits in Review for 7 days.",
      gone: "gone.example isn't in the tool's answer any more, so it was left out.",
      card: { kind: "paste_batch", title: "Firms you found, ready to add", stats: [{ label: "company", value: 1 }], url: r.body.url },
    });
    expect(db.dump("agent_actions").find((a) => (a as { action: string }).action === "paste.add_rows")).toMatchObject({ agent: "vizzy", basis: { from: "tool" } });
    expect(db.dump("companies")).toEqual([]);
  });

  it("says so when none of them can go on one", async () => {
    await findWorld(db, deps());
    await allow();
    funds.now = [fund("Teal Ventures", "teal.example")];
    expect(await run({ add: ["larch-capital.example"] })).toMatchObject({ status: 409, body: { error: "firms_gone" } });
  });
});

describe("which firms still need a person", () => {
  beforeEach(() => foundFirmsSwitches((k, v) => vi.stubEnv(k, v)));

  it("names those with nobody on the board and how many people are there, never who, without a search", async () => {
    const board = await findWorld(db, deps());
    seedFirm(db, "teal.example", "Teal Ventures");
    const larch = seedFirm(db, "larch-capital.example", "Larch Capital");
    const jo = await board.add({ email: "jo@larch-capital.example", first: "Jo" });
    await forTenant(ADMIN, db).contacts.update(jo, { companyId: larch });
    seedFirm(db, "moss.example", "Moss Partners");
    // On the board and naming the firm, though not linked to it.
    await board.add({ email: "sam@moss.example", first: "Sam", stage: "contacted", firm: "moss partners" });
    const r = await run({ needsPerson: true });
    expect(r).toEqual({
      status: 200,
      body: {
        ok: true,
        status: "needs_person",
        firms: expect.arrayContaining([{ name: "Larch Capital", inPeople: 1 }, { name: "Teal Ventures", inPeople: 0 }]),
        how: FIND_AGENT.needsHow,
        url: "/admin/crm?tab=investors",
      },
    });
    expect(r.body.firms).toHaveLength(2);
    // Vizzy wasn't let read the connection: this never touches it.
    expect(searches()).toEqual([]);

    // Where Find investors has its own page, a person is added there and a tool is connected there.
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect((await run({ needsPerson: true })).body).toMatchObject({ how: FIND_AGENT.needsHowHere, url: "/admin/crm?tab=investors&find=people" });
    db = new FakeFirestore();
    await findWorld(db, deps(), { connected: false });
    expect(await run({})).toMatchObject({ status: 409, body: { message: FIND_AGENT.noneConnectedHere } });
  });

  it("says when none waits, how many more there are, and that a funding board has none", async () => {
    await findWorld(db, deps());
    // Never that every firm has someone, when none was added in that time.
    expect(await run({ needsPerson: true })).toEqual({ status: 200, body: { ok: true, status: "none_waiting", message: FIND_AGENT.needsNoneAdded } });
    for (let i = 0; i < 52; i++) seedFirm(db, `fund-${i}.example`, `Fund ${i}`);
    const many = await run({ needsPerson: true });
    expect(many.body.firms).toHaveLength(50);
    expect(many.body.showing).toBe(showingFirms(50, 52));
    db = new FakeFirestore();
    await findWorld(db, deps(), { kit: "funding" });
    expect(await run({ needsPerson: true })).toMatchObject({ status: 409, body: { message: FIND_AGENT.needsNoBoard } });
  });

  it("never says that none waits while there are more than the board is sent", async () => {
    const board = await findWorld(db, deps());
    for (let i = 100; i < 301; i++) seedFirm(db, `fund-${i}.example`, `Fund ${i}`);
    // The 200 sent are all named by someone on the board, and one more wasn't looked at.
    for (let i = 100; i < 300; i++) await board.add({ email: `p${i}@home.example`, stage: i % 2 ? "contacted" : "research", firm: `Fund ${i}` });
    expect((await run({ needsPerson: true })).body).toMatchObject({ status: "needs_person", firms: [], showing: showingFirms(0, 1) });
  });

  it("isn't there while the switch is off, and takes nothing but true", async () => {
    await findWorld(db, deps());
    vi.stubEnv("RAISE_FOUND_FIRMS_ENABLED", "false");
    expect(await run({ needsPerson: true })).toEqual({ status: 503, body: { ok: false, error: "unavailable" } });
    expect(await run({ needsPerson: "yes" })).toMatchObject({ status: 400, body: { error: "invalid_input" } });
  });
});

describe("the brand's own investors that fit", () => {
  const F = { stage: "fld_0000000stage", sector: "fld_000000sector", places: "fld_000000places", focus: "fld_0000000focus" };
  const [PRE_SEED, SEED, SERIES_B] = [0, 1, 2].map((n) => optionId(F.stage, n));
  const PAGE = "/admin/crm?tab=investors&find=1";
  let brief: unknown;
  let board: Awaited<ReturnType<typeof findWorld>>;
  const ask = async () => findAgentRun(ADMIN, { onYourLists: true }, { ...deps(), tenant: (async () => ({ raiseBrief: brief })) as unknown as FindDeps["tenant"] });
  const pasted = (domain: string, name: string, fields: Record<string, unknown>, contactCount = 0) =>
    seedFirm(db, domain, name, { investor: true, fields, contactCount, addedBy: { kind: "member", id: "u_admin", at: "2026-12-24T09:00:00.000Z", via: "paste", source: "An event list" } });
  /** Someone at a firm: on the board at a stage, or only in People. */
  async function person(firm: string, email: string, stage?: string) {
    const id = await board.add({ email, first: "Jo", last: "Sample", stage });
    await forTenant(ADMIN, db).contacts.update(id, { companyId: firm });
    return id;
  }
  /** "Vizzy can read this field", as an admin ticks it in Settings › Data model. */
  async function tick(key: string) {
    const { rev } = await readFieldList(ADMIN, "company", db);
    const r = await saveFieldListChange(ADMIN, "company", { baseRev: rev, change: { op: "vizzy_reads", key, on: true }, by: { type: "member", id: "u_admin" }, companyText: true }, db);
    if (!r.ok) throw new Error(r.error);
  }

  beforeEach(async () => {
    // No tool is connected, and none is on offer.
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "false");
    ownLists();
    brief = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "running", by: "u_admin", at: "2026-12-24T09:00:00.000Z" };
    board = await findWorld(db, deps(), { connected: false });
    await addField(ADMIN, db, "company", F.stage, "Stage", "multi_select", ["Pre-seed", "Seed", "Series B"]);
    for (const [key, label] of [[F.sector, "Sector"], [F.places, "Geography"], [F.focus, "Focus"]] as const) await addField(ADMIN, db, "company", key, label, "text");
    for (const key of [F.sector, F.places]) await tick(key);
  });

  it("says what they were matched on, what each one's list says and whether someone is there, and never who", async () => {
    const harbour = pasted("harbourrow.example", "Harbour Row Capital", { [F.stage]: [PRE_SEED, SEED], [F.sector]: "Homeware", [F.places]: "Ask Jo Sample first, jo@harbourrow.example" }, 1);
    await person(harbour, "jo@harbourrow.example");
    await person(pasted("fennel.example", "Fennel Street Angels", { [F.stage]: [PRE_SEED], [F.sector]: "Sector agnostic", [F.places]: "UK" }, 1), "jo@fennel.example", "research");
    await person(pasted("rowan.example", "Rowan Capital", { [F.stage]: [PRE_SEED] }, 1), "jo@rowan.example", "contacted");
    pasted("larch.example", "Larch Growth", { [F.stage]: [SERIES_B], [F.sector]: "Fintech" });
    pasted("quiet.example", "Quiet Oak", {});
    const r = await ask();
    expect(r).toEqual({
      status: 200,
      body: {
        ok: true,
        status: "your_lists",
        raising: "Pre-seed, £250,000 · Home · United Kingdom · up and running",
        said: "2 match",
        firms: [
          { name: "Fennel Street Angels", fits: { "Pre-seed": "Pre-seed", Home: "Any sector", "United Kingdom": "United Kingdom" }, notKnown: {}, there: LISTS_AGENT.toWrite },
          { name: "Harbour Row Capital", fits: { "Pre-seed": "Pre-seed", Home: "Home" }, notKnown: { "United Kingdom": "Says Ask [name] [name] first, [email]" }, there: thereCount(1) },
        ],
        others: "You've written to 1 more that fits. 1 doesn't fit. 1 doesn't say which rounds or sectors it backs.",
        url: PAGE,
      },
    });
    expect(searches()).toEqual([]);
  });

  it("leaves out what is in a field Vizzy may not read, and says so instead of that a list doesn't say", async () => {
    pasted("harbourrow.example", "Harbour Row Capital", { [F.focus]: "Homeware" });
    const r = await ask();
    expect(r.body).toEqual({ ok: true, status: "your_lists", raising: expect.any(String), cantRead: cantRead(["Focus"], true), firms: [], url: PAGE });
    expect(JSON.stringify(r.body)).not.toContain("Homeware");
    await tick(F.focus);
    expect((await ask()).body).toMatchObject({ said: "1 matches", firms: [{ name: "Harbour Row Capital", fits: { Home: "Home" }, there: BRIEF_WORDS.nobodyThere }] });
    expect((await ask()).body).not.toHaveProperty("cantRead");
    // With text switched off for Vizzy no tick can let it, so none is offered.
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "false");
    expect((await ask()).body).toMatchObject({ cantRead: cantRead(["Focus"], false), firms: [] });
  });

  it("never says a list leaves out what a field Vizzy may not read can say, on a firm or on someone there", async () => {
    // All three fit by a field Vizzy reads, and one of them says more in Focus.
    pasted("fern.example", "Fern Fund", { [F.stage]: [PRE_SEED], [F.sector]: "Homeware", [F.places]: "UK" });
    pasted("harbourrow.example", "Harbour Row Capital", { [F.stage]: [PRE_SEED], [F.focus]: "Homeware" });
    pasted("larch.example", "Larch Growth", { [F.stage]: [PRE_SEED] });
    pasted("quiet.example", "Quiet Oak", { [F.focus]: "Homeware" });
    const { body } = await ask();
    expect(body).toMatchObject({ said: "3 match", cantRead: cantRead(["Focus"], true), others: expect.stringContaining("can't tell if 1 other fits") });
    const line = (b: typeof body, name: string) => (b.firms as Array<{ name: string }>).find((f) => f.name === name)!;
    expect(line(body, "Harbour Row Capital")).not.toHaveProperty("notKnown");
    expect(line(body, "Larch Growth")).toMatchObject({ notKnown: { Home: expect.any(String), "United Kingdom": expect.any(String) } });
    // Where someone there is stands for where the firm is.
    const COUNTRY = "fld_00000country";
    await addField(ADMIN, db, "person", COUNTRY, "Country", "text");
    const jo = await person(pasted("fennel.example", "Fennel Street Angels", { [F.stage]: [PRE_SEED] }, 1), "jo@fennel.example");
    db.seed("contacts", jo, { ...db.raw("contacts", jo)!, fields: { ...(db.raw("contacts", jo)!.fields as object), [COUNTRY]: "United Kingdom" } });
    const again = (await ask()).body;
    expect(again).toMatchObject({ cantRead: cantRead(["Country", "Focus"], true) });
    expect(line(again, "Fennel Street Angels")).not.toHaveProperty("notKnown");
    expect(JSON.stringify(again)).not.toContain("Homeware");
  });

  it("shows a cheque in another currency, which nobody can compare, and a stage of the brand's own", async () => {
    const CHEQUE = "fld_000000cheque";
    await addField(ADMIN, db, "company", CHEQUE, "Cheque size", "text");
    await tick(CHEQUE);
    const added = await saveFieldListChange(ADMIN, "person", { baseRev: (await readFieldList(ADMIN, "person", db)).rev, change: { op: "add_option", key: board.ids.stage, label: "Shortlist" }, by: { type: "member", id: "u_admin" } }, db);
    if (!added.ok) throw new Error(added.error);
    await board.refresh();
    const own = board.rf.stage!.options.find((o) => o.label === "Shortlist")!;
    const firm = pasted("harbourrow.example", "Harbour Row Capital", { [F.stage]: [PRE_SEED], [CHEQUE]: "$300k to $1M" }, 1);
    const jo = await board.add({ email: "jo@harbourrow.example", first: "Jo", last: "Sample" });
    await forTenant(ADMIN, db).contacts.update(jo, { companyId: firm, fields: { [board.ids.stage]: own.optionId }, memberOf: [fieldTag(board.ids.stage, own.optionId)] });
    expect((await ask()).body).toMatchObject({
      said: "1 matches",
      firms: [{ name: "Harbour Row Capital", fits: { "Pre-seed": "Pre-seed" }, notKnown: { "Cheques that suit £250,000": "$300,000 to $1,000,000" }, there: someoneAt("Shortlist") }],
    });
  });

  it("names the first of many and how many there are", async () => {
    for (let i = 10; i < 35; i++) pasted(`fund-${i}.example`, `Fund ${i}`, { [F.stage]: [PRE_SEED] });
    const { body } = await ask();
    expect(body).toMatchObject({ said: "25 match", showing: showingFirms(20, 25) });
    expect(body.firms).toHaveLength(20);
  });

  it("says what to do first when nothing is saved, or there is nobody to look through", async () => {
    expect((await ask()).body).toMatchObject({ status: "no_investors", message: LISTS_AGENT.none, url: PAGE });
    pasted("harbourrow.example", "Harbour Row Capital", { [F.stage]: [PRE_SEED] });
    brief = undefined;
    expect(await ask()).toEqual({ status: 200, body: { ok: true, status: "save_first", message: LISTS_AGENT.saveFirst, url: PAGE } });
    db = new FakeFirestore();
    await findWorld(db, deps(), { kit: "funding", connected: false });
    expect(await ask()).toMatchObject({ status: 409, body: { message: LISTS_AGENT.noBoard } });
  });

  it("isn't there while its switch is off, or Vizzy can't read companies, and takes nothing but true", async () => {
    for (const name of ["RAISE_BRIEF_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED"]) {
      vi.stubEnv(name, "false");
      expect(await ask()).toEqual({ status: 503, body: { ok: false, error: "unavailable" } });
      vi.stubEnv(name, "true");
    }
    expect(await run({ onYourLists: "yes" })).toMatchObject({ status: 400, body: { error: "invalid_input" } });
    // A search still needs the tools that find investors to be on.
    expect(await run({ stage: "seed" })).toEqual({ status: 503, body: { ok: false, error: "unavailable" } });
  });
});

describe("finding investors in Vizzy's envelope", () => {
  const none = { raiseFind: "", raiseFirms: "", raiseLists: "" };
  beforeEach(() => foundFirmsSwitches((k, v) => vi.stubEnv(k, v)));

  it("lets an admin with an investor board search once a tool is connected, and hear which firms wait with or without one", async () => {
    await findWorld(db, deps(), { connected: false });
    // Firms already added go on waiting on the board after their tool is disconnected.
    expect(await findForVizzy(ADMIN)).toEqual({ ...none, raiseFirms: "1" });
    db = new FakeFirestore();
    store.db = db;
    await findWorld(db, deps());
    expect(await findForVizzy(ADMIN)).toEqual({ ...none, raiseFind: "1", raiseFirms: "1" });
    vi.stubEnv("RAISE_FOUND_FIRMS_ENABLED", "false");
    expect(await findForVizzy(ADMIN)).toEqual({ ...none, raiseFind: "1" });
  });

  it("lets an admin with an investor board ask about their own lists, with no tool and none on offer", async () => {
    await findWorld(db, deps(), { connected: false });
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "false");
    ownLists();
    expect(await findForVizzy(ADMIN)).toEqual({ ...none, raiseLists: "1" });
    expect(await findForVizzy({ ...ADMIN, role: "member" })).toEqual(none);
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "false");
    expect(await findForVizzy(ADMIN)).toEqual(none);
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    db = new FakeFirestore();
    store.db = db;
    expect(await findForVizzy(ADMIN)).toEqual(none);
  });

  it("says neither to a member, on a funding board or with the search switched off, and nothing at all without Vizzy's deck tools", async () => {
    await findWorld(db, deps());
    expect(await findForVizzy({ ...ADMIN, role: "member" })).toEqual(none);
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "false");
    expect(await findForVizzy(ADMIN)).toEqual(none);
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await findForVizzy(ADMIN)).toEqual({});
    vi.stubEnv("CONNECTOR_INVESTORS_ENABLED", "true");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    db = new FakeFirestore();
    store.db = db;
    await findWorld(db, deps(), { kit: "funding" });
    expect(await findForVizzy(ADMIN)).toEqual(none);
  });
});
