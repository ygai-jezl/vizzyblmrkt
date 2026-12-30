import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// Where a new article came from (RULE_RESULTS_KEPT_ENABLED, Work task 53), worked out from what the
// brand has stored. Made up brand, questions and pages.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
vi.mock("@/lib/content/blog/mapActions", () => ({ reconcileWithSavedMap: async (_ctx: unknown, b: unknown) => b }));
vi.mock("@/lib/content/blog/liveWatchWake", () => ({ wakeLiveWatch: async () => undefined }));
vi.mock("@/lib/content/blog/pageActions", () => ({ syncPlanPageSoftly: async () => undefined }));

const { POST } = await import("./route");
const { forTenant, proposeAgentAction, transitionAgentAction } = await import("@/lib/tenant");
const { nextUpDocId } = await import("@/lib/types/autopilot");
const { seedSearchConsole } = await import("@/lib/connectors/testing/signals");
const { signalIdFor } = await import("@/lib/connectors/signals/store");
const { agentDedupeKey } = await import("@/lib/types/agentAction");
const { DATA_SIGNAL_ACTION, SIGNALS_AGENT } = await import("@/lib/connectors/signals/names");
const { failingFirestore } = await import("@/lib/tenant/testing/failingFirestore");

const admin: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const QUESTION = "How long does sourdough keep?";
const CONN = "dcn_hearthhearthhearthh2";
let db: FakeFirestore;

const article = (blog: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  name: QUESTION,
  strategy: { objective: "brand_visibility", hubUrl: null },
  scope: { topics: [], spark: "" },
  knowledge: {},
  topology: { hubChannel: "blog", spokeChannels: [] },
  blog: { primaryQuestion: QUESTION, buyerQuestions: "", ...blog },
  ...over,
});
async function cameFrom(body: unknown): Promise<unknown> {
  const res = await POST(new Request("http://localhost/api/admin/workspace/ws_blog/content-plans", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ workspaceId: "ws_blog" }) });
  expect(res.status).toBe(200);
  const { plan } = (await res.json()) as { plan: { id: string; cameFrom?: string } };
  expect((db.raw("workspaces/ws_blog/content_plans", plan.id) as { cameFrom?: string }).cameFrom).toBe(plan.cameFrom);
  return plan.cameFrom;
}

/** A suggestion a person answered: its row keeps no words, and its action says what they chose. */
async function decided(rule: "rising_search" | "losing_page" | "within_reach", key: { topic?: string; page?: string; host?: string }, state: "acted" | "declined", questionId: string | null = null) {
  const id = signalIdFor(admin.tenantId, CONN, 0, rule, key);
  const at = "2026-11-24T09:00:00.000Z";
  const made = await proposeAgentAction(admin, {
    dedupeKey: agentDedupeKey(DATA_SIGNAL_ACTION, id, "r1"),
    agent: SIGNALS_AGENT,
    action: DATA_SIGNAL_ACTION,
    target: { type: "data_signal", id },
    personId: null,
    proposal: { rule },
    basis: null,
    signals: [{ kind: "data_signal", ref: id }],
    review: { kind: "data_signal", href: "/admin/approvals" },
    requestedBy: { type: "system", id: SIGNALS_AGENT },
    expiresAt: "2026-12-24T09:00:00.000Z",
    clearDetailsOnClose: true,
    at,
  }, { db });
  if (made.outcome !== "created") throw new Error(made.outcome);
  const done = await transitionAgentAction(admin, made.action.id, { to: state, ...(state === "declined" ? { reason: "dismissed" } : {}), by: { type: "member", id: "usr_admin" }, at, expectRev: made.action.rev, clearDetails: true } as never, { db });
  expect(done.ok).toBe(true);
  db.seed("data_signals", id, { tenantId: admin.tenantId, connectionId: CONN, gen: 0, rule, key: null, label: null, questionId, agentActionId: made.action.id });
}

beforeEach(async () => {
  vi.clearAllMocks();
  for (const k of ["BRAND_MAP_ENABLED", "CREATE_BLOG_BRAND_MAP_ENABLED", "CONNECTORS_ENABLED", "CONNECTORS_COLLECT_ENABLED", "CONNECTOR_SIGNALS_ENABLED", "RULE_RESULTS_KEPT_ENABLED"]) vi.stubEnv(k, "true");
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue(admin);
  await forTenant(admin, db).workspaces.create("ws_blog", { name: "Hearth Bakery blog", createdAt: "2026-11-01T00:00:00.000Z" } as never);
  await seedSearchConsole(admin, db, CONN, { account: "sc-domain:hearth.example" });
});
afterEach(() => vi.unstubAllEnvs());

describe("where an article came from", () => {
  it("is one of Next up's picks", async () => {
    await forTenant(admin, db).nextUp.create(nextUpDocId(admin.tenantId), { picks: [{ questionId: "q_sourdough1", question: QUESTION, subjectId: "sub_bread01", subjectName: "Bread", because: "", chips: [], from: "gemini" }], notOnMap: [], missing: [], candidates: 1, at: "2026-11-18T09:00:00.000Z", by: "schedule" } as never);
    expect(await cameFrom(article({ questionId: "q_sourdough1" }))).toBe("next_up");
  });

  it("is a suggestion a person planned from: its question, its search or its page", async () => {
    await decided("within_reach", { topic: "keep sourdough" }, "acted", "q_sourdough1");
    expect(await cameFrom(article({ questionId: "q_sourdough1" }))).toBe("suggestion");
    await decided("rising_search", { topic: "how long does sourdough keep" }, "acted");
    expect(await cameFrom(article())).toBe("suggestion");
    await decided("losing_page", { page: "/blog/rye", host: "hearth.example" }, "acted");
    expect(await cameFrom(article({ primaryQuestion: "Is rye bread good for you?" }, { strategy: { objective: "brand_visibility", hubUrl: "https://hearth.example/blog/rye" } }))).toBe("suggestion");
  });

  it("is a person's own when nothing suggested it, or they dismissed what did, whatever the page says", async () => {
    await decided("rising_search", { topic: "how long does sourdough keep" }, "declined");
    expect(await cameFrom({ ...article(), cameFrom: "next_up" })).toBe("person");
    expect(await cameFrom(article({ questionId: "q_ryebread01", cameFrom: "autopilot" }))).toBe("person");
  });

  it("isn't kept for a newsletter, when it can't be read, or with the switch off, and the article is made all the same", async () => {
    expect(await cameFrom(article({}, { topology: { hubChannel: "newsletter", spokeChannels: [] } }))).toBeUndefined();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    store.db = failingFirestore(db, { collections: ["data_signals", "data_connections"] });
    expect(await cameFrom(article({ questionId: "q_ryebread01" }))).toBeUndefined();
    store.db = db;
    warn.mockRestore();
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "");
    expect(await cameFrom({ ...article(), cameFrom: "person" })).toBeUndefined();
  });
});
