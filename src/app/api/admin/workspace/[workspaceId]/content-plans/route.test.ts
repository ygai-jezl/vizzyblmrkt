import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Making an article from Next up's "Write it" (STRATEGY_RESULTS_ENABLED): the brief takes what the
// brand's own stored pick came from, never a basedOn the page sends. Made-up brand and question.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const BASED = { strategyAt: "2026-11-02T09:00:00.000Z", planAt: null, situationId: "sit_aaaaaa01", slotId: null };
const store = vi.hoisted(() => ({ picks: [] as Array<Record<string, unknown>>, runs: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant")>()),
  // The brand, for a feature held back to granted ones: this one has no grants.
  getTenantById: async (id: string) => ({ id, name: "Acme Bakery", grantedFeatures: [] }),
  forTenant: () => ({
    workspaces: { getById: async () => ({ id: "ws1", tenantId: "ten_A", name: "Blog" }) },
    nextUp: { getById: async () => ({ picks: store.picks }) },
    autopilotRuns: { getById: async (id: string) => store.runs[id] ?? null },
  }),
}));
const content = vi.hoisted(() => ({ createContentPlan: vi.fn(async (_ctx: unknown, _ws: string, fields: Record<string, unknown>) => ({ id: "plan_1", strategy: { hubUrl: null }, ...fields })), listContentPlans: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
vi.mock("@/lib/content/blog/mapActions", () => ({ reconcileWithSavedMap: async (_ctx: unknown, b: unknown) => b }));
vi.mock("@/lib/content/blog/liveWatchWake", () => ({ wakeLiveWatch: async () => undefined }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: async () => undefined }));

const { POST } = await import("./route");
const { textMark } = await import("@/lib/content/blog/brief");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const intake = (blog: Record<string, unknown>) => ({
  name: "How do I stop back pain at my desk?",
  strategy: { objective: "brand_visibility", hubUrl: null },
  scope: { topics: [], spark: "" },
  knowledge: {},
  topology: { hubChannel: "blog", spokeChannels: [] },
  blog: { primaryQuestion: "How do I stop back pain at my desk?", buyerQuestions: "", ...blog },
});
const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/workspace/ws1/content-plans", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ workspaceId: "ws1" }) });
const savedBrief = () => (content.createContentPlan.mock.calls.at(-1)![2] as { blog: Record<string, unknown> }).blog;

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ["BRAND_MAP_ENABLED", "CREATE_BLOG_BRAND_MAP_ENABLED", "BRAND_STRATEGY_ENABLED", "STRATEGY_RESULTS_ENABLED"]) vi.stubEnv(k, "true");
  session.getAdminContext.mockResolvedValue(admin);
  store.picks = [{ questionId: "q_aaaaaaa1", basedOn: BASED }];
});
afterEach(() => vi.unstubAllEnvs());

describe("POST content-plans from a Next up pick", () => {
  it("stamps the brief with what the stored pick came from, ignoring a basedOn the page sends", async () => {
    expect((await post(intake({ questionId: "q_aaaaaaa1", basedOn: { ...BASED, situationId: "sit_zzzzzz99" } }))).status).toBe(200);
    expect(savedBrief()).toMatchObject({ primaryRef: "q_aaaaaaa1", basedOn: BASED });
  });

  it("adds nothing for a question Next up doesn't hold, or with the switch off", async () => {
    await post(intake({ questionId: "q_bbbbbbb2" }));
    expect(savedBrief()).not.toHaveProperty("basedOn");
    vi.stubEnv("STRATEGY_RESULTS_ENABLED", "false");
    await post(intake({ questionId: "q_aaaaaaa1" }));
    expect(savedBrief()).not.toHaveProperty("basedOn");
  });
});

describe("POST content-plans for a LinkedIn post on its own (CAROUSELS_ENABLED)", () => {
  const own = { name: "Why our ovens open at 4am", strategy: { objective: "brand_visibility" }, scope: { spark: "Good bread can't be hurried." }, knowledge: {}, topology: { hubChannel: "linkedin", spokeChannels: ["x"] } };

  it("makes one for a brand that may, with nothing around it", async () => {
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    expect((await post(own)).status).toBe(200);
    expect(content.createContentPlan.mock.calls.at(-1)![2]).toMatchObject({ topology: { hubChannel: "linkedin", spokeChannels: [] } });
  });

  it("refuses one for a brand it isn't open to, and with the switch off", async () => {
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    const refused = await post(own);
    expect([refused.status, await refused.json()]).toEqual([403, { error: "not_included" }]);
    vi.stubEnv("CAROUSELS_ENABLED", "false");
    const off = await post(own);
    expect([off.status, await off.json()]).toEqual([400, { error: "invalid_input", issues: ["topology.hubChannel"] }]);
    expect(content.createContentPlan).not.toHaveBeenCalled();
  });
});

describe("POST content-plans for a press release (PRESS_RELEASES_ENABLED)", () => {
  const release = { name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: "A repair van for villages with no bike shop." }, knowledge: {}, topology: { hubChannel: "press_release", spokeChannels: ["x"] } };

  it("makes one for a brand that may, with nothing around it", async () => {
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    expect((await post(release)).status).toBe(200);
    expect(content.createContentPlan.mock.calls.at(-1)![2]).toMatchObject({ topology: { hubChannel: "press_release", spokeChannels: [] } });
  });

  it("refuses one for a brand it isn't open to, and with the switch off as any word it doesn't know", async () => {
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    const refused = await post(release);
    expect([refused.status, await refused.json()]).toEqual([403, { error: "not_included" }]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    for (const hubChannel of ["press_release", "fax"]) {
      const off = await post({ ...release, topology: { hubChannel } });
      expect([off.status, await off.json()], hubChannel).toEqual([400, { error: "invalid_input", issues: ["topology.hubChannel"] }]);
    }
    expect(content.createContentPlan).not.toHaveBeenCalled();
  });
});

describe("POST content-plans from Write it (CONTENT_THEIR_FIGURES_ENABLED)", () => {
  const RUN = "run_aaaaaaaaaaaaaaaaaaaaaaaa";
  const item = (text: string, kind: string) => ({ text, kind, reason: "fits", subject: null, you: null, them: kind === "theirs" ? "Rival" : null });
  beforeEach(() => {
    store.runs = {
      [RUN]: {
        id: RUN,
        question: { questionId: "q_aaaaaaa1", text: "How do I stop back pain at my desk?" },
        trays: { use: [item("Why do 40% of desk workers get back pain?", "theirs"), item("Is 30 minutes of sitting too long?", "paa")], other: [], drop: [] },
      },
    };
  });

  it("adds the competitors' questions the stored run holds to what the page sent", async () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    await post(intake({ questionId: "q_aaaaaaa1", runId: RUN, theirFigures: ["73"], suggested: ["A Spark the wizard suggested"] }));
    expect(savedBrief()).toMatchObject({ theirFigures: ["73", "40"], suggested: ["A Spark the wizard suggested", "Why do 40% of desk workers get back pain?"].map(textMark) });
  });

  it("reads no run for another question, or with the switch off, and keeps what the page sent", async () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    await post(intake({ questionId: "q_bbbbbbb2", runId: RUN, theirFigures: ["73"] }));
    expect(savedBrief()).toMatchObject({ theirFigures: ["73"] });
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "false");
    await post(intake({ questionId: "q_aaaaaaa1", runId: RUN }));
    expect(savedBrief()).not.toHaveProperty("theirFigures");
  });
});
