import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCanvasContext } from "@/lib/canvas/auth";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// Vizzy's get_email_results from the token to the reply, on the in-memory database: a launch or
// journey id the token's brand doesn't have answers not found (the code Vizzy's client words as
// "I couldn't find that waitlist or journey"), never zeros. A known id reads as before.
const fake = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => fake.db,
}));
vi.mock("@/lib/tenant/rateLimit", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/rateLimit")>()), isRateLimited: async () => false }));

const { GET } = await import("./route");

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_B", userId: "usr_b" };
const T0 = "2026-11-01T09:00:00.000Z";
const NOT_FOUND = { error: "not_found" };

const read = async (as: TenantContext, query: string) => {
  const res = await GET(new Request(`https://app.example.com/api/agent/results/email?${query}`, { headers: { "x-canvas-context": signCanvasContext(as) } }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  const db = new FakeFirestore();
  fake.db = db;
  // Brand A: a launch whose welcome sequence sent two emails (one opened), a launch that hasn't
  // sent anything yet, and a journey with one step sent and opened.
  db.seed("campaigns", "bread-club", { tenantId: "ten_A", waitlistName: "Bread club", createdAt: T0 });
  db.seed("campaigns", "cake-box", { tenantId: "ten_A", waitlistName: "Cake box", createdAt: T0 });
  db.seed("journeys", "journey_bread-club", { tenantId: "ten_A", status: "active", graph: { nodes: [{ id: "e1", type: "email" }, { id: "e2", type: "email" }] } });
  for (const [id, type, signupId] of [["ev1", "send", "s1"], ["ev2", "send", "s2"], ["ev3", "open", "s1"]] as const) {
    db.seed("email_events", id, { tenantId: "ten_A", journeyId: "journey_bread-club", nodeId: "e1", type, signupId, at: T0 });
  }
  db.seed("lifecycle_journeys", "lcj_a", {
    tenantId: "ten_A",
    status: "active",
    audience: { kind: "waitlist", campaignId: "bread-club" },
    draft: { pools: [{ id: "p", items: [{ id: "a", label: "Day 1" }] }] },
  });
  db.seed("waitlist_enrolments", "en1", {
    tenantId: "ten_A",
    journeyId: "lcj_a",
    signupId: "s1",
    status: "active",
    sentItems: [{ poolId: "p", itemId: "a", status: "sent", mode: "live", version: "standard" }],
  });
  db.seed("email_events", "ev_j1", { tenantId: "ten_A", journeyId: "lcj_a", variantId: "a", type: "open", signupId: "s1", at: T0 });
  // Brand B: its own launch and journey, which brand A's token must not reach.
  db.seed("campaigns", "rye-launch", { tenantId: "ten_B", waitlistName: "Rye", createdAt: T0 });
  db.seed("lifecycle_journeys", "lcj_b", { tenantId: "ten_B", status: "active", audience: { kind: "waitlist", campaignId: "rye-launch" }, draft: { pools: [] } });
  vi.stubEnv("RESULTS_CHAT_ENABLED", "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/agent/results/email for one launch or journey", () => {
  it("says an unknown launch id is not found, a near miss of a real one too, instead of zeros", async () => {
    for (const id of ["no-such-launch", "bread_club"]) {
      expect(await read(A, `scope=launch&id=${id}`)).toEqual({ status: 404, body: NOT_FOUND });
    }
  });

  it("says an id Firestore reserves is not found, for a launch or a journey", async () => {
    // The fake database takes "__x__", which real Firestore refuses to read, so these rows prove
    // the route answers before it reads.
    const db = fake.db as FakeFirestore;
    db.seed("campaigns", "__x__", { tenantId: "ten_A", waitlistName: "Reserved", createdAt: T0 });
    db.seed("lifecycle_journeys", "__x__", { tenantId: "ten_A", status: "active", audience: { kind: "waitlist", campaignId: "bread-club" }, draft: { pools: [] } });
    for (const scope of ["launch", "journey"]) {
      for (const id of ["__x__", ".", ".."]) {
        expect(await read(A, `scope=${scope}&id=${id}`)).toEqual({ status: 404, body: NOT_FOUND });
      }
    }
  });

  it("says an unknown journey id is not found", async () => {
    expect(await read(A, "scope=journey&id=lcj_missing")).toEqual({ status: 404, body: NOT_FOUND });
  });

  it("treats another brand's launch and journey as unknown, and that brand still reads its own", async () => {
    expect(await read(A, "scope=launch&id=rye-launch")).toEqual({ status: 404, body: NOT_FOUND });
    expect(await read(A, "scope=journey&id=lcj_b")).toEqual({ status: 404, body: NOT_FOUND });
    expect((await read(B, "scope=launch&id=rye-launch")).status).toBe(200);
    expect(await read(B, "scope=launch&id=bread-club")).toEqual({ status: 404, body: NOT_FOUND });
  });

  it("reads a known launch as before", async () => {
    const { status, body } = await read(A, "scope=launch&id=bread-club");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      scope: "launch",
      launch: "bread-club",
      overall: { sends: 2, deliveryRate: 1, openRate: 0.5, clickRate: 0 },
      sequences: [{ name: "Email sequence (2 emails)", people: 2, sends: 2, delivered: 2, uniqueOpens: 1, uniqueClicks: 0, unsubscribes: 0, openRate: 0.5, clickRate: 0 }],
      broadcasts: [],
      partial: false,
      detail: { complete: true, sends: 0 },
    });
    expect(body.meanings).toBeTruthy();
  });

  it("still answers zeros for a known launch that hasn't sent anything yet", async () => {
    const { status, body } = await read(A, "scope=launch&id=cake-box");
    expect(status).toBe(200);
    expect(body).toMatchObject({ scope: "launch", launch: "cake-box", overall: { sends: 0, openRate: 0 }, sequences: [], broadcasts: [] });
  });

  it("reads a known journey as before", async () => {
    const { status, body } = await read(A, "scope=journey&id=lcj_a");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      scope: "journey",
      journey: "lcj_a",
      steps: [{ step: "Day 1", sends: 1, uniqueOpens: 1, uniqueClicks: 0, unsubscribes: 0, hardBounces: 0, complaints: 0 }],
    });
  });
});
