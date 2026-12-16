import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import type { UseAsk, UseResult } from "@/lib/connectors/byUse";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { MEANINGS } from "@/lib/metrics/meanings";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import { CAP_TABLE_SAVE_WAIT_MS, capOfferOf, type CapOffer } from "@/lib/raise/capTable/applications";
import { APPLICATIONS_NOTE, applicationCapTableRead, applicationCreate, applicationRead, applicationSave, applicationsAgentRead } from "./api";
import { applicationSource, applicationVersion } from "./search";
import { readApplication } from "./store";
import type { ApplicationCapTable, ApplicationView } from "./types";

// The connected cap table's figures in application drafts (RAISE_CAP_TABLE_ENABLED): offered only to
// questions about rounds, money raised or valuation, labelled with the tool and the day, read live
// and never kept by the read. The page asks for them after it opens; a save waits a short while
// only. Every brand, figure and tool name is made up.

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const FIGURES = ["Sign ups in the last 12 weeks: 4,310"];
const CAP = ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)", "Cash raised in the priced round of 1 May 2023: $1,500,000 (from Ledgerly, as of 25 Nov)"];
const PASTE = "1. What does your company do? (300)\n2. How much have you raised to date?\n3. How many users do you have?";
const MONEY = "We raised $1,500,000 in our seed round.";

let db: FakeFirestore;
let offer: CapOffer;
const capTable = vi.fn(async (_ctx: TenantContext, _actor: ConnectorActor): Promise<CapOffer> => offer);
const yes = async () => true;
const no = async () => false;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, limited: no, figures: async () => FIGURES, capTable, ...extra });

async function make(paste = PASTE): Promise<string> {
  const r = await applicationCreate(ACME, { name: "Spring accelerator", paste }, deps());
  expect(r.status).toBe(201);
  return (r.body as { id: string }).id;
}
const viewOf = async (id: string, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => ((await applicationRead(ctx, id, deps(extra))).body as { application: ApplicationView }).application;
const capOf = async (id: string, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => applicationCapTableRead(ctx, id, deps(extra));
/** Save answers to questions 2 and 3: the money one, and one that isn't. */
async function saveAnswers(id: string, money: string, users: string, extra: Record<string, unknown> = {}) {
  const app = (await readApplication(ACME, id, { db }))!;
  const questions = app.questions.map((q, i) => ({ id: q.id, q: q.q, answer: i === 1 ? money : i === 2 ? users : "" }));
  return applicationSave(ACME, id, { baseVersion: app.version, questions }, deps(extra));
}
const codes = (v: ApplicationView, i: number) => v.questions[i]!.warnings.map((w) => w.code);

beforeEach(() => {
  db = new FakeFirestore();
  offer = { state: "read", figures: CAP };
  capTable.mockClear();
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) {
    vi.stubEnv(k, "true");
  }
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the cap table in application drafts", () => {
  it("reads nothing and offers nothing with its switch off", async () => {
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    const id = await make();
    const v = await viewOf(id);
    expect(v.capTable).toBeUndefined();
    expect(v.questions.some((q) => q.capTable)).toBe(false);
    expect((await capOf(id)).status).toBe(404);
    expect(capTable).not.toHaveBeenCalled();
  });

  it("opens the page without waiting for the cap table, and asks for it after", async () => {
    const id = await make();
    const v = await viewOf(id);
    expect(capTable).not.toHaveBeenCalled();
    expect(v.capTable).toBe("later");
    expect(v.questions.some((q) => q.capTable)).toBe(false);
  });

  it("gives the figures to the money question only, for an admin and a member, as the person asking", async () => {
    const id = await make();
    for (const ctx of [ACME, ACME_MEMBER]) {
      const r = await capOf(id, ctx);
      expect(r.status).toBe(200);
      const body = r.body as ApplicationCapTable;
      const money = (await readApplication(ACME, id, { db }))!.questions[1]!;
      expect(body).toEqual({ version: 1, capTable: "read", questions: [{ id: money.id, warnings: [], capTable: CAP }] });
      expect(capTable.mock.calls.at(-1)![1]).toEqual({ kind: "human", uid: ctx.userId, role: ctx.role });
    }
  });

  it("reads nothing when no question asks about money, the brand has no Raise kit, or the application isn't the brand's", async () => {
    const id = await make("1. What does your company do?\n2. Tell us about your team.");
    expect((await viewOf(id)).capTable).toBeUndefined();
    expect((await capOf(id)).body).toEqual({ version: 1, capTable: "none", questions: [] });
    const money = await make();
    expect((await viewOf(money, ACME, { granted: no })).capTable).toBeUndefined();
    expect((await capOf(money, ACME, { granted: no })).status).toBe(403);
    expect((await capOf(money, OTHER)).status).toBe(404);
    expect(capTable).not.toHaveBeenCalled();
  });

  it("lets a money answer use a cap table figure, and flags the same figure anywhere else", async () => {
    const id = await make();
    const r = await saveAnswers(id, MONEY, "We have 10,000,000 users.");
    expect(r.status).toBe(200);
    const v = (r.body as { application: ApplicationView }).application;
    expect(v.capTable).toBe("read");
    expect(codes(v, 1)).not.toContain("figures");
    expect(v.questions[1]!.capTable).toEqual(CAP);
    expect(codes(v, 2)).toContain("figures");
  });

  it("saves without waiting long: a tool too slow or busy leaves money figures unflagged, and the page asks again", async () => {
    const id = await make();
    expect(CAP_TABLE_SAVE_WAIT_MS).toBeLessThanOrEqual(5_000);
    // Slow: the save stops waiting and still saves its version.
    const slow = vi.fn(() => new Promise<CapOffer>(() => {}));
    const started = Date.now();
    const r = await saveAnswers(id, MONEY, "We have 10,000,000 users.", { capTable: slow, capTableWaitMs: 20 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(r.status).toBe(200);
    const v = (r.body as { application: ApplicationView }).application;
    expect(v.version).toBe(2);
    expect(v.capTable).toBe("later");
    expect(codes(v, 1)).not.toContain("figures");
    expect(v.questions[1]!.capTable).toBeUndefined();
    // A figure in an answer that isn't about money is still flagged.
    expect(codes(v, 2)).toContain("figures");
    // Busy: the same.
    offer = { state: "later" };
    const busy = (await saveAnswers(id, "Our post money valuation was $9,000,000.", "We have 7,500 users.")).body as { application: ApplicationView };
    expect(busy.application.capTable).toBe("later");
    expect(codes(busy.application, 1)).not.toContain("figures");
    expect(codes(busy.application, 2)).toContain("figures");
    // A money answer's figure outside a sentence about money is still flagged.
    const other = (await saveAnswers(id, "We raised a seed round. Our team has 14 people.", "")).body as { application: ApplicationView };
    expect(codes(other.application, 1)).toContain("figures");
  });

  it("puts a read in the words of an offer: busy or failed means later, a refusal or no cap table means nothing", () => {
    expect(capOfferOf({ state: "busy" })).toEqual({ state: "later" });
    expect(capOfferOf({ state: "unread", connector: "Ledgerly", why: "failed" })).toEqual({ state: "later" });
    expect(capOfferOf({ state: "unread", connector: "Ledgerly", why: "signin_again" })).toBeNull();
    expect(capOfferOf({ state: "none" })).toBeNull();
    expect(capOfferOf({ state: "unpicked", connector: "Ledgerly", noun: "company" })).toBeNull();
  });

  it("gives Vizzy the figures on the money question only, as Vizzy, and says no other answer may use them", async () => {
    const id = await make();
    const body = (await applicationsAgentRead(ACME, id, deps())).body as { application: ApplicationView; figures: string[]; note: string };
    expect(body.figures).toEqual(FIGURES);
    expect(body.application.questions.map((q) => q.capTable ?? null)).toEqual([null, CAP, null]);
    expect(capTable.mock.calls.at(-1)![1]).toEqual({ kind: "agent", agent: "vizzy", forRole: "admin" });
    expect(body.note).toBe(APPLICATIONS_NOTE);
    expect(APPLICATIONS_NOTE).toContain("`capTable`");
    expect((await applicationsAgentRead(OTHER, id, deps())).status).toBe(404);
  });

  it("checks Vizzy's saved answers with the figures on the money question too, and waits a short while only", async () => {
    const id = await make();
    const save = async (extra: Record<string, unknown> = {}) => {
      const app = (await readApplication(ACME, id, { db }))!;
      return authorRaiseApplication(
        {
          ctx: ACME,
          input: { kind: "raise_application", scope: { applicationId: id }, mode: "answer", baseVersion: app.version, answers: [{ questionId: app.questions[1]!.id, answer: MONEY }] },
          brief: "",
          made: { unstamped: "loops_off" } as never,
        },
        deps(extra),
      );
    };
    const out = await save();
    expect(out.ok).toBe(true);
    expect(out.ok && out.warnings).toEqual([]);
    const slow = await save({ capTable: () => new Promise<CapOffer>(() => {}), capTableWaitMs: 20 });
    expect(slow.ok).toBe(true);
  });

  it("keeps money answers out of brand search while the cap table is on, even with Carta off, and indexes again when it turns", () => {
    const a = {
      id: "rap_abcdefghijkl",
      name: "Spring",
      version: 3,
      questions: [
        { id: "aq_aaaaaaaa", q: "How much have you raised to date?", answer: "We raised $1,500,000; our post money valuation was $8,000,000." },
        { id: "aq_bbbbbbbb", q: "Why now?", answer: "Cafés want it." },
      ],
    };
    const held = applicationSource(a);
    expect(held.parts![0]!.text).toBe("How much have you raised to date?");
    expect(JSON.stringify(held)).not.toContain("8,000,000");
    expect(held.parts![1]!.text).toBe("Why now?\nCafés want it.");
    vi.stubEnv("CONNECTOR_CARTA_ENABLED", "false");
    expect(applicationSource(a).parts![0]!.text).toBe("How much have you raised to date?");
    const heldVersion = applicationVersion(a);
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    expect(applicationSource(a).parts![0]!.text).toContain("8,000,000");
    expect(applicationVersion(a)).not.toBe(heldVersion);
  });

  it("keeps nothing from the cap table: the stored application has no figure from it", async () => {
    const id = await make();
    const answers: Record<string, UseResult> = {
      capFullyDiluted: {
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
      },
    };
    const read = vi.fn(async (_c: TenantContext, _u: string, ask: UseAsk) => answers[ask.measures[0]!] ?? { reads: [], failed: [] });
    const before = JSON.stringify(await readApplication(ACME, id, { db }));
    const body = (await capOf(id, ACME, { capTable: undefined, capTableDeps: { read, limited: no } })).body as ApplicationCapTable;
    expect(body.questions[0]!.capTable).toEqual(["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"]);
    expect(JSON.stringify(await readApplication(ACME, id, { db }))).toBe(before);
    expect(JSON.stringify(await readApplication(ACME, id, { db }))).not.toContain("10,000,000");
  });
});
