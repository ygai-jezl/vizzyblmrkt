import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A brand's record, for the feature check when only some brands have it: no grants.
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), getTenantById: vi.fn(async () => ({ grantedFeatures: [] })) }));
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { signCanvasContext } from "@/lib/canvas/auth";
import { agentReadPublishers, publishersAgentGate } from "./agentApi";
import { writeDay } from "./days";
import { watchPublisher } from "./store";
import { dismissSuggestion, saveSuggestions } from "./pressSignals";

const member: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "usr_m", role: "member" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const req = (token?: string) => new Request("https://app.example.com/api/agent/publishers", { headers: token ? { "x-canvas-context": token } : {} });
const NOW = Date.parse("2026-12-02T12:00:00Z");

beforeEach(() => {
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("Vizzy and Publishers", () => {
  it("is gated by its switch, the signed token and the brand's access", async () => {
    expect(await publishersAgentGate(req())).toMatchObject({ ok: false, result: { status: 401 } });
    expect(await publishersAgentGate(req(signCanvasContext(member)))).toMatchObject({ ok: true, ctx: { tenantId: "ten_A" } });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    expect(await publishersAgentGate(req(signCanvasContext(member)))).toMatchObject({ ok: false, result: { status: 403, body: { error: "not_included" } } });
    vi.stubEnv("PUBLISHERS_ENABLED", "false");
    expect(await publishersAgentGate(req(signCanvasContext(member)))).toMatchObject({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
  });

  it("reads each publisher with this month's posts, those on the brand's subjects and its top subjects, never another brand's", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    const db = new FakeFirestore();
    db.seed("brand_maps", "bm_ten_A", {
      tenantId: "ten_A",
      rev: 1,
      identity: { name: "Acme Physio" },
      subjects: [
        { id: "sub_runs01", name: "Running", questions: [] },
        { id: "sub_knee01", name: "Knee pain", questions: [] },
      ],
      names: [],
    });
    const a = await watchPublisher(member, { address: "https://www.health-desk.example/running/", name: "The Health Desk" }, { db });
    await watchPublisher(other, { address: "https://theirs.example/", name: "Theirs" }, { db });
    if (!a.ok) throw new Error(a.error);
    const post = (t: string, s: string[] | null) => ({ t, ps: [a.value.id], s, u: `https://www.health-desk.example/running/${t.length}` });
    await writeDay(member, "2026-12-01", { "0000000000000001": post("Running after 50", ["sub_runs01", "sub_knee01"]), "0000000000000002": post("Naps", []) }, "2026-12-02T12:00:00.000Z", { db });
    await writeDay(member, "2026-12-02", { "0000000000000003": post("Hill sprints", ["sub_runs01"]), "0000000000000005": post("Waiting one", null) }, "2026-12-02T12:00:00.000Z", { db });
    // Last month's posts don't count this month.
    await writeDay(member, "2026-11-30", { "0000000000000004": post("Old one", ["sub_knee01"]) }, "2026-12-02T12:00:00.000Z", { db });
    const r = await agentReadPublishers(member, { db, nowMs: NOW });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      total: 1,
      month: "2026-12",
      publishers: [
        {
          name: "The Health Desk",
          address: "https://www.health-desk.example/running/",
          status: "Finding its feed",
          postsThisMonth: 4,
          sortedBySubject: 3,
          postsOnYourSubjects: 2,
          notSortedYet: 1,
          topSubjects: [
            { subject: "Running", posts: 2 },
            { subject: "Knee pain", posts: 1 },
          ],
          page: `/admin/brand-kit/publishers/${a.value.id}`,
        },
      ],
    });
    // Counts and names only: no post's words reach Vizzy.
    expect(JSON.stringify(r.body)).not.toContain("Running after 50");
    expect(JSON.stringify(r.body)).not.toContain("Waiting one");
    expect(JSON.stringify(r.body)).not.toContain("Theirs");
  });
});

describe("Vizzy and Suggested publishers", () => {
  const seed = async (db: FakeFirestore) => {
    await saveSuggestions(
      member,
      [
        { site: "physio-today.example", name: "Physio Today", address: "https://www.physio-today.example", evidence: [{ kind: "ai_answers", count: 9, text: "AI answers cite it 9 times for your monitored prompts" }], score: 9_000_000 },
        { site: "health-desk.example", name: "The Health Desk", address: "https://www.health-desk.example", evidence: [{ kind: "google", count: 7, text: "In Google's top 10 for 7 of your questions" }], score: 7_000 },
        { site: "move-better.example", name: "Move Better Blog", address: "https://www.move-better.example", evidence: [{ kind: "not_competitor", count: 1, text: "You marked it Not a competitor" }], score: 1 },
      ],
      { db },
    );
    await dismissSuggestion(member, "move-better.example", { db });
    await watchPublisher(member, { address: "https://www.health-desk.example/running/" }, { db });
    await saveSuggestions(other, [{ site: "theirs.example", name: "Theirs", address: "https://theirs.example", evidence: [{ kind: "google", count: 3, text: "x" }], score: 3_000 }], { db });
  };

  it("reads the suggestions, each with why in words, none dismissed or watched, only with the switch on", async () => {
    const db = new FakeFirestore();
    await seed(db);
    const calls = db.collectionCalls("press_signals");
    expect(await agentReadPublishers(member, { db, nowMs: NOW })).not.toHaveProperty("body.suggestions");
    // Off: not even read.
    expect(db.collectionCalls("press_signals")).toBe(calls);
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
    const r = await agentReadPublishers(member, { db, nowMs: NOW });
    expect(r.body).toMatchObject({
      suggestions: [{ site: "physio-today.example", name: "Physio Today", evidence: ["AI answers cite it 9 times for your monitored prompts"] }],
      suggestionsNote: expect.stringContaining("Vizzy can't watch or dismiss one"),
    });
    expect(JSON.stringify(r.body)).not.toContain("Theirs");
    // Reading never writes.
    const before = db.raw("press_signals", "ps_ten_A");
    await agentReadPublishers(member, { db, nowMs: NOW });
    expect(db.raw("press_signals", "ps_ten_A")).toEqual(before);
  });

  it("still answers with the publishers, and a note, when the suggestions can't be read", async () => {
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
    const db = new FakeFirestore();
    await seed(db);
    const r = await agentReadPublishers(member, { db: failingFirestore(db, { collections: ["press_signals"] }), nowMs: NOW });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 1, publishers: [{ address: "https://www.health-desk.example/running/" }], suggestionsNote: expect.stringContaining("couldn't be read just now") });
    expect(r.body).not.toHaveProperty("suggestions");
  });
});
