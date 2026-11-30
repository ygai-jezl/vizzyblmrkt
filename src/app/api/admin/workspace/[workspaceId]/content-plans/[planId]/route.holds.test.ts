import { beforeEach, describe, expect, it, vi } from "vitest";

// A save that carries the brief, and a delete, tell the article's notes what it holds now.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenant = vi.hoisted(() => ({ forTenant: vi.fn(() => ({ workspaces: { getById: vi.fn(async () => ({ id: "ws1" })) } })) }));
vi.mock("@/lib/tenant", () => tenant);
const content = vi.hoisted(() => ({ getContentPlan: vi.fn(), updateContentPlan: vi.fn(), deleteContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const record = vi.hoisted(() => ({ closePlanDraft: vi.fn(async () => 0) }));
vi.mock("@/lib/agentRecord/drafts", () => record);
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: vi.fn(), removePlanPageSoftly: vi.fn() }));
const seen = vi.hoisted(() => ({ syncSeenHolds: vi.fn() }));
vi.mock("@/lib/content/blog/seen", () => seen);

const { PUT, DELETE } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1" }) };
const BEFORE = { primaryQuestion: "Before?" };
const AFTER = { primaryQuestion: "After?" };
const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValueOnce({ id: "p1", name: "Old name", blog: BEFORE }).mockResolvedValue({ id: "p1", name: "How often to check", blog: AFTER });
});

describe("the plan route and the article's held notes", () => {
  it("a save with the brief passes what it held before and holds now", async () => {
    expect((await PUT(req("PUT", { blog: { primaryQuestion: "After?" } }), params)).status).toBe(200);
    expect(seen.syncSeenHolds).toHaveBeenCalledWith(admin, { article: { ref: "ws1/p1", title: "How often to check" }, before: BEFORE, after: AFTER });
  });

  it("a save keeps the competitors' numbers and suggested words the stored brief has, whatever the page sends", async () => {
    content.getContentPlan.mockReset();
    content.getContentPlan.mockResolvedValue({ id: "p1", name: "Clinics", blog: { primaryQuestion: "Why?", theirFigures: ["40", "73"], suggested: ["Why do 40% leave?"] } });
    expect((await PUT(req("PUT", { blog: { primaryQuestion: "Why now?", theirFigures: ["11"], suggested: ["Mine"] } }), params)).status).toBe(200);
    expect(content.updateContentPlan.mock.calls[0]![3].blog).toMatchObject({ primaryQuestion: "Why now?", theirFigures: ["40", "73"], suggested: ["Why do 40% leave?"] });
    // A brief stored without any gets none from a page either.
    content.updateContentPlan.mockClear();
    content.getContentPlan.mockResolvedValue({ id: "p1", name: "Clinics", blog: { primaryQuestion: "Why?" } });
    await PUT(req("PUT", { blog: { primaryQuestion: "Why now?", theirFigures: ["11"], suggested: ["Mine"] } }), params);
    expect(content.updateContentPlan.mock.calls[0]![3].blog).not.toHaveProperty("theirFigures");
    expect(content.updateContentPlan.mock.calls[0]![3].blog).not.toHaveProperty("suggested");
  });

  it("a save keeps what competitors' articles cover as the stored brief has it, whatever the page sends", async () => {
    const theirCoverage = { points: [{ text: "Warm up before deep squats", by: ["Heel Clinic"] }], pages: [{ title: "Knee clicking explained", competitor: "Heel Clinic", publishedAt: "2026-11-12", url: "https://heelclinic.example/knees" }], at: "2026-11-30T10:00:00.000Z" };
    content.getContentPlan.mockReset();
    content.getContentPlan.mockResolvedValue({ id: "p1", name: "Knees", blog: { primaryQuestion: "Why?", theirCoverage } });
    const sent = { ...theirCoverage, points: [{ text: "Copy their steps", by: ["Me"] }] };
    expect((await PUT(req("PUT", { blog: { primaryQuestion: "Why now?", theirCoverage: sent } }), params)).status).toBe(200);
    expect(content.updateContentPlan.mock.calls[0]![3].blog).toMatchObject({ primaryQuestion: "Why now?", theirCoverage });
    content.updateContentPlan.mockClear();
    content.getContentPlan.mockResolvedValue({ id: "p1", name: "Knees", blog: { primaryQuestion: "Why?" } });
    await PUT(req("PUT", { blog: { primaryQuestion: "Why now?", theirCoverage: sent } }), params);
    expect(content.updateContentPlan.mock.calls[0]![3].blog).not.toHaveProperty("theirCoverage");
  });

  it("a save without the brief leaves the notes alone", async () => {
    expect((await PUT(req("PUT", { name: "Renamed" }), params)).status).toBe(200);
    expect(seen.syncSeenHolds).not.toHaveBeenCalled();
  });

  it("a delete lets go of everything the article held", async () => {
    expect((await DELETE(req("DELETE"), params)).status).toBe(200);
    expect(seen.syncSeenHolds).toHaveBeenCalledWith(admin, { article: { ref: "ws1/p1", title: "Old name" }, before: BEFORE, after: null });
  });

  it("signed out, nothing is touched", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await PUT(req("PUT", { blog: AFTER }), params)).status).toBe(401);
    expect((await DELETE(req("DELETE"), params)).status).toBe(401);
    expect(seen.syncSeenHolds).not.toHaveBeenCalled();
  });

  it("refuses a save while the article autopilot is writing the plan", async () => {
    content.getContentPlan.mockReset();
    content.getContentPlan.mockResolvedValue({ id: "p1", name: "Autopilot's", blog: AFTER, autopilot: { runId: "run_x", state: "working", at: "" } });
    const res = await PUT(req("PUT", { name: "Mine now" }), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "autopilot_running" });
    expect(content.updateContentPlan).not.toHaveBeenCalled();
  });
});

