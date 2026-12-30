import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import { agentNumberSuggestions } from "@/lib/connectors/signals/agentApi";
import { changedCutoffs, signalCutoffs } from "@/lib/connectors/signals/cutoffs";
import { keepSignalPick } from "@/lib/connectors/signals/picks";
import { loadReview } from "@/lib/review/summary";
import type { DataSignalRule } from "@/lib/types/dataSignal";

// Review's offer to change how big a number a suggestion needs, and Put back: who may, what is asked,
// and that the server works each one out again. Made-up numbers, no searches and no pages.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const { POST, DELETE } = await import("./route");

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const URL_ = "http://localhost/api/admin/data-signals/cutoffs";
const ON = ["CONNECTORS_ENABLED", "CONNECTORS_COLLECT_ENABLED", "CONNECTOR_SIGNALS_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "SIGNAL_CUTOFF_LEARNING_ENABLED"];
const OFFER = { rule: "rising_search", from: 50, to: 200 };

let db: FakeFirestore;
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const del = (body: unknown, headers: Record<string, string> = {}) => DELETE(new Request(URL_, { method: "DELETE", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const numbers = async (id = "ten_a") => (await getTenantById(id, db))?.ruleNumbers;
const offerOf = async (rule: DataSignalRule = "rising_search") => (await signalCutoffs(A, { db })).find((c) => c.rule === rule)?.offer ?? null;

/** Answers to rising searches, oldest first: the impressions each was made from, and whether the team used it. */
const answer = async (list: Array<[number, boolean]>, ctx = A) => {
  for (const [at, used] of list) await keepSignalPick(ctx, { rule: "rising_search", numbers: { searchImpressions: at }, before: { searchImpressions: 5 } }, used ? "planned" : "dismissed", { db });
};
/** Under 200, 14 of 15 dismissed (9 of them under 100); from 200 up, 3 of 5 used. */
const small = (n: number, used = false) => Array.from({ length: n }, (_, i): [number, boolean] => [60 + 15 * (i % 9), used]);
const CLEAR: Array<[number, boolean]> = [...small(9), ...Array.from({ length: 6 }, (_, i): [number, boolean] => [185 + i, i === 2]), [300, true], [260, true], [500, false], [410, true], [220, false]];

beforeEach(async () => {
  db = new FakeFirestore();
  store.db = db;
  ON.forEach((s) => vi.stubEnv(s, "true"));
  session.getAdminContext.mockReset();
  session.getAdminContext.mockResolvedValue(A);
  for (const id of ["ten_a", "ten_b"]) {
    db.seed("tenants", id, { tenantName: `Example ${id}`, rootDomain: "example.com", status: "active", region: "us", allowedOrigins: ["https://example.com"], billingTier: "mvp_free", ownerId: "usr_owner", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });
  }
  await answer(CLEAR);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/data-signals/cutoffs", () => {
  it("answers 404 while any of its switches is off, before reading the session", async () => {
    for (const s of ON) {
      vi.stubEnv(s, "");
      expect((await post({ ...OFFER, answer: "use" })).status, s).toBe(404);
      expect((await del({ rule: "rising_search", now: 200 })).status, s).toBe(404);
      vi.stubEnv(s, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses a cross-site request, the signed out and a member, and changes nothing", async () => {
    const body = { ...OFFER, answer: "use" };
    expect((await post(body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await del({ rule: "rising_search", now: 200 }, { origin: "https://evil.example" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post(body)).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...A, role: "member" });
    expect((await post(body)).status).toBe(403);
    expect((await del({ rule: "rising_search", now: 200 })).status).toBe(403);
    expect(await numbers()).toBeUndefined();
  });

  it("400s what isn't one of its two bodies", async () => {
    for (const body of ["not json", {}, { ...OFFER }, { ...OFFER, answer: "maybe" }, { ...OFFER, rule: "other", answer: "use" }, { ...OFFER, to: 0, answer: "use" }, { ...OFFER, answer: "use", tenantId: "ten_b" }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await del({ rule: "rising_search" })).status).toBe(400);
  });

  it("Use changes that number alone, for that brand alone, and the count starts again", async () => {
    expect(await offerOf()).toEqual({ from: 50, to: 200, below: { of: 15, dismissed: 14 }, above: { of: 5, used: 3 } });
    const res = await post({ ...OFFER, answer: "use" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await numbers()).toEqual({ signals: { rising_search: 200 } });
    expect(await numbers("ten_b")).toBeUndefined();
    expect(await changedCutoffs(A, { db })).toEqual([{ rule: "rising_search", own: 50, now: 200 }]);
    expect(await offerOf()).toBeNull();
    // 19 more answers say nothing yet. With 20, half or more of the small ones still shown were used: back down one step.
    await answer(small(19, true).map(([, used]) => [120, used]));
    expect(await offerOf()).toBeNull();
    await answer([[120, true]]);
    expect(await offerOf()).toMatchObject({ from: 200, to: 100, above: null });
    expect((await post({ rule: "rising_search", from: 200, to: 100, answer: "use" })).status).toBe(200);
    expect(await numbers()).toEqual({ signals: { rising_search: 100 } });
  });

  it("answers 409 for an offer that has gone or was never made, and changes nothing", async () => {
    for (const seen of [{ ...OFFER, to: 400 }, { ...OFFER, from: 100 }, { rule: "losing_page", from: 20, to: 40 }]) {
      for (const how of ["use", "keep"]) expect((await post({ ...seen, answer: how })).status).toBe(409);
    }
    expect(await numbers()).toBeUndefined();
    expect((await post({ ...OFFER, answer: "use" })).status).toBe(200);
    const again = await post({ ...OFFER, answer: "use" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "changed", message: "That offer isn't there any more. Refresh the page to see what is waiting." });
  });

  it("Keep leaves the number, and the offer stays away until 10 new answers", async () => {
    expect((await post({ ...OFFER, answer: "keep" })).status).toBe(200);
    expect(await numbers()).toBeUndefined();
    await answer(small(6).concat([[300, true], [280, true], [350, false]]));
    expect(await offerOf()).toBeNull();
    await answer([[260, true]]);
    expect(await offerOf()).toMatchObject({ from: 50, to: 200 });
  });

  it("Put back is YouGrow's own number again, once, and only from the number shown", async () => {
    expect((await del({ rule: "rising_search", now: 200 })).status).toBe(409);
    await post({ ...OFFER, answer: "use" });
    const moved = await del({ rule: "rising_search", now: 400 });
    expect([moved.status, await moved.json()]).toEqual([409, { error: "changed", message: "That number changed since this page was opened. Refresh the page to see it." }]);
    expect((await del({ rule: "rising_search", now: 200 })).status).toBe(200);
    expect(await changedCutoffs(A, { db })).toEqual([]);
    // The answers are still there, but the count starts again: the same offer doesn't come straight back.
    expect(await offerOf()).toBeNull();
    expect((await del({ rule: "rising_search", now: 50 })).status).toBe(409);
  });

  it("says so when it can't be saved", async () => {
    store.db = failingFirestore(db, { collections: ["tenants"] });
    const res = await post({ ...OFFER, answer: "use" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_saved", message: "Couldn't save that. Try again." });
  });
});

describe("where the offer shows", () => {
  const titles = async (ctx: TenantContext) => (await loadReview(ctx, { lifecycle: false, includeContent: false }, db)).items.filter((i) => i.cutoff).map((i) => ({ kind: i.kind, title: i.title, details: i.details, href: i.href, cutoff: i.cutoff }));

  it("in Review for admins, with its counts, until it is answered", async () => {
    expect(await titles(A)).toEqual([
      {
        kind: "data_signal",
        title: "Only suggest rising searches with 200 impressions or more?",
        details: ["Your team dismissed 14 of 15 below 200, and used 3 of 5 above it. YouGrow suggests them from 50 now. 1 in 5 of the smaller ones will still show, so this can change back."],
        // Home links to it too: its own row in Review, the one place that can answer it.
        href: "/admin/approvals#rv-cutoff-rising_search",
        cutoff: OFFER,
      },
    ]);
    expect(await titles({ ...A, role: "member" })).toEqual([]);
    expect(await titles({ ...A, tenantId: "ten_b" })).toEqual([]);
    await post({ ...OFFER, answer: "keep" });
    expect(await titles(A)).toEqual([]);
  });

  it("not at all with the switch off, whatever was accepted", async () => {
    await post({ ...OFFER, answer: "use" });
    vi.stubEnv("SIGNAL_CUTOFF_LEARNING_ENABLED", "");
    expect(await signalCutoffs(A, { db })).toEqual([]);
    expect(await changedCutoffs(A, { db })).toEqual([]);
    expect(await titles(A)).toEqual([]);
  });

  it("to Vizzy as well: each number for anyone, the offer for an admin only", async () => {
    const read = async (role: "admin" | "member") => (await agentNumberSuggestions(A, { kind: "agent", agent: "vizzy", forRole: role }, {}, { db })).body as { needs?: Array<Record<string, unknown>>; note: string };
    const admin = await read("admin");
    expect(admin.needs).toHaveLength(3);
    expect(admin.needs![0]).toEqual({
      rule: "rising_search",
      from: 50,
      yougrow: 50,
      words: "Rising searches are suggested from 50 impressions.",
      offer: { to: 200, asks: "Only suggest rising searches with 200 impressions or more?", why: expect.stringContaining("Your team dismissed 14 of 15 below 200") },
    });
    expect(admin.note).toContain("never you");
    expect((await read("member")).needs![0]).not.toHaveProperty("offer");
    vi.stubEnv("SIGNAL_CUTOFF_LEARNING_ENABLED", "");
    const off = await read("admin");
    expect(off).not.toHaveProperty("needs");
    expect(off.note).not.toContain("`needs`");
  });
});
