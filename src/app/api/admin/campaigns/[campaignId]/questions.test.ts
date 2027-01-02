import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultCampaignSettings, toCampaignSettings } from "@/lib/admin/campaignSettings";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Campaign, Question } from "@/lib/types/campaign";

// Work task 87: a sign-up question can be reworded, or asked another way, and keep the answers it has.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/i18n/launchTranslations", () => ({ queueLaunchSoftly: async () => undefined }));

const { PUT } = await import("./route");
const { POST } = await import("../route");

const OLD: Question = { question_value: "What breed?", optional: true, answer_value: null };
const PRICE = { question_value: "What would you pay for a box?", optional: true, answer_value: null, ask: "price", currency: "GBP", amounts: [1200, 800, 800] };
let db: FakeFirestore;
const stored = () => db.raw("campaigns", "biscuits")!.questions as Question[];
const read = () => toCampaignSettings({ id: "biscuits", ...db.raw("campaigns", "biscuits") } as unknown as Campaign);
const put = (questions: unknown[]) =>
  PUT(new Request("http://localhost/api/admin/campaigns/biscuits", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...read(), questions }) }), { params: Promise.resolve({ campaignId: "biscuits" }) });

beforeEach(() => {
  for (const s of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(s, "true");
  db = new FakeFirestore();
  store.db = db;
  session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" });
  db.seed("campaigns", "biscuits", { ...defaultCampaignSettings(), waitlistName: "Biscuits", questions: [OLD], createdAt: "2026-12-01T00:00:00.000Z", tenantId: "ten_A" });
});
afterEach(() => vi.unstubAllEnvs());

describe("saving the questions on a waitlist", () => {
  it("rewords one saved before ids came in, and keeps what it said", async () => {
    const [q] = read().questions;
    const res = await put([{ ...q, question_value: "What breed is your dog?" }]);
    expect(res.status).toBe(200);
    expect(stored()).toEqual([{ question_value: "What breed is your dog?", optional: true, answer_value: null, id: q!.id, was: ["What breed?"] }]);
    // What comes back is what the editor sends next: the id, and never what it used to say.
    expect((await res.json()).settings.questions).toEqual([{ question_value: "What breed is your dog?", optional: true, answer_value: null, id: q!.id }]);
  });

  it("writes a price's labels itself, each amount once and the lowest first", async () => {
    expect((await put([{ ...PRICE, answer_value: ["Whatever"] }])).status).toBe(200);
    expect(stored()[0]).toMatchObject({ ask: "price", currency: "GBP", amounts: [800, 1200], answer_value: ["£8", "£12"] });
  });

  it("says what is missing from a price, and from a question people pick several answers to", async () => {
    const why = async (q: object) => (await (await put([q])).json()).issues[0];
    expect(await why({ ...PRICE, amounts: [800, 800] })).toEqual({ path: "questions.0.amounts", message: "Add at least two prices, one per line." });
    expect(await why({ ...PRICE, currency: undefined })).toMatchObject({ path: "questions.0.amounts" });
    expect(await why({ ...PRICE, currency: "XXX" })).toMatchObject({ path: "questions.0.currency" });
    expect(await why({ ...PRICE, amounts: Array.from({ length: 11 }, (_, i) => i) })).toEqual({ path: "questions.0.amounts", message: "Ask about up to 10 prices. Take some out." });
    expect(await why({ ...OLD, ask: "several", answer_value: ["Chews"] })).toEqual({ path: "questions.0.answer_value", message: "Add at least two choices, one per line." });
    expect(await why({ ...OLD, ask: "several", answer_value: Array.from({ length: 21 }, (_, i) => `Treat ${i}`) })).toMatchObject({ message: "People can pick from up to 20 choices. Take some out." });
    expect(stored()).toEqual([OLD]);
  });

  it("keeps the kinds of question for a tab opened before they came", async () => {
    await put([PRICE, { ...OLD, question_value: "Treats?", ask: "several", answer_value: ["Chews", "Bones"] }]);
    const before = stored();
    await put(before.map(({ question_value, optional, answer_value }) => ({ question_value, optional, answer_value })));
    expect(stored()).toEqual(before);
  });

  it("with the switch off, saves as it did: no ids, no new kinds, and nothing lost from one that has them", async () => {
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "false");
    expect(read().questions).toEqual([OLD]);
    await put([OLD, PRICE]);
    expect(stored()).toEqual([OLD, { question_value: PRICE.question_value, optional: true, answer_value: ["£8", "£12"] }]);
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "true");
    await put([PRICE]);
    const before = stored();
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "false");
    await put(read().questions);
    expect(stored()).toEqual(before);
  });

  it("gives a new idea's questions their ids", async () => {
    const res = await POST(new Request("http://localhost/api/admin/campaigns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "grooming", settings: { ...defaultCampaignSettings(), waitlistName: "Grooming", questions: [OLD] } }) }));
    expect(res.status).toBe(201);
    expect((db.raw("campaigns", "grooming")!.questions as Question[])[0]!.id).toMatch(/^q_/);
  });
});
