import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Who we watch › Publishers: origin, switch, sign-in, admin (to change anything), then the brand's access.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const access = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", () => access);
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant/rateLimit", () => limits);
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);
const steps = vi.hoisted(() => ({ advancePublisher: vi.fn(async (): Promise<unknown> => ({ id: "pub_abcdef123456" })) }));
vi.mock("@/lib/publishers/steps", () => steps);

const DETAIL = { id: "pub_abcdef123456", name: "The Health Desk", status: "watching", postsThisMonth: 12, onSubjectsThisMonth: 3, topSubjects: [], latest: [] };
const read = vi.hoisted(() => ({
  publisherSummaries: vi.fn(async (): Promise<unknown[]> => []),
  publisherStatuses: vi.fn(async (): Promise<unknown[]> => []),
  publisherDetail: vi.fn(async (): Promise<unknown> => null),
  // Publisher reads (PUBLISHER_ARTICLES_ENABLED): read only with their switch on.
  publisherArticlesOn: vi.fn(async () => true),
  publisherReadsMonth: vi.fn(async () => ({ used: 14, limit: 20 })),
}));
vi.mock("@/lib/publishers/read", () => read);
const store = vi.hoisted(() => ({
  watchPublisher: vi.fn(),
  updatePublisher: vi.fn(),
  removePublisher: vi.fn(),
  retryPublisher: vi.fn(),
  checkPublisherNow: vi.fn(),
  publishersWatchedLimit: vi.fn(async () => ({ limit: 10, from: "default" })),
}));
vi.mock("@/lib/publishers/store", () => store);

const { GET, POST } = await import("./route");
const item = await import("./[publisherId]/route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/brand-kit/publishers", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = { params: Promise.resolve({ publisherId: "pub_abcdef123456" }) };
const WATCH = { address: "https://www.health-desk.example/running/", name: "The Health Desk" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  access.brandCanUse.mockResolvedValue(true);
  limits.isRateLimited.mockResolvedValue(false);
  read.publisherDetail.mockResolvedValue(DETAIL);
  store.watchPublisher.mockResolvedValue({ ok: true, value: { id: "pub_abcdef123456" } });
  store.updatePublisher.mockResolvedValue({ ok: true, value: { id: "pub_abcdef123456" } });
  store.checkPublisherNow.mockResolvedValue({ ok: true, value: { id: "pub_abcdef123456" } });
  store.retryPublisher.mockResolvedValue({ ok: true, value: { id: "pub_abcdef123456" } });
  store.removePublisher.mockResolvedValue({ ok: true, value: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("the Publishers APIs", () => {
  it("503 publishers_disabled with the switch off, or with Competitors off, before sign-in", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    const res = await GET(req("GET"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "publishers_disabled" });
    expect((await POST(req("POST", WATCH))).status).toBe(503);
    expect((await item.DELETE(req("DELETE"), params)).status).toBe(503);
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    vi.stubEnv("COMPETITORS_ENABLED", "");
    expect((await GET(req("GET"))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site's request before anything else", async () => {
    const res = await POST(req("POST", WATCH, { origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(store.watchPublisher).not.toHaveBeenCalled();
  });

  it("401 signed out; a member reads but never changes", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await GET(req("GET"))).status).toBe(200);
    expect((await item.GET(req("GET"), params)).status).toBe(200);
    expect((await POST(req("POST", WATCH))).status).toBe(403);
    expect((await item.PATCH(req("PATCH", { paused: true }), params)).status).toBe(403);
    expect((await item.POST(req("POST", { action: "check" }), params)).status).toBe(403);
    expect((await item.DELETE(req("DELETE"), params)).status).toBe(403);
    expect(store.watchPublisher).not.toHaveBeenCalled();
    expect(store.removePublisher).not.toHaveBeenCalled();
  });

  it("403 not_included for a brand without the feature", async () => {
    access.brandCanUse.mockResolvedValue(false);
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_included" });
    expect(access.brandCanUse).toHaveBeenCalledWith(admin, "publishers");
    expect((await POST(req("POST", WATCH))).status).toBe(403);
  });

  it("400 on bad input", async () => {
    expect((await POST(req("POST", { name: "No address" }))).status).toBe(400);
    expect((await POST(req("POST", { address: "https://a.example", name: "two\nlines" }))).status).toBe(400);
    expect((await item.PATCH(req("PATCH", {}), params)).status).toBe(400);
    expect((await item.PATCH(req("PATCH", { paused: "yes" }), params)).status).toBe(400);
    expect((await item.POST(req("POST", { action: "advance" }), params)).status).toBe(400);
    expect(store.watchPublisher).not.toHaveBeenCalled();
  });

  it("lists with the brand's watched limit, and reads one", async () => {
    read.publisherSummaries.mockResolvedValue([{ id: "pub_abcdef123456", name: "The Health Desk" }]);
    store.publishersWatchedLimit.mockResolvedValue({ limit: 2, from: "plan" });
    const res = await GET(req("GET"));
    expect(await res.json()).toEqual({ publishers: [{ id: "pub_abcdef123456", name: "The Health Desk" }], watchLimit: { limit: 2, from: "plan" } });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await (await item.GET(req("GET"), params)).json()).toEqual({ publisher: DETAIL });
    read.publisherDetail.mockResolvedValue(null);
    expect((await item.GET(req("GET"), params)).status).toBe(404);
  });

  it("lists the brand's publisher reads this month with publisher reads on, and only for a brand that may use them", async () => {
    read.publisherSummaries.mockResolvedValue([{ id: "pub_abcdef123456", name: "The Health Desk" }]);
    expect(await (await GET(req("GET"))).json()).not.toHaveProperty("reads");
    expect(read.publisherArticlesOn).not.toHaveBeenCalled();
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    expect(await (await GET(req("GET"))).json()).toMatchObject({ reads: { used: 14, limit: 20 } });
    expect(read.publisherSummaries).toHaveBeenLastCalledWith(admin, {}, { articles: true });
    read.publisherArticlesOn.mockResolvedValueOnce(false);
    expect(await (await GET(req("GET"))).json()).not.toHaveProperty("reads");
  });

  it("watches, finding its feed while the admin waits, and says why it couldn't", async () => {
    const res = await POST(req("POST", WATCH));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ publisher: DETAIL });
    expect(store.watchPublisher).toHaveBeenCalledWith(admin, WATCH, {});
    expect(steps.advancePublisher).toHaveBeenCalledWith(admin, "pub_abcdef123456", expect.any(Number), {});
    store.watchPublisher.mockResolvedValue({ ok: false, status: 409, error: "too_many", limit: 2, from: "plan" });
    const full = await POST(req("POST", WATCH));
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many", limit: 2, from: "plan" });
    store.watchPublisher.mockResolvedValue({ ok: false, status: 409, error: "already_watching", id: "pub_abcdef123456" });
    expect(await (await POST(req("POST", WATCH))).json()).toEqual({ error: "already_watching", id: "pub_abcdef123456" });
    limits.isRateLimited.mockResolvedValue(true);
    expect((await POST(req("POST", WATCH))).status).toBe(429);
  });

  it("rate limits a new address and Resume per publisher, as Check now, and answers 404 when it was stopped part way", async () => {
    expect((await item.PATCH(req("PATCH", { address: "https://www.health-desk.example/feed/" }), params)).status).toBe(200);
    expect(limits.isRateLimited).toHaveBeenCalledWith("publisher:ten_A:pub_abcdef123456", expect.objectContaining({ prefix: "publishers_change" }), expect.anything());
    limits.isRateLimited.mockResolvedValue(true);
    expect((await item.PATCH(req("PATCH", { paused: false }), params)).status).toBe(429);
    expect((await item.PATCH(req("PATCH", { address: "https://www.health-desk.example/" }), params)).status).toBe(429);
    // A rename or a pause reads nothing again: never limited.
    expect((await item.PATCH(req("PATCH", { name: "Health Desk" }), params)).status).toBe(200);
    expect((await item.PATCH(req("PATCH", { paused: true }), params)).status).toBe(200);
    limits.isRateLimited.mockResolvedValue(false);
    // Someone stopped watching it while the check ran.
    steps.advancePublisher.mockResolvedValueOnce(null);
    const gone = await item.POST(req("POST", { action: "check" }), params);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: "not_found" });
    read.publisherDetail.mockResolvedValueOnce(null);
    expect((await item.POST(req("POST", { action: "retry" }), params)).status).toBe(404);
  });

  it("reads statuses only, no day, for the tab's look while one finds its feed", async () => {
    read.publisherStatuses.mockResolvedValue([{ id: "pub_abcdef123456", status: "finding" }]);
    const res = await GET(new Request("http://localhost/api/admin/brand-kit/publishers?light=1"));
    expect(await res.json()).toEqual({ publishers: [{ id: "pub_abcdef123456", status: "finding" }], light: true });
    expect(read.publisherSummaries).not.toHaveBeenCalled();
  });

  it("renames, changes the address, pauses, checks now, tries again and stops watching", async () => {
    expect((await item.PATCH(req("PATCH", { name: "Health Desk" }), params)).status).toBe(200);
    expect(steps.advancePublisher).not.toHaveBeenCalled();
    expect((await item.PATCH(req("PATCH", { address: "https://www.health-desk.example/feed/" }), params)).status).toBe(200);
    expect(steps.advancePublisher).toHaveBeenCalledTimes(1);
    expect((await item.POST(req("POST", { action: "check" }), params)).status).toBe(200);
    expect(store.checkPublisherNow).toHaveBeenCalled();
    expect((await item.POST(req("POST", { action: "retry" }), params)).status).toBe(200);
    expect(store.retryPublisher).toHaveBeenCalled();
    expect(limits.isRateLimited).toHaveBeenCalledWith("publisher:ten_A:pub_abcdef123456", expect.objectContaining({ prefix: "publishers_check" }), expect.anything());
    store.checkPublisherNow.mockResolvedValue({ ok: false, status: 409, error: "not_watching" });
    expect((await item.POST(req("POST", { action: "check" }), params)).status).toBe(409);
    expect(await (await item.DELETE(req("DELETE"), params)).json()).toEqual({ ok: true });
    expect(review.forgetReviewCount).toHaveBeenCalledWith("ten_A");
    store.removePublisher.mockResolvedValue({ ok: false, status: 404, error: "not_found" });
    expect((await item.DELETE(req("DELETE"), params)).status).toBe(404);
  });
});
