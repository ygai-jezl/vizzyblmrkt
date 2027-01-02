import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pastedLine } from "@/components/admin/crm/CompanyDetail";
import { readFieldList } from "@/lib/audience/fieldList";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { setGrants, type ServiceDeps } from "@/lib/connectors/service";
import { toolCalls } from "@/lib/connectors/testing/mcpServer";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { addPasteBatch } from "@/lib/crm/paste/apply";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Company } from "@/lib/types/company";
import type { RaiseBrief } from "@/lib/types/raiseBrief";
import { allCountries, closedSince, findPath, readFindState, reviewInvestors, searchInvestors, type FindDeps } from "./find";
import { ADMIN, CONNECTION, findSwitches, findWorld, fund, fundServer, HARBOUR, LARCH, NO_SITE, NOW } from "./testing/world";
import { ALL_FIND_STRINGS, byWords, FIND_MESSAGES, findErrorText, goneLine, showingLine, suggestLine, usageLine } from "./words";

/**
 * Find investors on the investor board (ADR-0051), against a made-up tool on a made-up MCP server:
 * nothing reaches the network, and every firm is invented.
 */

const offered = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/connectors/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/connectors/registry")>();
  const { parseManifest } = await import("@/lib/connectors/manifest");
  const { testFirmsManifest } = await import("@/lib/connectors/testing/mcpServer");
  const m = parseManifest(testFirmsManifest);
  return {
    ...real,
    listConnectors: () => (offered.on ? [m] : []),
    getConnector: (id: string) => (id === m.id ? (offered.on ? m : null) : real.getConnector(id)),
    knownConnector: (id: string) => (id === m.id ? m : real.knownConnector(id)),
  };
});
const decks = vi.hoisted(() => ({ now: [] as unknown[] }));
vi.mock("@/lib/raise/docs/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/raise/docs/store")>()), listRaiseDocs: async () => decks.now }));

const admin: ConnectorActor = { kind: "human", uid: "u_admin", role: "admin" };
const vizzy: ConnectorActor = { kind: "agent", agent: "vizzy", forRole: "admin" };
const funds = { now: [HARBOUR, LARCH, NO_SITE] as unknown[], total: undefined as number | undefined };
let db: FakeFirestore;
let server: ReturnType<typeof fundServer>;
let tenant: { timeZone?: string; raiseFindHidden?: { by: string; at: string }; raiseBrief?: RaiseBrief } | null;
const deps = (over: Partial<FindDeps> = {}): FindDeps & ServiceDeps => ({
  db,
  transport: server.transport,
  limit: async () => false,
  log: () => {},
  now: NOW,
  newId: () => CONNECTION,
  tenant: (async () => tenant) as unknown as FindDeps["tenant"],
  meaning: false,
  ...over,
});
const searches = () => toolCalls(server.requests).filter((c) => c.name === "find_funds");
const company = (domain: string, tenantId = "ten_a") => db.raw("companies", deterministicCompanyId(tenantId, domain)) as unknown as Company | undefined;

beforeEach(() => {
  offered.on = true;
  decks.now = [];
  funds.now = [HARBOUR, LARCH, NO_SITE];
  funds.total = undefined;
  tenant = {};
  db = new FakeFirestore();
  server = fundServer(funds);
  findSwitches((k, v) => vi.stubEnv(k, v));
});
afterEach(() => vi.unstubAllEnvs());

describe("what the board shows", () => {
  it("suggests a tool until one is connected, then only the button", async () => {
    await findWorld(db, deps(), { connected: false });
    expect(await readFindState(ADMIN, deps())).toEqual({
      show: "suggest",
      tool: { connectorId: "acme-funds", name: "Acme Funds", icon: null, initials: null, filters: ["stage", "sector", "country", "region", "closedSince"], note: null },
    });
    server = fundServer(funds);
    db = new FakeFirestore();
    await findWorld(db, deps());
    const state = await readFindState(ADMIN, deps());
    expect(state).toMatchObject({ show: "button", tools: [{ connectionId: CONNECTION, name: "Acme Funds", closed: true, deckStage: null }] });
    // Showing it asks the tool nothing.
    expect(searches()).toEqual([]);
  });

  it("is gone for the brand after Not for us, but a connected tool still has its button", async () => {
    tenant = { raiseFindHidden: { by: "u_admin", at: NOW.toISOString() } };
    await findWorld(db, deps(), { connected: false });
    expect(await readFindState(ADMIN, deps())).toEqual({ show: "nothing" });
    db = new FakeFirestore();
    await findWorld(db, deps());
    expect(await readFindState(ADMIN, deps())).toMatchObject({ show: "button" });
  });

  it("is never on a funding board, a brand not set up, a member's screen, or a copy that offers no tool", async () => {
    expect(await readFindState(ADMIN, deps())).toEqual({ show: "nothing" });
    await findWorld(db, deps(), { kit: "funding" });
    expect(await readFindState(ADMIN, deps())).toEqual({ show: "nothing" });
    expect(await searchInvestors(ADMIN, admin, { connectionId: CONNECTION, ask: {} }, deps())).toMatchObject({ ok: false, status: 409, error: "not_set_up" });
    db = new FakeFirestore();
    await findWorld(db, deps());
    expect(await readFindState({ ...ADMIN, role: "member" }, deps())).toEqual({ show: "nothing" });
    offered.on = false;
    expect(await readFindState(ADMIN, deps())).toEqual({ show: "nothing" });
  });

  it("starts at the stage the investor deck is for, only where the tool has it and the decks agree", async () => {
    await findWorld(db, deps());
    const stage = async (now: unknown[]) => {
      decks.now = now;
      const s = await readFindState(ADMIN, deps());
      return s.show === "button" ? s.tools[0]!.deckStage : null;
    };
    const deck = (stage: string, over = {}) => ({ audience: "investor", stage, ...over });
    expect(await stage([deck("seed"), deck("pre_seed", { fund: "Larch Capital" }), { audience: "lender", stage: "loan" }])).toEqual({ value: "seed", label: "Seed" });
    expect(await stage([deck("seed"), deck("pre_seed")])).toBeNull();
    expect(await stage([deck("loan")])).toBeNull();
  });

  it("starts at what the brand said it is raising, only with that switch on, and without it when it can't be read", async () => {
    await findWorld(db, deps());
    decks.now = [{ audience: "investor", stage: "pre_seed" }];
    tenant = { raiseBrief: { round: "seed", amount: 500_000, currency: "EUR", sectors: ["home", "money"], country: "DK", stage: "running", by: "u_admin", at: NOW.toISOString() } };
    const tool = async (over: Partial<FindDeps> = {}) => {
      const s = await readFindState(ADMIN, deps(over));
      return s.show === "button" ? s.tools[0]! : null;
    };
    expect(await tool()).not.toHaveProperty("start");
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect(await tool()).toMatchObject({
      deckStage: { label: "Pre-seed" },
      start: { stage: { value: "seed", label: "Seed" }, sector: { label: "Fintech" }, where: { value: "country:DK", label: "Denmark" }, noSector: [] },
    });
    expect(await tool({ tenant: (async () => Promise.reject(new Error("down"))) as unknown as FindDeps["tenant"] })).not.toHaveProperty("start");
    tenant = {};
    expect(await tool()).not.toHaveProperty("start");
  });

  it("is reached from the tool's page at the search, on the board or on its own page", () => {
    expect(findPath()).toBe("/admin/crm?tab=investors&find=1");
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect(findPath()).toBe("/admin/crm?tab=investors&find=tool");
  });
});

describe("a search", () => {
  beforeEach(async () => {
    await findWorld(db, deps());
    server.requests.length = 0;
  });

  it("sends the filters picked, and says which firms can be picked and why not", async () => {
    db.seed("companies", deterministicCompanyId("ten_a", "larch-capital.example"), { tenantId: "ten_a", domain: "larch-capital.example" });
    funds.now = [HARBOUR, LARCH, NO_SITE, fund("Harbour Table Fund II", "https://harbourtable.example")];
    funds.total = 35;
    const r = await searchInvestors(ADMIN, admin, { connectionId: CONNECTION, ask: { stage: "seed", country: "DK", closedMonths: 6 } }, deps());
    if (!r.ok) throw new Error(r.error);
    expect(searches().map((c) => c.args)).toEqual([{ query: { kind: "venture", take: 10, round: "seed", country: "Denmark", closedAfter: "2026-06-24" } }]);
    expect(r.value.firms.map((f) => [f.name, f.domain, f.blocked])).toEqual([
      ["Harbour Table Ventures", "harbourtable.example", null],
      ["Larch Capital", "larch-capital.example", "here"],
      ["Quiet Oak Capital", null, "no_site"],
      ["Harbour Table Fund II", "harbourtable.example", "repeat"],
    ]);
    expect(r.value).toMatchObject({ matched: 35, more: true, usage: { used: 3, limit: 300 } });
    // Nothing found is kept.
    expect(db.dump("agent_actions")).toEqual([]);
  });

  it("refuses in the tool's or the connection's own words", async () => {
    expect(await searchInvestors(ADMIN, admin, { connectionId: CONNECTION, ask: { stage: "series_z" } }, deps())).toMatchObject({ ok: false, status: 400, message: "Pick a stage from the list." });
    expect(await searchInvestors(ADMIN, admin, { connectionId: "dcn_bbbbbbbbbbbbbbbbbbbb", ask: {} }, deps())).toMatchObject({ ok: false, status: 404 });
    expect(await searchInvestors({ ...ADMIN, role: "member" }, { kind: "human", uid: "u_m", role: "member" }, { connectionId: CONNECTION, ask: {} }, deps())).toMatchObject({ ok: false, status: 403 });
    expect(searches()).toEqual([]);
  });
});

describe("a review of the firms picked", () => {
  const review = (picked: string[], over: Partial<FindDeps> = {}, actor: ConnectorActor = admin) => reviewInvestors(ADMIN, actor, { connectionId: CONNECTION, ask: { stage: "seed" }, picked }, deps(over));
  beforeEach(async () => {
    await findWorld(db, deps());
    server.requests.length = 0;
  });

  it("searches again and makes one card from the tool's answer, saying where it is from", async () => {
    tenant = { timeZone: "Pacific/Auckland" };
    const r = await review(["harbourtable.example", "larch-capital.example"]);
    if (!r.ok) throw new Error(r.error);
    expect(searches()).toHaveLength(1);
    expect(r.value).toMatchObject({ gone: [], here: 0, batch: { tool: true, source: "Acme Funds on 24 Dec 2026", counts: { people: 0, companies: 2 } } });
    expect(r.value.batch.keep!.items.map((i) => [i.label, i.type, i.example])).toEqual([
      ["Headquarters", "text", "Denmark"],
      ["Invests at", "multi_select", "Pre-seed, Seed"],
      ["Sectors", "text", "Food technology, Fintech"],
      ["Fund size", "text", "€40M (target)"],
      ["Last close", "date", "2026-10-02"],
      ["Profile page", "link", "https://mcp.example.test/funds/one"],
    ]);
    expect(company("harbourtable.example")).toBeUndefined();

    await addPasteBatch(ADMIN, r.value.batch.id, r.value.batch.rev, { db, nowMs: NOW.getTime() + 1000 });
    const added = company("harbourtable.example")!;
    expect(added).toMatchObject({ name: "Harbour Table Ventures", addedBy: { via: "tool", source: "Acme Funds on 24 Dec 2026" } });
    expect(pastedLine(added)).toBe("Added from Acme Funds on 24 Dec 2026.");
    const fields = (await readFieldList(ADMIN, "company", db)).items;
    const at = (label: string) => added.fields![fields.find((f) => f.label === label)!.key];
    expect([at("Headquarters"), at("Fund size"), at("Last close"), at("Profile page")]).toEqual(["Denmark", "€40M (target)", "2026-10-02", "https://mcp.example.test/funds/one"]);
    // The next search shows it as already there.
    expect(await searchInvestors(ADMIN, admin, { connectionId: CONNECTION, ask: {} }, deps())).toMatchObject({ value: { firms: [{ blocked: "here" }, { blocked: "here" }, { blocked: "no_site" }] } });
  });

  it("dates it by the brand's own day", async () => {
    tenant = { timeZone: "Pacific/Auckland" };
    const r = await review(["larch-capital.example"], { now: new Date("2026-12-24T20:00:00.000Z") });
    expect(r).toMatchObject({ value: { batch: { source: "Acme Funds on 25 Dec 2026" } } });
  });

  it("names a firm that has gone from the answer, and never adds one the tool didn't give", async () => {
    funds.now = [LARCH];
    expect(await review(["harbourtable.example", "larch-capital.example", "made-up.example"])).toMatchObject({
      ok: true,
      value: { gone: ["harbourtable.example", "made-up.example"], batch: { rows: [{ contact: "larch-capital.example" }] } },
    });
    expect(await review(["harbourtable.example"])).toMatchObject({ ok: false, status: 409, error: "firms_gone", message: FIND_MESSAGES.firms_gone, usage: { limit: 300 } });
    expect(db.dump("agent_actions")).toHaveLength(1);
  });

  it("says when every firm picked is in Companies by now, and asks for at least one", async () => {
    db.seed("companies", deterministicCompanyId("ten_a", "larch-capital.example"), { tenantId: "ten_a", domain: "larch-capital.example" });
    expect(await review(["larch-capital.example"])).toMatchObject({ ok: false, error: "all_here", usage: { limit: 300 } });
    expect(await review(["larch-capital.example", "harbourtable.example"])).toMatchObject({ ok: true, value: { here: 1, batch: { counts: { companies: 1 } } } });
    server.requests.length = 0;
    expect(await review([])).toMatchObject({ ok: false, error: "pick_some" });
    expect(searches()).toEqual([]);
  });

  it("asked by Vizzy, needs the brand's say so, and the card is Vizzy's", async () => {
    expect(await review(["larch-capital.example"], {}, vizzy)).toMatchObject({ ok: false, status: 404 });
    expect(await setGrants(ADMIN, admin, CONNECTION, { grants: [{ to: "agent:vizzy", can: "read" }] }, deps())).toMatchObject({ ok: true });
    expect(await review(["larch-capital.example"], {}, vizzy)).toMatchObject({ ok: true, value: { batch: { tool: true } } });
    expect(db.dump("agent_actions")).toMatchObject([{ agent: "vizzy", basis: { from: "tool" } }]);
  });
});

describe("the choices and the words", () => {
  it("lists real countries once each, by name", () => {
    const all = allCountries();
    expect(all.length).toBeGreaterThan(190);
    expect(all).toEqual(expect.arrayContaining([{ value: "GB", label: "United Kingdom" }, { value: "TR", label: "Turkey" }, { value: "CI", label: "Côte d'Ivoire" }]));
    expect(new Set(all.map((c) => c.label)).size).toBe(all.length);
    expect(all.some((c) => ["EU", "UK", "ZZ"].includes(c.value))).toBe(false);
    expect(all.map((c) => c.label)).toEqual([...all.map((c) => c.label)].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("counts months back to a day the month has", () => {
    expect(closedSince(6, new Date("2026-08-31T10:00:00Z"))).toBe("2026-02-28");
    expect(closedSince(12, new Date("2028-02-29T10:00:00Z"))).toBe("2027-02-28");
    expect(closedSince(24, NOW)).toBe("2024-12-24");
  });

  it("follow the house style", () => {
    for (const s of ALL_FIND_STRINGS) expect({ s, dashes: dashesIn(s), tells: aiTellsIn(s) }).toEqual({ s, dashes: [], tells: [] });
  });

  it("say what the tool searches by, what is left and how to see more", () => {
    expect(suggestLine("Acme Funds", ["stage", "sector", "country"], "A free account is enough.")).toBe("Find investors that fit by stage, sector and place with Acme Funds. A free account is enough.");
    expect(byWords(["region"])).toBe("place");
    expect(usageLine({ used: 3, limit: 300, left: 297, resetsOn: "2027-01-01" })).toBe("3 of your 300 reads used, starting again on 1 Jan 2027");
    expect(usageLine({ used: null, limit: 300, left: 297, resetsOn: null })).toBe("3 of your 300 reads used");
    expect(usageLine(null)).toBeNull();
    expect(showingLine(10, 35, true, "country")).toBe("Showing 10 of 35 that match. Pick a country to see the others.");
    expect(goneLine(["Larch Capital", "Teal Ventures"])).toBe("Larch Capital and Teal Ventures aren't in the tool's answer any more, so they were left out.");
    expect(findErrorText({ error: "busy", message: "Slow down." })).toBe("Slow down.");
    expect(findErrorText({ error: "constructor" })).toBe(FIND_MESSAGES.failed);
  });
});
