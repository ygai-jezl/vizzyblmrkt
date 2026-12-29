import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapDocId } from "@/lib/types/brandMap";

// Drafting an email for a launch, from the stored launch to the prompt the model gets (Work task
// 87): the people on the brand map until a person picks, never the developers nobody chose.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: async () => "Warm and plain" }));
const model = vi.hoisted(() => ({ generateText: vi.fn(async (_prompt: string, _opts?: unknown) => '{"variants":[{"subject":"Hello","body":"<p>Hi</p>"}]}') }));
vi.mock("@/lib/agents/gemini", async (orig) => ({ ...(await orig<typeof import("@/lib/agents/gemini")>()), generateText: model.generateText }));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const OLD = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };
let db: FakeFirestore;
const launch = (strategy: object) => db.seed("campaigns", "biscuits", { tenantId: "ten_A", waitlistName: "Vegan dog biscuits", strategy, createdAt: "2026-12-01T00:00:00.000Z" });
const post = (campaignId = "biscuits") =>
  POST(new Request("http://localhost/api/admin/email/assist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId, brief: "Say hello", variantCount: 1 }) }));
const prompt = async () => {
  const res = await post();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ source: "agent3", variants: [{ subject: "Hello" }] });
  return model.generateText.mock.calls.at(-1)![0];
};

beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue(admin);
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/email/assist", () => {
  it("writes for the people on the brand map, in the brand's voice, until a person picks", async () => {
    launch(OLD);
    db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, names: [{ id: "n_owners01", name: "Dog owners", kind: "audience" }] });
    const own = await prompt();
    expect(own).toContain("<audience>\nDog owners\n</audience>");
    expect(own).toContain("<brand_voice>\nWarm and plain\n</brand_voice>");
    expect(own).not.toMatch(/developer|DEVELOPERS|TECHNICAL/);
    launch({ ...OLD, chosen: ["audience", "tone"] });
    const picked = await prompt();
    expect(picked).toContain("Target audience: developers and technical founders\nTone: one developer to another");
    expect(picked).not.toContain("Dog owners");
  });

  it("says nothing about who it's for when the brand hasn't, and never uses another brand's words", async () => {
    launch(OLD);
    db.seed("brand_maps", brandMapDocId("ten_B"), { tenantId: "ten_B", rev: 1, names: [{ id: "n_advisers", name: "Tax advisers", kind: "audience" }] });
    const nothing = await prompt();
    expect(nothing).not.toMatch(/developer|DEVELOPERS|TECHNICAL|Tax advisers|<audience>|Target audience/);
  });

  it("is for people signed in, and for their own brand's launches", async () => {
    launch(OLD);
    expect((await post("someone-elses")).status).toBe(404);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post()).status).toBe(401);
    expect(model.generateText).not.toHaveBeenCalled();
  });
});
