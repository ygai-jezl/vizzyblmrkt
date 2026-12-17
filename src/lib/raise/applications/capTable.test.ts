import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import type { UseAsk, UseResult } from "@/lib/connectors/byUse";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { MEANINGS } from "@/lib/metrics/meanings";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import { CAP_TABLE_SAVE_WAIT_MS, capHoldOf, capOfferOf, type CapOffer } from "@/lib/raise/capTable/applications";
import type { CapValue } from "@/lib/raise/capTable/match";
import { APPLICATIONS_NOTE, applicationCapTableRead, applicationCreate, applicationRead, applicationSave, applicationsAgentRead } from "./api";
import { applicationSource, applicationVersion } from "./search";
import { readApplication } from "./store";
import type { ApplicationCapTable, ApplicationView } from "./types";

// The connected cap table's figures in application drafts (RAISE_CAP_TABLE_ENABLED): offered once
// for the whole application, labelled with the tool and the day, read live and never kept by the
// read. A figure in any answer that is exactly one of them is never flagged; an answer saved with
// one is held out of brand search. Every brand, figure and tool name is made up.

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const FIGURES = ["Sign ups in the last 12 weeks: 4,310"];
const CAP = ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)", "Cash raised in the priced round of 1 May 2023: $1,500,000 (from Ledgerly, as of 25 Nov)"];
const VALUES: CapValue[] = [
  { meaning: "capFullyDiluted", connector: "Ledgerly", connectionId: "dcn_cartaaaaaaaaaaaaaaa", money: false, currency: null, value: 10_000_000 },
  { meaning: "capCashRaised", connector: "Ledgerly", connectionId: "dcn_cartaaaaaaaaaaaaaaa", money: true, currency: "USD", value: 1_500_000 },
];
const READ: CapOffer = { state: "read", connector: "Ledgerly", figures: CAP, values: VALUES };
const UNREAD: CapOffer = { state: "unread", connector: "Ledgerly", line: "Ledgerly couldn't be read just now. Open this again later.", again: true };
const PASTE = "1. What does your company do? (300)\n2. How much have you raised to date?\n3. How many users do you have?";
const MONEY = "We raised $1,500,000 in our seed round.";

let db: FakeFirestore;
let offer: CapOffer;
const capTable = vi.fn(async (_ctx: TenantContext, _actor: ConnectorActor): Promise<CapOffer> => offer);
const yes = async () => true;
const no = async () => false;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, limited: no, figures: async () => FIGURES, capTable, ...extra });

async function make(paste = PASTE, ctx: TenantContext = ACME): Promise<string> {
  const r = await applicationCreate(ctx, { name: "Spring accelerator", paste }, deps());
  expect(r.status).toBe(201);
  return (r.body as { id: string }).id;
}
const viewOf = async (id: string, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => ((await applicationRead(ctx, id, deps(extra))).body as { application: ApplicationView }).application;
const capOf = async (id: string, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => applicationCapTableRead(ctx, id, deps(extra));
/** Save answers to questions 2 and 3: one about money, and one that isn't. */
async function saveAnswers(id: string, money: string, users: string, extra: Record<string, unknown> = {}) {
  const app = (await readApplication(ACME, id, { db }))!;
  const questions = app.questions.map((q, i) => ({ id: q.id, q: q.q, answer: i === 1 ? money : i === 2 ? users : "" }));
  return applicationSave(ACME, id, { baseVersion: app.version, questions }, deps(extra));
}
const saved = (r: { body: unknown }) => (r.body as { application: ApplicationView }).application;
const codes = (v: Pick<ApplicationView, "questions">, i: number) => v.questions[i]!.warnings.map((w) => w.code);
const held = async (id: string) => (await readApplication(ACME, id, { db }))!.questions.map((q) => q.capHeld === true);

beforeEach(() => {
  db = new FakeFirestore();
  offer = READ;
  capTable.mockClear();
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) {
    vi.stubEnv(k, "true");
  }
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the cap table in application drafts", () => {
  it("reads nothing, offers nothing and holds nothing with its switch off", async () => {
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    const id = await make();
    expect((await viewOf(id)).capTable).toBeUndefined();
    expect((await capOf(id)).status).toBe(404);
    const v = saved(await saveAnswers(id, MONEY, "We have 7,500 users."));
    expect(v.capTable).toBeUndefined();
    expect(codes(v, 1)).toContain("figures");
    expect(await held(id)).toEqual([false, false, false]);
    expect(capTable).not.toHaveBeenCalled();
  });

  it("opens without waiting, then offers the figures once for the whole application, as whoever asked", async () => {
    const id = await make();
    expect((await viewOf(id)).capTable).toEqual({ state: "later" });
    expect(capTable).not.toHaveBeenCalled();
    const r = await capOf(id, ACME_MEMBER);
    expect(r.status).toBe(200);
    const body = r.body as ApplicationCapTable;
    expect(body.capTable).toEqual({ state: "read", figures: CAP });
    expect(body.questions.map((q) => Object.keys(q).sort())).toEqual([["id", "warnings"], ["id", "warnings"], ["id", "warnings"]]);
    // A member who can't save still gets the figures, read as that member.
    expect(capTable).toHaveBeenCalledTimes(1);
    expect(capTable.mock.calls[0]![1]).toEqual({ kind: "human", uid: "usr_member", role: "member" });
  });

  it("never flags a figure that is exactly one of the cap table's, on any question, and flags every other", async () => {
    const id = await make();
    const v = saved(await saveAnswers(id, MONEY, "We have 10,000,000 shares and 7,500 users. We raised $1,500,000."));
    expect(codes(v, 1)).not.toContain("figures");
    const users = v.questions[2]!.warnings.find((w) => w.code === "figures")!;
    expect(users.text).toContain('"7,500"');
    expect(users.text).not.toMatch(/10,000,000|1,500,000/);
    // Not a figure of the cap table: flagged as before, with no word about it.
    const other = saved(await saveAnswers(id, "We raised $2,000,000.", ""));
    expect(other.questions[1]!.warnings.find((w) => w.code === "figures")!.text).not.toContain("couldn't be checked");
  });

  it("stays strict when the cap table can't be read, and says the figure couldn't be checked", async () => {
    offer = UNREAD;
    const id = await make();
    const v = saved(await saveAnswers(id, MONEY, ""));
    expect(v.capTable).toEqual({ state: "unread", line: UNREAD.line, again: true });
    expect(v.questions[1]!.warnings.find((w) => w.code === "figures")!.text).toContain("If this is from your cap table, it couldn't be checked against Ledgerly just now.");
  });

  it("saves without waiting long: a tool too slow is checked without, strict, and the page asks again", async () => {
    const id = await make();
    expect(CAP_TABLE_SAVE_WAIT_MS).toBeLessThanOrEqual(10_000);
    const slow = vi.fn(() => new Promise<CapOffer>(() => {}));
    const started = Date.now();
    const r = await saveAnswers(id, MONEY, "", { capTable: slow, capTableWaitMs: 20 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(r.status).toBe(200);
    const v = saved(r);
    expect(v.version).toBe(2);
    expect(v.capTable).toMatchObject({ state: "unread", again: true });
    expect(codes(v, 1)).toContain("figures");
  });

  it("reads the cap table once for a save, before it writes", async () => {
    const id = await make();
    await saveAnswers(id, MONEY, "");
    expect(capTable).toHaveBeenCalledTimes(1);
  });

  it("holds an answer saved with a cap table figure out of brand search, as a flag on the answer, never the figure", async () => {
    const id = await make();
    await saveAnswers(id, MONEY, "We have 7,500 users.");
    expect(await held(id)).toEqual([false, true, false]);
    const stored = JSON.stringify(await readApplication(ACME, id, { db }));
    expect(stored).not.toContain("Ledgerly");
    const app = (await readApplication(ACME, id, { db }))!;
    const source = applicationSource(app);
    expect(source.parts![1]!.text).toBe("How much have you raised to date?");
    expect(JSON.stringify(source)).not.toContain("1,500,000");
    expect(source.parts![2]!.text).toContain("7,500");
  });

  it("keeps the hold while the answer stays as it is, whatever the switch or the question's words say later", async () => {
    const id = await make();
    await saveAnswers(id, MONEY, "");
    // The question reworded, the cap table gone: the answer that held a figure stays held.
    offer = null;
    const app = (await readApplication(ACME, id, { db }))!;
    const questions = app.questions.map((q, i) => ({ id: q.id, q: i === 1 ? "Tell us about the team." : q.q, answer: q.answer ?? "" }));
    expect((await applicationSave(ACME, id, { baseVersion: app.version, questions }, deps())).status).toBe(200);
    expect(await held(id)).toEqual([false, true, false]);
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    const now = (await readApplication(ACME, id, { db }))!;
    expect(applicationSource(now).parts![1]!.text).toBe("Tell us about the team.");
    // Changed, it is decided again: with no cap table, never held.
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "true");
    await saveAnswers(id, "We raised a seed round from angels.", "");
    expect(await held(id)).toEqual([false, false, false]);
  });

  it("holds an answer with a figure that couldn't be checked, and leaves a brand without a cap table untouched", async () => {
    const id = await make();
    offer = UNREAD;
    await saveAnswers(id, MONEY, "We serve cafés.");
    expect(await held(id)).toEqual([false, true, false]);
    offer = null;
    await saveAnswers(id, "We raised $2,000,000.", "We have 7,500 users.");
    expect(await held(id)).toEqual([false, false, false]);
  });

  it("says in brand search's version when an answer is held, so an entry indexed before is indexed again", () => {
    const a = { id: "rap_abcdefghijkl", name: "Spring", version: 3, questions: [{ id: "aq_aaaaaaaa", q: "Why now?", answer: "Cafés want it." }] };
    const before = applicationVersion(a);
    expect(applicationVersion({ ...a, questions: [{ ...a.questions[0]!, capHeld: true }] })).not.toBe(before);
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    expect(applicationVersion(a)).toBe(before);
  });

  it("puts a read in the words of an offer: a refusal, busy or failed is unread with its line, no cap table is nothing", () => {
    const read = capOfferOf({ state: "read", connector: "Ledgerly", connectionId: "dcn_x", asOf: "2026-11-25", figures: { fullyDiluted: 10_000_000, shareClasses: null, pool: null, latestRound: null, valuation: null, rounds: null, convertibles: null }, refused: {}, values: VALUES });
    expect(read).toEqual({ state: "read", connector: "Ledgerly", figures: [CAP[0]], values: VALUES });
    expect(capOfferOf({ state: "busy" })).toMatchObject({ state: "unread", again: false });
    expect(capOfferOf({ state: "unread", connector: "Ledgerly", why: "failed" })).toMatchObject({ state: "unread", connector: "Ledgerly", again: true });
    expect(capOfferOf({ state: "unread", connector: "Ledgerly", why: "signin_again" })).toMatchObject({ state: "unread", again: false });
    expect(capOfferOf({ state: "none" })).toBeNull();
    expect(capOfferOf({ state: "off" })).toBeNull();
    expect(capOfferOf({ state: "unpicked", connector: "Ledgerly", noun: "company" })).toBeNull();
    expect(capHoldOf(READ)("We raised $1,500,000.")).toBe(true);
    expect(capHoldOf(READ)("We raised $2,000,000.")).toBe(false);
    // Unread: held when a figure could be one of the cap table's (D1's test: two significant digits, money
    // with a currency or a count of 10,000 or more), never for one digit, a small count or none.
    expect(capHoldOf(UNREAD)("We raised $2.5M.")).toBe(true);
    expect(capHoldOf(UNREAD)("We raised $2M.")).toBe(false);
    expect(capHoldOf(UNREAD)("We have 25,000 users.")).toBe(true);
    expect(capHoldOf(UNREAD)("We have 3 founders and 7,500 users.")).toBe(false);
    expect(capHoldOf(UNREAD)("We serve cafés.")).toBe(false);
    expect(capHoldOf(null)("We raised $1,500,000.")).toBe(false);
  });

  it("gives Vizzy the figures for the whole application, as Vizzy, and says where they may go", async () => {
    const id = await make();
    const body = (await applicationsAgentRead(ACME, id, deps())).body as { application: ApplicationView; figures: string[]; note: string };
    expect(body.figures).toEqual(FIGURES);
    expect(body.application.capTable).toEqual({ state: "read", figures: CAP });
    expect(capTable.mock.calls.at(-1)![1]).toEqual({ kind: "agent", agent: "vizzy", forRole: "admin" });
    expect(body.note).toBe(APPLICATIONS_NOTE);
    expect(APPLICATIONS_NOTE).toContain("rounds, money raised or valuation");
    expect((await applicationsAgentRead(OTHER, id, deps())).status).toBe(404);
  });

  it("checks and holds Vizzy's saved answers with the figures too, and waits a short while only", async () => {
    const id = await make();
    const save = async (answer: string, extra: Record<string, unknown> = {}) => {
      const app = (await readApplication(ACME, id, { db }))!;
      return authorRaiseApplication(
        {
          ctx: ACME,
          input: { kind: "raise_application", scope: { applicationId: id }, mode: "answer", baseVersion: app.version, answers: [{ questionId: app.questions[2]!.id, answer }] },
          brief: "",
          made: { unstamped: "loops_off" } as never,
        },
        deps(extra),
      );
    };
    const out = await save("We have 10,000,000 shares.");
    expect(out.ok).toBe(true);
    expect(out.ok && out.warnings).toEqual([]);
    expect(await held(id)).toEqual([false, false, true]);
    const slow = await save("We have 17,500 users.", { capTable: () => new Promise<CapOffer>(() => {}), capTableWaitMs: 20 });
    expect(slow.ok).toBe(true);
    expect(await held(id)).toEqual([false, false, true]);
  });

  it("finds no application of another brand: made under one, read as another", async () => {
    const id = await make(PASTE, OTHER);
    expect((await capOf(id, ACME)).status).toBe(404);
    expect((await capOf(id, OTHER)).status).toBe(200);
  });

  it("keeps nothing from reading the cap table: the stored application has no figure from it", async () => {
    const id = await make();
    const answer: UseResult = {
      reads: [
        {
          connectionId: "dcn_cccccccccccccccccccc",
          connectorId: "ledgerly",
          connector: "Ledgerly",
          stream: "cap_totals",
          from: "live",
          period: null,
          rows: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }],
          more: false,
          notes: [],
          meanings: { capFullyDiluted: MEANINGS.capFullyDiluted },
        },
      ],
      failed: [],
    };
    const read = vi.fn(async (_c: TenantContext, _u: string, _ask: UseAsk) => answer);
    const before = JSON.stringify(await readApplication(ACME, id, { db }));
    const body = (await capOf(id, ACME, { capTable: undefined, capTableDeps: { read, limited: no, connections: async () => [{ id: "dcn_cccccccccccccccccccc", name: "Ledgerly", gives: true, picked: true, noun: "company", lists: new Map() }] } })).body as ApplicationCapTable;
    expect(body.capTable).toEqual({ state: "read", figures: ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"] });
    expect(JSON.stringify(await readApplication(ACME, id, { db }))).toBe(before);
    expect(JSON.stringify(await readApplication(ACME, id, { db }))).not.toContain("10,000,000");
  });
});
