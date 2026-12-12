import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The view beacon: exactly as before with SITES_VISITS_ENABLED off, and one counted visit with it on.

const m = vi.hoisted(() => ({
  campaign: { id: "spring" } as { id: string } | null,
  recordWidgetView: vi.fn(async () => true),
  countWidgetView: vi.fn(async () => undefined),
  ingestVisit: vi.fn(async () => ({ counted: true })),
}));

vi.mock("@/lib/tenant", () => ({
  resolveTenantForRequest: async () => ({ tenantId: "ten_fernhill", region: "us", source: "tenant_param" }),
  forTenant: () => ({ campaigns: { getById: async () => m.campaign } }),
}));
vi.mock("@/lib/analytics/bigquery", () => ({
  analyticsBqEnabled: () => process.env.ANALYTICS_BQ_ENABLED === "true",
  recordWidgetView: (...a: unknown[]) => m.recordWidgetView(...(a as [])),
}));
vi.mock("@/lib/metrics/dailyCounts", () => ({
  isWidgetViewCountsEnabled: () => process.env.WIDGET_VIEW_COUNTS_ENABLED === "true",
  countWidgetView: (...a: unknown[]) => m.countWidgetView(...(a as [])),
}));
vi.mock("@/lib/sites/visits", () => ({ ingestVisit: (...a: unknown[]) => m.ingestVisit(...(a as [])) }));

const { POST } = await import("./route");

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131 Safari/537.36";
let n = 0;
function beacon(body: Record<string, unknown>) {
  n += 1;
  return new Request(`https://app.example/api/track/view?t=ten_fernhill`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Google", "x-forwarded-for": `203.0.113.${n}` },
    body: JSON.stringify({ campaignId: "spring", ua: CHROME, ...body }),
  });
}

beforeEach(() => {
  m.campaign = { id: "spring" };
  m.recordWidgetView.mockClear();
  m.countWidgetView.mockClear();
  m.ingestVisit.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/track/view", () => {
  it("does nothing with every switch off", async () => {
    const res = await POST(beacon({ kind: "hosted" }));
    expect(res.status).toBe(204);
    expect(m.ingestVisit).not.toHaveBeenCalled();
    expect(m.countWidgetView).not.toHaveBeenCalled();
  });

  it("counts a view as before while SITES_VISITS_ENABLED is off", async () => {
    vi.stubEnv("WIDGET_VIEW_COUNTS_ENABLED", "true");
    await POST(beacon({}));
    expect(m.countWidgetView).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_fernhill" }), "spring");
    expect(m.ingestVisit).not.toHaveBeenCalled();
  });

  it("counts one visit with its page kind while SITES_VISITS_ENABLED is on", async () => {
    vi.stubEnv("SITES_VISITS_ENABLED", "true");
    vi.stubEnv("WIDGET_VIEW_COUNTS_ENABLED", "true");
    await POST(beacon({ kind: "hosted", page: "https://app.example/waitlist/spring", ref: "https://chatgpt.com/" }));
    expect(m.ingestVisit).toHaveBeenCalledTimes(1);
    const [, campaignId, visit, deps] = m.ingestVisit.mock.calls[0] as unknown as [unknown, string, { kind: string; input: { page: string } }, { bq: boolean }];
    expect(campaignId).toBe("spring");
    expect(visit.kind).toBe("hosted");
    expect(visit.input.page).toBe("https://app.example/waitlist/spring");
    expect(deps.bq).toBe(false);
    expect(m.countWidgetView).not.toHaveBeenCalled();
  });

  it("files an older embed's view as an embed visit", async () => {
    vi.stubEnv("SITES_VISITS_ENABLED", "true");
    await POST(beacon({}));
    expect((m.ingestVisit.mock.calls[0] as unknown as [unknown, string, { kind: string }])[2].kind).toBe("embed");
  });

  it("never counts another brand's launch or a bad body", async () => {
    vi.stubEnv("SITES_VISITS_ENABLED", "true");
    m.campaign = null;
    await POST(beacon({ campaignId: "not-theirs" }));
    await POST(beacon({ kind: "page" }));
    expect(m.ingestVisit).not.toHaveBeenCalled();
  });
});
