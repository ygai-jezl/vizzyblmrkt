import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { createIssueBroadcast, scheduleIssueBroadcast, sendIssueBroadcast, unscheduleIssueBroadcast, type BroadcastApiDeps } from "./broadcastApi";
import { seedBrand, seedNewsletter } from "./testing/seed";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as TenantContext;
const ctxB: TenantContext = { ...ctxA, tenantId: "ten_B" };
const NOW = new Date("2026-12-23T10:00:00.000Z");
const HUB_BODY = "# This week at Acme\n\nHello all.";

function issuePlan(ws: string, id: string, status = "generated") {
  return ContentPlanSchema.parse({
    id,
    tenantId: ws === "ws_nl_b" ? "ten_B" : "ten_A",
    workspaceId: ws,
    name: "Acme weekly, week of 21 Dec 2026",
    strategy: { objective: "newsletter_signups" },
    scope: {},
    knowledge: {},
    topology: { hubChannel: "newsletter" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 }, body: status === "empty" ? "" : HUB_BODY, status }], edges: [] },
    createdAt: "2026-12-21T09:00:00.000Z",
    updatedAt: "2026-12-21T09:00:00.000Z",
  });
}

function seeded() {
  const db = new FakeFirestore();
  seedNewsletter(db, "ten_A", "ws_nl");
  seedNewsletter(db, "ten_B", "ws_nl_b");
  db.seed("workspaces/ws_nl/content_plans", "issue_2026-12-21", issuePlan("ws_nl", "issue_2026-12-21"));
  db.seed("workspaces/ws_nl/content_plans", "issue_empty", issuePlan("ws_nl", "issue_empty", "empty"));
  db.seed("campaigns", "cmp_a", { tenantId: "ten_A", waitlistName: "Beta list" });
  db.seed("broadcasts", "bc_launch", { tenantId: "ten_A", campaignId: "cmp_a", name: "L", subject: "s", body: "b", status: "draft", createdAt: "2026-12-01T00:00:00.000Z" });
  return db;
}

const drain = vi.fn(async () => ({ processed: 1, done: 1, failed: 0 }));
const fine = async () => null;
const deps = (db: FakeFirestore, over: Partial<BroadcastApiDeps> = {}): BroadcastApiDeps => ({ db, now: () => NOW, drain, audienceProblem: fine, ...over });
const body = (r: { body: unknown }) => r.body as { broadcast?: Record<string, unknown>; error?: string; status?: string; scheduledAt?: string };

async function made(db: FakeFirestore) {
  const r = await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21", subject: "This week at Acme" }, deps(db));
  return body(r).broadcast!.id as string;
}

beforeEach(() => drain.mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("an issue's broadcast", () => {
  it("is made from the week's ready Newsletter hub, for the brand's newsletter and no launch", async () => {
    const db = seeded();
    const r = await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21", subject: "This week at Acme" }, deps(db));
    expect(r.status).toBe(201);
    expect(body(r).broadcast).toMatchObject({
      tenantId: "ten_A",
      campaignId: null,
      newsletterId: "ws_nl",
      audienceMode: "newsletter",
      subject: "This week at Acme",
      body: HUB_BODY,
      status: "draft",
      sourceWorkspaceId: "ws_nl",
      sourcePlanId: "issue_2026-12-21",
      sourceHubNodeId: "hub",
    });
  });

  it("is one per issue: made again it brings the same draft up to date", async () => {
    const db = seeded();
    const id = await made(db);
    const again = await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21", subject: "New subject" }, deps(db));
    expect(again.status).toBe(200);
    expect(body(again).broadcast).toMatchObject({ id, subject: "New subject" });
    expect(db.dump("broadcasts").filter((b) => (b as { audienceMode?: string }).audienceMode === "newsletter")).toHaveLength(1);
  });

  it("refuses an issue that isn't written, bad input, a brand with no newsletter, and one already sent", async () => {
    const db = seeded();
    expect((await createIssueBroadcast(ctxA, { planId: "issue_empty", subject: "x" }, deps(db))).status).toBe(409);
    expect((await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21" }, deps(db))).status).toBe(400);
    expect((await createIssueBroadcast(ctxA, { planId: "nope", subject: "x" }, deps(db))).status).toBe(404);
    const noNewsletter = new FakeFirestore();
    seedBrand(noNewsletter, "ten_A");
    expect(body(await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21", subject: "x" }, deps(noNewsletter))).error).toBe("no_newsletter");
    const id = await made(db);
    db.seed("broadcasts", id, { ...(db.raw("broadcasts", id) as object), status: "sent" });
    expect(body(await createIssueBroadcast(ctxA, { planId: "issue_2026-12-21", subject: "x" }, deps(db))).error).toBe("already_sent");
  });

  it("sends now through the worker, once", async () => {
    const db = seeded();
    const id = await made(db);
    const r = await sendIssueBroadcast(ctxA, id, deps(db));
    expect(r.status).toBe(200);
    expect(db.raw("email_jobs", `broadcast:${id}`)).toMatchObject({ type: "broadcast", campaignId: "ws_nl", payload: { broadcastId: id } });
    expect(drain).toHaveBeenCalledTimes(1);
    db.seed("broadcasts", id, { ...(db.raw("broadcasts", id) as object), status: "sent" });
    expect(body(await sendIssueBroadcast(ctxA, id, deps(db)))).toMatchObject({ status: "sent" });
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it("refuses a send nobody would get, at once, and queues nothing", async () => {
    const db = seeded();
    const id = await made(db);
    for (const code of ["newsletter_no_lists", "newsletter_nobody", "mailchimp_config:shared_not_configured"]) {
      const r = await sendIssueBroadcast(ctxA, id, deps(db, { audienceProblem: async () => code }));
      expect(r.status).toBe(409);
      expect(body(r).error).toBe(code);
    }
    expect(db.raw("email_jobs", `broadcast:${id}`)).toBeUndefined();
    expect(db.raw("broadcasts", id)).toMatchObject({ status: "draft" });
    expect(drain).not.toHaveBeenCalled();
  });

  it("schedules for a future time, moves it, and cancels it back to a draft", async () => {
    const db = seeded();
    const id = await made(db);
    expect(body(await scheduleIssueBroadcast(ctxA, id, { scheduledAt: "2026-12-22T10:00:00Z" }, deps(db))).error).toBe("must_be_future");
    expect(body(await scheduleIssueBroadcast(ctxA, id, { scheduledAt: "2026-12-24T10:00:00" }, deps(db))).error).toBe("invalid_input");
    const r = await scheduleIssueBroadcast(ctxA, id, { scheduledAt: "2026-12-24T10:00:00Z" }, deps(db));
    expect(body(r)).toMatchObject({ status: "scheduled", scheduledAt: "2026-12-24T10:00:00.000Z" });
    expect(db.raw("email_jobs", `broadcast:${id}`)).toMatchObject({ status: "pending", scheduledAt: "2026-12-24T10:00:00.000Z" });
    await scheduleIssueBroadcast(ctxA, id, { scheduledAt: "2026-12-25T08:00:00Z" }, deps(db));
    expect(db.raw("email_jobs", `broadcast:${id}`)).toMatchObject({ scheduledAt: "2026-12-25T08:00:00.000Z" });
    expect(body(await unscheduleIssueBroadcast(ctxA, id, deps(db)))).toMatchObject({ status: "draft" });
    expect(db.raw("email_jobs", `broadcast:${id}`)).toBeUndefined();
    expect(body(await unscheduleIssueBroadcast(ctxA, id, deps(db))).error).toBe("not_scheduled");
  });

  it("with the order guard on, refuses a schedule nobody would get", async () => {
    vi.stubEnv("ORDER_GUARDS_ENABLED", "true");
    const db = seeded();
    const id = await made(db);
    const sizes = vi.fn(async () => ({ ok: true as const, sizes: {} }));
    const loadTenant = vi.fn(async () => null);
    const r = await scheduleIssueBroadcast(ctxA, id, { scheduledAt: "2026-12-24T10:00:00Z" }, deps(db, { sizes, loadTenant, audienceProblem: undefined }));
    expect(r.status).toBe(409);
    expect(String(body(r).error)).toMatch(/^(mailchimp_config:|newsletter_no_lists)/);
  });

  it("never touches a launch's broadcast or another brand's issue", async () => {
    const db = seeded();
    const id = await made(db);
    for (const call of [
      () => sendIssueBroadcast(ctxA, "bc_launch", deps(db)),
      () => scheduleIssueBroadcast(ctxA, "bc_launch", { scheduledAt: "2026-12-24T10:00:00Z" }, deps(db)),
      () => sendIssueBroadcast(ctxB, id, deps(db)),
      () => unscheduleIssueBroadcast(ctxB, id, deps(db)),
    ]) {
      expect((await call()).status).toBe(404);
    }
    expect(drain).not.toHaveBeenCalled();
  });
});
