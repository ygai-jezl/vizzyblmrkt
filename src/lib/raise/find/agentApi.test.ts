import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCanvasContext } from "@/lib/canvas/auth";
import { NO_AGENT_GRANT } from "@/lib/connectors/agentApi";
import { setGrants, type ServiceDeps } from "@/lib/connectors/service";
import { toolCalls } from "@/lib/connectors/testing/mcpServer";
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

describe("finding investors in Vizzy's envelope", () => {
  const none = { raiseFind: "", raiseFirms: "" };
  beforeEach(() => foundFirmsSwitches((k, v) => vi.stubEnv(k, v)));

  it("lets an admin with an investor board search once a tool is connected, and hear which firms wait with or without one", async () => {
    await findWorld(db, deps(), { connected: false });
    // Firms already added go on waiting on the board after their tool is disconnected.
    expect(await findForVizzy(ADMIN)).toEqual({ raiseFind: "", raiseFirms: "1" });
    db = new FakeFirestore();
    store.db = db;
    await findWorld(db, deps());
    expect(await findForVizzy(ADMIN)).toEqual({ raiseFind: "1", raiseFirms: "1" });
    vi.stubEnv("RAISE_FOUND_FIRMS_ENABLED", "false");
    expect(await findForVizzy(ADMIN)).toEqual({ raiseFind: "1", raiseFirms: "" });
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
