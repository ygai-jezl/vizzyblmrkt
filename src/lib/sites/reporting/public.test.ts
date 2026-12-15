import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";

// POST /api/report: the brand from ?t=, limits, reCAPTCHA, then the report.

const m = vi.hoisted(() => ({ captcha: { ok: true, skipped: true } as { ok: boolean; skipped: boolean } }));
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: vi.fn(async () => m.captcha) }));

const { handleReport } = await import("./public");
const { verifyRecaptcha } = await import("@/lib/security/recaptcha");
const { __resetTakedowns } = await import("./takedowns");

const ON = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];
const APP = "https://app.yougrow.test";

function world() {
  const fake = new FakeFirestore();
  fake.seed("tenants", "ten_A", { tenantName: "Fernhill Plants", rootDomain: "fernhill.example.test", status: "active", region: "us", allowedOrigins: [], ownerId: "usr_admin", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
  fake.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring" });
  fake.seed("campaigns", "updates", { tenantId: "ten_A", waitlistName: "Updates", linkOnly: true });
  return { fake, db: fake as unknown as FirestoreLike };
}

const post = (body: unknown, opts: { origin?: string; query?: string } = {}) =>
  new Request(`${APP}/api/report${opts.query ?? "?t=ten_A"}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: opts.origin ?? APP, host: "app.yougrow.test", "x-forwarded-host": "app.yougrow.test", "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  __resetTakedowns();
  m.captcha = { ok: true, skipped: true };
  for (const n of ON) vi.stubEnv(n, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/report", () => {
  it("keeps a report for the brand from ?t=, after the limits and reCAPTCHA", async () => {
    const { fake, db } = world();
    const limited = vi.fn(async (_subject: string, _config: unknown) => false);
    const res = await handleReport(post({ idea: "spring", reason: "impersonation", details: "Uses another shop's name." }), { db, controlDb: db, limited });
    expect(res.status).toBe(201);
    expect(verifyRecaptcha).toHaveBeenCalledWith(undefined, "report");
    expect(limited.mock.calls.map((c) => c[0])).toEqual(["ip:203.0.113.9", "page:ten_A:spring"]);
    expect(fake.dump("page_reports")).toEqual([expect.objectContaining({ tenantId: "ten_A", campaignId: "spring", reason: "impersonation", details: "Uses another shop's name.", state: "open" })]);
  });

  it("is too many when the visitor's limit is reached, before reCAPTCHA", async () => {
    const { db } = world();
    const res = await handleReport(post({ idea: "spring", reason: "spam" }), { db, controlDb: db, limited: async (s) => s.startsWith("ip:") });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many" });
    expect(verifyRecaptcha).not.toHaveBeenCalled();
  });

  it("is too many when the page's limit is reached, and keeps nothing", async () => {
    const { fake, db } = world();
    const res = await handleReport(post({ idea: "spring", reason: "spam" }), { db, controlDb: db, limited: async (s) => s.startsWith("page:") });
    expect(res.status).toBe(429);
    expect(fake.dump("page_reports")).toEqual([]);
  });

  it("never charges the page's limit for a request that fails reCAPTCHA, so a flood of them can't keep real visitors from reporting", async () => {
    const { db } = world();
    const limited = vi.fn(async (_subject: string, _config: unknown) => false);
    m.captcha = { ok: false, skipped: false };
    expect((await handleReport(post({ idea: "spring", reason: "spam" }), { db, controlDb: db, limited })).status).toBe(400);
    expect(limited.mock.calls.map((c) => c[0])).toEqual(["ip:203.0.113.9"]);
  });

  it("refuses a failed reCAPTCHA, a body it doesn't know, another address, and is not found with the switch off", async () => {
    const { db } = world();
    const deps = { db, controlDb: db, limited: async () => false };
    m.captcha = { ok: false, skipped: false };
    expect((await handleReport(post({ idea: "spring", reason: "spam" }), deps)).status).toBe(400);
    m.captcha = { ok: true, skipped: true };
    expect((await handleReport(post({ idea: "spring", reason: "rude" }), deps)).status).toBe(400);
    expect((await handleReport(post({ idea: "spring", reason: "spam", email: "x@example.com" }), deps)).status).toBe(400);
    expect((await handleReport(post({ idea: "spring", reason: "spam" }, { origin: "https://evil.test" }), deps)).status).toBe(403);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect((await handleReport(post({ idea: "spring", reason: "spam" }), deps)).status).toBe(404);
  });

  it("is unknown for a brand or idea we don't host and for a link only list, and 410 for a page taken down", async () => {
    const { fake, db } = world();
    const deps = { db, controlDb: db, limited: async () => false };
    expect((await handleReport(post({ idea: "spring", reason: "spam" }, { query: "?t=ten_missing" }), deps)).status).toBe(404);
    expect((await handleReport(post({ idea: "nope", reason: "spam" }), deps)).status).toBe(404);
    expect((await handleReport(post({ idea: "updates", reason: "spam" }), deps)).status).toBe(404);
    fake.seed("page_takedowns", "ten_A~spring", { tenantId: "ten_A", campaignId: "spring", reason: "scam" });
    const gone = await handleReport(post({ idea: "spring", reason: "spam" }), deps);
    expect(gone.status).toBe(410);
    expect(await gone.json()).toEqual({ error: "page_taken_down" });
  });
});
