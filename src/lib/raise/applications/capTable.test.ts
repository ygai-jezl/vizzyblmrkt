import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import type { UseAsk, UseResult } from "@/lib/connectors/byUse";
import { MEANINGS } from "@/lib/metrics/meanings";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import { APPLICATIONS_NOTE, applicationCreate, applicationRead, applicationSave, applicationsAgentRead } from "./api";
import { readApplication } from "./store";
import type { ApplicationView } from "./types";

// The connected cap table's figures in application drafts (RAISE_CAP_TABLE_ENABLED): offered only to
// questions about rounds, money raised or valuation, labelled with the tool and the day, read live
// and never kept. Every brand, figure and tool name is made up.

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ACME_MEMBER: TenantContext = { ...ACME, userId: "usr_member", role: "member" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_other", role: "admin" };
const FIGURES = ["Sign ups in the last 12 weeks: 4,310"];
const CAP = ["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)", "Cash raised in the priced round of 1 May 2023: $1,500,000 (from Ledgerly, as of 25 Nov)"];
const PASTE = "1. What does your company do? (300)\n2. How much have you raised to date?\n3. How many users do you have?";

let db: FakeFirestore;
const capTable = vi.fn(async (_ctx: TenantContext) => CAP);
const yes = async () => true;
const no = async () => false;
const deps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, limited: no, figures: async () => FIGURES, capTable, ...extra });

async function make(paste = PASTE): Promise<string> {
  const r = await applicationCreate(ACME, { name: "Spring accelerator", paste }, deps());
  expect(r.status).toBe(201);
  return (r.body as { id: string }).id;
}
const viewOf = async (id: string, ctx: TenantContext = ACME, extra: Record<string, unknown> = {}) => ((await applicationRead(ctx, id, deps(extra))).body as { application: ApplicationView }).application;

beforeEach(() => {
  db = new FakeFirestore();
  capTable.mockClear();
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the cap table in application drafts", () => {
  it("reads nothing and offers nothing with its switch off", async () => {
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    const v = await viewOf(await make());
    expect(v.questions.some((q) => q.capTable)).toBe(false);
    expect(capTable).not.toHaveBeenCalled();
  });

  it("offers the figures only to the question about money, for an admin and a member", async () => {
    const id = await make();
    for (const ctx of [ACME, ACME_MEMBER]) {
      const v = await viewOf(id, ctx);
      expect(v.questions.map((q) => q.capTable ?? null)).toEqual([null, CAP, null]);
    }
  });

  it("reads nothing when no question asks about money, or the brand has no Raise kit", async () => {
    const id = await make("1. What does your company do?\n2. Tell us about your team.");
    await viewOf(id);
    expect(capTable).not.toHaveBeenCalled();
    const money = await make();
    const v = await viewOf(money, ACME, { granted: no });
    expect(v.questions.some((q) => q.capTable)).toBe(false);
    expect(capTable).not.toHaveBeenCalled();
  });

  it("lets a money answer use a cap table figure, and flags the same figure anywhere else", async () => {
    const id = await make();
    const app = (await readApplication(ACME, id, { db }))!;
    const r = await applicationSave(
      ACME,
      id,
      {
        baseVersion: app.version,
        questions: app.questions.map((q, i) => ({ id: q.id, q: q.q, answer: i === 1 ? "We raised $1,500,000 in our seed round." : i === 2 ? "We have 10,000,000 users." : "" })),
      },
      deps(),
    );
    expect(r.status).toBe(200);
    const v = (r.body as { application: ApplicationView }).application;
    expect(v.questions[1]!.warnings.map((w) => w.code)).not.toContain("figures");
    expect(v.questions[2]!.warnings.map((w) => w.code)).toContain("figures");
  });

  it("gives Vizzy the figures on the money question only, and says no other answer may use them", async () => {
    const id = await make();
    const body = (await applicationsAgentRead(ACME, id, deps())).body as { application: ApplicationView; figures: string[]; note: string };
    expect(body.figures).toEqual(FIGURES);
    expect(body.application.questions.map((q) => q.capTable ?? null)).toEqual([null, CAP, null]);
    expect(body.note).toBe(APPLICATIONS_NOTE);
    expect(APPLICATIONS_NOTE).toContain("`capTable`");
    expect((await applicationsAgentRead(OTHER, id, deps())).status).toBe(404);
  });

  it("checks Vizzy's saved answers with the figures on the money question too", async () => {
    const id = await make();
    const app = (await readApplication(ACME, id, { db }))!;
    const out = await authorRaiseApplication(
      {
        ctx: ACME,
        input: { kind: "raise_application", scope: { applicationId: id }, mode: "answer", baseVersion: app.version, answers: [{ questionId: app.questions[1]!.id, answer: "We raised $1,500,000 in our seed round." }] },
        brief: "",
        made: { unstamped: "loops_off" } as never,
      },
      deps(),
    );
    expect(out.ok).toBe(true);
    expect(out.ok && out.warnings).toEqual([]);
  });

  it("keeps nothing from the cap table: the stored application has no figure from it", async () => {
    const id = await make();
    const answers: Record<string, UseResult> = {
      capFullyDiluted: {
        reads: [{ connectionId: "dcn_cccccccccccccccccccc", connectorId: "ledgerly", connector: "Ledgerly", stream: "totals", from: "live", period: null, rows: [{ keys: { day: "2026-11-25" }, m: { capFullyDiluted: 10_000_000 } }], more: false, notes: [], meanings: { capFullyDiluted: MEANINGS.capFullyDiluted } }],
        failed: [],
      },
    };
    const read = vi.fn(async (_c: TenantContext, _u: string, ask: UseAsk) => answers[ask.measures[0]!] ?? { reads: [], failed: [] });
    const before = JSON.stringify(db.raw("raiseApplications", id) ?? (await readApplication(ACME, id, { db })));
    const v = await viewOf(id, ACME, { capTable: undefined, capTableDeps: { read, limited: no } });
    expect(v.questions[1]!.capTable).toEqual(["Fully diluted shares: 10,000,000 (from Ledgerly, as of 25 Nov)"]);
    expect(JSON.stringify(db.raw("raiseApplications", id) ?? (await readApplication(ACME, id, { db })))).toBe(before);
    expect(JSON.stringify(await readApplication(ACME, id, { db }))).not.toContain("10,000,000");
  });
});
