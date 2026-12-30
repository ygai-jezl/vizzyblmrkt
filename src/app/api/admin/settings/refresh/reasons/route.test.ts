import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import { keepDueAnswer } from "@/lib/content/blog/refreshDue";
import { readRefresh } from "@/lib/content/blog/refreshAdmin";
import type { RefreshReasonState } from "@/lib/content/blog/refreshReasons";
import type { RefreshDueReason } from "@/lib/types/articleRefresh";
import type { RefreshDuePick } from "@/lib/types/loopPicks";

// Moving a reason that makes an article due to look soon, and back: who may, when it is offered, and
// that the server works the offer out again. Made-up articles, by id only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const { POST } = await import("./route");

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ON = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "REFRESH_REASON_LEARNING_ENABLED"];

let db: FakeFirestore;
let article = 0;
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request("http://localhost/api/admin/settings/refresh/reasons", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
/** One answer an article, in turn. */
const answers = async (reason: RefreshDueReason, list: RefreshDuePick[]) => {
  for (const picked of list) await keepDueAnswer(A, `plan_${++article}`, [reason], picked, { db });
};
const n = (nothing: number, changed: number): RefreshDuePick[] => [...Array.from({ length: changed }, () => "changed" as const), ...Array.from({ length: nothing }, () => "nothing" as const)];
const stateOf = async (reason: RefreshDueReason) => ((await readRefresh(A, { db })).body as { reasons?: RefreshReasonState[] }).reasons?.find((r) => r.reason === reason);
const moved = async (id = "ten_a") => (await getTenantById(id, db))?.ruleNumbers?.refreshSoon;

beforeEach(() => {
  db = new FakeFirestore();
  store.db = db;
  article = 0;
  ON.forEach((s) => vi.stubEnv(s, "true"));
  session.getAdminContext.mockReset();
  session.getAdminContext.mockResolvedValue(A);
  for (const id of ["ten_a", "ten_b"]) {
    db.seed("tenants", id, { tenantName: `Example ${id}`, rootDomain: "example.com", status: "active", region: "us", allowedOrigins: ["https://example.com"], billingTier: "mvp_free", ownerId: "usr_owner", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });
  }
});
afterEach(() => vi.unstubAllEnvs());

describe("a reason that makes an article due", () => {
  it("is offered to look soon once 8 of its last 10 answers were nothing to change, never for 7", async () => {
    await answers("old_figure", n(7, 3));
    expect(await stateOf("old_figure")).toEqual({ reason: "old_figure", soon: false, offer: null });
    expect((await post({ reason: "old_figure", answer: "soon" })).status).toBe(409);
    await answers("old_figure", ["nothing"]);
    expect(await stateOf("old_figure")).toEqual({ reason: "old_figure", soon: false, offer: { hits: 8, of: 10 } });
    expect(await stateOf("losing_clicks")).toEqual({ reason: "losing_clicks", soon: false, offer: null });
  });

  it("moves for that brand alone, says nothing more once moved, and moves back with its count started again", async () => {
    await answers("old_figure", n(8, 2));
    expect((await post({ reason: "old_figure", answer: "soon" })).status).toBe(200);
    expect(await moved()).toEqual(["old_figure"]);
    expect(await moved("ten_b")).toBeUndefined();
    expect(await stateOf("old_figure")).toEqual({ reason: "old_figure", soon: true, offer: null });
    expect((await post({ reason: "old_figure", answer: "soon" })).status).toBe(409);
    expect((await post({ reason: "old_figure", answer: "now" })).status).toBe(200);
    expect(await moved()).toBeUndefined();
    // Its old answers don't bring the offer straight back: 10 new ones do.
    expect(await stateOf("old_figure")).toMatchObject({ soon: false, offer: null });
    await answers("old_figure", n(9, 0));
    expect(await stateOf("old_figure")).toMatchObject({ offer: null });
    await answers("old_figure", ["nothing"]);
    expect(await stateOf("old_figure")).toMatchObject({ offer: { hits: 10, of: 10 } });
    expect((await post({ reason: "old_figure", answer: "now" })).status).toBe(409);
  });

  it("stays due now when kept, and isn't asked about until 10 new answers", async () => {
    await answers("losing_clicks", n(10, 0));
    expect((await post({ reason: "losing_clicks", answer: "keep" })).status).toBe(200);
    expect(await moved()).toBeUndefined();
    await answers("losing_clicks", n(9, 0));
    expect(await stateOf("losing_clicks")).toMatchObject({ offer: null });
    expect((await post({ reason: "losing_clicks", answer: "keep" })).status).toBe(409);
    await answers("losing_clicks", ["nothing"]);
    expect(await stateOf("losing_clicks")).toMatchObject({ offer: { hits: 10, of: 10 } });
  });

  it("asks a brand with few articles again too, once 10 of the same ones came round again", async () => {
    const round = async (from: number, to: number) => {
      for (let i = from; i <= to; i++) await keepDueAnswer(A, `plan_same_${i}`, ["old_figure"], "nothing", { db });
    };
    for (const answer of ["keep", "soon"]) {
      await round(1, 12);
      expect(await stateOf("old_figure"), answer).toMatchObject({ offer: { hits: 10, of: 10 } });
      expect((await post({ reason: "old_figure", answer })).status).toBe(200);
      if (answer === "soon") expect((await post({ reason: "old_figure", answer: "now" })).status).toBe(200);
      // One article over and over is one answer.
      for (let i = 0; i < 12; i++) await round(1, 1);
      await round(2, 9);
      expect(await stateOf("old_figure"), answer).toMatchObject({ offer: null });
      await round(10, 10);
      expect(await stateOf("old_figure"), answer).toMatchObject({ offer: { hits: 10, of: 10 } });
    }
  });

  it("is where it is for a member too, with what is offered left to admins", async () => {
    await answers("old_figure", n(10, 0));
    const member = ((await readRefresh({ ...A, role: "member" }, { db })).body as { reasons: RefreshReasonState[] }).reasons;
    expect(member).toHaveLength(4);
    expect(member.every((r) => r.offer === null)).toBe(true);
  });
});

describe("/api/admin/settings/refresh/reasons", () => {
  const BODY = { reason: "old_figure", answer: "soon" };

  it("answers 404 while any of its switches is off, and the settings then say nothing of reasons", async () => {
    await answers("old_figure", n(10, 0));
    for (const s of ["BLOG_FRESHNESS_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "REFRESH_REASON_LEARNING_ENABLED"]) {
      vi.stubEnv(s, "");
      expect((await post(BODY)).status, s).toBe(404);
      if (s !== "BLOG_FRESHNESS_ENABLED") expect((await readRefresh(A, { db })).body, s).not.toHaveProperty("reasons");
      vi.stubEnv(s, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site, the signed out, a member and a bad body, and changes nothing", async () => {
    await answers("old_figure", n(10, 0));
    expect((await post(BODY, { origin: "https://evil.example" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post(BODY)).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...A, role: "member" });
    expect((await post(BODY)).status).toBe(403);
    session.getAdminContext.mockResolvedValue(A);
    // A dead link can't be moved.
    for (const bad of [null, {}, { ...BODY, reason: "dead_link" }, { ...BODY, answer: "never" }, { ...BODY, tenantId: "ten_b" }]) expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(await moved()).toBeUndefined();
  });

  it("says so when it can't be saved", async () => {
    await answers("old_figure", n(10, 0));
    store.db = failingFirestore(db, { collections: ["tenants"] });
    const res = await post(BODY);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_saved", message: "Couldn't save that. Try again." });
  });
});
