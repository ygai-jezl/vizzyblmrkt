import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Who is in a launch's voice chat theme (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032): admins only.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const records = vi.hoisted(() => ({ themePeople: vi.fn(), THEME_PEOPLE_MAX: 500 }));
vi.mock("@/lib/voiceInsights/themeRecords", () => records);

const { GET } = await import("./route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "u1", role: "admin" };
const THEME = "th_aaaaaaaaaaaa";
const call = (query: string, campaignId = "spring") =>
  GET(new Request(`http://localhost/api/admin/campaigns/${campaignId}/voice-themes?${query}`), { params: Promise.resolve({ campaignId }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
  vi.stubEnv("VOICE_INSIGHTS_THEMES_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  records.themePeople.mockResolvedValue({ count: 3, people: [{ signupId: "su4", personId: "ct_4", name: "Sam Okafor", at: "2026-11-27T09:03:00.000Z" }] });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET who is in a theme", () => {
  it("doesn't exist with either switch off", async () => {
    vi.stubEnv("VOICE_INSIGHTS_THEMES_ENABLED", "false");
    expect((await call(`theme=${THEME}`)).status).toBe(404);
    vi.stubEnv("VOICE_INSIGHTS_THEMES_ENABLED", "true");
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "false");
    expect((await call(`theme=${THEME}`)).status).toBe(404);
    expect(records.themePeople).not.toHaveBeenCalled();
  });

  it("is for a signed-in admin only", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await call(`theme=${THEME}`)).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await call(`theme=${THEME}`)).status).toBe(403);
    expect(records.themePeople).not.toHaveBeenCalled();
  });

  it("refuses a theme id or a limit it doesn't know", async () => {
    expect((await call("theme=nope")).status).toBe(400);
    expect((await call(`theme=${THEME}&limit=0`)).status).toBe(400);
    expect((await call(`theme=${THEME}&limit=501`)).status).toBe(400);
    expect((await call(`theme=${THEME}&limit=2.5`)).status).toBe(400);
  });

  it("gives each person's name, day and page, for this brand's launch only", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    const res = await call(`theme=${THEME}&limit=4`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 3, people: [{ name: "Sam Okafor", at: "2026-11-27T09:03:00.000Z", href: "/admin/crm/people/ct_4" }] });
    expect(records.themePeople).toHaveBeenCalledWith(admin, "spring", THEME, 4);
    // No such theme (or another brand's launch): not found.
    records.themePeople.mockResolvedValue(null);
    expect((await call(`theme=${THEME}`)).status).toBe(404);
  });

  it("names people without a link while the person page is off", async () => {
    const res = await call(`theme=${THEME}`);
    expect((await res.json()).people[0].href).toBeNull();
  });
});
