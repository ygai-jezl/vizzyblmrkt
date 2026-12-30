import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The writers of emails follow the brand's skills (BRAND_SKILLS_WRITERS_ENABLED, Work task 86): a
// one-off email, an invite, a launch's welcome emails and a product's journey, from what a person or
// Vizzy asks for to the prompt the model gets, the line under it and what is kept.

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/plans/brandAccess", () => ({ brandCanUse: async () => true }));
vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: async () => null }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const model = vi.hoisted(() => ({
  /** Copy for one email, outside a journey for a product. */
  copy: vi.fn(async (_prompt: string): Promise<string | null> => '{"variants":[{"subject":"Hello","body":"<p>Hi</p>"}]}'),
  /** Which skills fit, by the piece's number. */
  pick: vi.fn(async (_prompt: string): Promise<string | null> => null),
}));
vi.mock("@/lib/agents/gemini", async (orig) => ({ ...(await orig<typeof import("@/lib/agents/gemini")>()), generateText: model.copy, generateJsonWithSchema: model.pick }));

const { POST: assist } = await import("@/app/api/admin/email/assist/route");
const { authorInviteWaveDraft } = await import("@/lib/canvas/kinds/inviteWave");
const { journeyCanvasKind } = await import("@/lib/canvas/kinds/journey");
const { authorLifecycleDraft } = await import("@/lib/canvas/kinds/lifecycle");
const { generateJourneyDraft } = await import("@/lib/lifecycle/adminApi");
const { readDraft } = await import("@/lib/aiDrafts/keep");
const { launchDraftId, lifecycleDraftId } = await import("@/lib/types/aiDraft");
const { waitlistJourneyId } = await import("@/lib/lifecycle/waitlist/ids");
const invites = await import("@/lib/invites/testing/fixtures");
const launches = await import("@/lib/lifecycle/waitlist/testing/fixtures");
const products = await import("@/lib/lifecycle/testing/fixtures");
const { __resetRateLimitState } = await import("@/lib/tenant/rateLimit");
const { memoryFiles, writeSkill } = await import("../testing/skills");

type Ctx = import("@/lib/tenant/types").TenantContext;
const LOOPS_OFF = { unstamped: "loops_off" } as const;
let db: FakeFirestore;
const deps = () => ({ db, files: memoryFiles() });
const vizzy = (ctx: Ctx): Ctx => ({ ...ctx, source: "agent" });

/** Turn on one skill for emails, in the brand of `ctx`. */
const skill = (ctx: Ctx, name = "Clinic tone", instructions = "Say doctor, never doc.") => writeSkill(ctx, { name, jobs: ["emails"], instructions }, deps());
/** The pieces the check was asked about, as it lists them. */
const askedAbout = () => model.pick.mock.calls.at(-1)![0].split("\n<pieces>\n")[1]!;
/** Every piece gets the first skill, or only those whose words match. */
const fits = (which: RegExp = /./) =>
  model.pick.mockImplementation(async (prompt) => {
    const pieces = prompt.split("\n<pieces>\n")[1]!.split(/^(?=\d+\. )/m).filter((p) => /^\d+\. /.test(p));
    return JSON.stringify({ pieces: pieces.map((p) => ({ piece: Number.parseInt(p, 10), skills: which.test(p) ? [1] : [] })) });
  });
const uses = () => db.dump("brand_skill_uses") as unknown as Array<{ job: string; skillId: string }>;

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  store.db = db;
  for (const name of ["BRAND_SKILLS_ENABLED", "BRAND_SKILLS_WRITERS_ENABLED", "INVITES_ENABLED", "LIFECYCLE_ENABLED", "LIFECYCLE_CHAT_AUTHORING_ENABLED", "AI_DRAFTS_KEPT_ENABLED"]) vi.stubEnv(name, "true");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  fits();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a one-off email", () => {
  const admin: Ctx = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
  const draft = async (more: object = {}) => {
    session.getAdminContext.mockResolvedValue(admin);
    const res = await assist(new Request("http://localhost/api/admin/email/assist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: "clinic", brief: "The flu clinic opens on Monday", ...more }) }));
    return { status: res.status, body: await res.json() };
  };
  beforeEach(() => db.seed("campaigns", "clinic", { tenantId: "ten_A", waitlistName: "Meadow Clinic", createdAt: "2026-12-01T00:00:00.000Z" }));

  it("follows the skill that fits its brief, says which, and leaves out one that isn't for it", async () => {
    const id = await skill(admin);
    const { body } = await draft();
    expect(askedAbout()).toContain("A one-off email to a waitlist.");
    expect(askedAbout()).toContain("The flu clinic opens on Monday");
    expect(model.copy.mock.calls[0]![0]).toContain("Say doctor, never doc.");
    expect(body.skills).toMatchObject({ used: [{ skillId: id, version: 1, name: "Clinic tone", useId: expect.stringMatching(/^bsu_/) }], unread: false });
    expect(uses()).toMatchObject([{ job: "emails", skillId: id }]);

    const without = await draft({ notSkills: [id] });
    expect(without.body.skills).toBeUndefined();
    expect(model.copy.mock.calls.at(-1)![0]).not.toContain("Say doctor");
    expect(model.pick).toHaveBeenCalledTimes(1);
  });

  it("says it was written without them when they can't be checked, and nothing under a templated draft", async () => {
    await skill(admin);
    model.pick.mockResolvedValue(null);
    expect((await draft()).body.skills).toMatchObject({ used: [], unread: true });
    fits();
    model.copy.mockResolvedValueOnce(null);
    expect((await draft()).body).toMatchObject({ source: "fallback" });
    expect(uses()).toEqual([]);
  });

  it("reads and says nothing with the switch off, and writes from the prompt it did when none fits", async () => {
    await skill(admin);
    fits(/^$/);
    expect((await draft()).body.skills).toBeUndefined();
    const none = model.copy.mock.calls.at(-1)![0];
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    model.pick.mockClear();
    expect((await draft()).body.skills).toBeUndefined();
    expect(model.copy.mock.calls.at(-1)![0]).toBe(none);
    expect(none).not.toMatch(/brand_skill|\[\[/);
    expect(model.pick).not.toHaveBeenCalled();
  });

  it("is told apart from an email of the welcome journey, which other skills may be for", async () => {
    await skill(admin);
    await draft({ inJourney: true });
    expect(askedAbout()).toContain("One email in a waitlist's welcome journey.");
    expect(askedAbout()).not.toContain("one-off");
  });

  it("refuses anything but a list of skills to leave out", async () => {
    expect((await draft({ notSkills: "x" })).status).toBe(400);
  });
});

describe("an invite wave", () => {
  const author = (input: object = {}) => authorInviteWaveDraft({ ctx: vizzy(invites.ctx), input: { scope: { campaignId: "beta" }, ...input }, made: LOOPS_OFF, brief: "Keep it short" }, { db });

  it("follows the skill, and Vizzy hears which from the reply", async () => {
    invites.seedLaunch(db);
    invites.seedSignup(db, "s1");
    invites.seedConnection(db);
    await skill(invites.ctx);
    const r = await author();
    if (!r.ok) throw new Error(r.error);
    expect(askedAbout()).toMatch(/An email inviting people on a waitlist into .+, which is ready\./);
    expect(model.copy.mock.calls[0]![0]).toContain("Say doctor, never doc.");
    expect(r.summary).toMatch(/Send invites on its Invites page\. It follows the brand's skill "Clinic tone"\.$/);

    // Words Vizzy wrote itself went through no writer, so nothing says a skill shaped them.
    model.pick.mockClear();
    const own = await author({ scope: { campaignId: "beta", waveId: r.id }, subject: "You're in", body: "Hi {{first_name}}" });
    expect(own.ok && own.summary).toMatch(/Invites page\.$/);
    expect(model.pick).not.toHaveBeenCalled();

    // A wave that can't be saved leaves no use behind.
    const before = uses().length;
    expect(await author({ scope: { campaignId: "beta", waveId: "gone" } })).toMatchObject({ ok: false, status: 404 });
    expect(uses()).toHaveLength(before);
  });
});

describe("a launch's welcome emails", () => {
  const graph = {
    nodes: [
      { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
      { id: "e1", type: "email", position: { x: 0, y: 100 }, data: { label: "Welcome" } },
      { id: "e2", type: "email", position: { x: 0, y: 200 }, data: { label: "Reminder to book" } },
      { id: "e3", type: "email", position: { x: 0, y: 300 }, data: { label: "Ours", subject: "Our own", body: "Hi {{first_name}}, a person wrote this." } },
    ],
    edges: [
      { id: "a", source: "trigger", target: "e1", sourceHandle: null },
      { id: "b", source: "e1", target: "e2", sourceHandle: null },
      { id: "c", source: "e2", target: "e3", sourceHandle: null },
    ],
  };
  const author = () => journeyCanvasKind.authorDraft({ ctx: vizzy(launches.ctx), input: { scope: { campaignId: launches.CAMPAIGN_ID }, graph }, made: LOOPS_OFF, brief: "Warm" });

  it("are checked in one go, each follows only its own, and the kept draft says which", async () => {
    launches.seedLaunch(db);
    const id = await skill(launches.ctx, "Booking reminder", "Say the day first.");
    fits(/Reminder to book/);
    const r = await author();
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(model.pick).toHaveBeenCalledTimes(1);
    // The one a person wrote isn't asked about, or written again.
    expect(askedAbout().match(/^\d+\. /gm)).toHaveLength(2);
    expect(askedAbout()).toContain("Email 2 of 3 in a waitlist's welcome journey.");
    const prompts = model.copy.mock.calls.map(([p]) => p);
    expect(prompts.map((p) => p.includes("Say the day first."))).toEqual([false, true]);
    expect(uses()).toHaveLength(1);
    expect(r.summary).toContain('Skills followed: "Booking reminder" in 1 of 3 emails.');
    const kept = await readDraft(launches.ctx, launchDraftId(`journey_${launches.CAMPAIGN_ID}`), { db });
    expect(kept?.original.skills).toEqual([{ skillId: id, version: 1, emails: ["email:e2"] }]);
    expect(kept?.original.parts.some((p) => p.key.startsWith("email:e2:"))).toBe(true);
  });

  it("leave no use behind when the journey can't be saved", async () => {
    launches.seedLaunch(db);
    await skill(launches.ctx);
    vi.stubEnv("WAITLIST_LEGACY_EDITOR", "retired");
    expect(await author()).toMatchObject({ ok: false, status: 409 });
    expect(model.pick).toHaveBeenCalled();
    expect(uses()).toEqual([]);
  });

  it("keep the same record once the launch moved to the journey engine", async () => {
    launches.seedLaunch(db, { waitlistEngine: "lifecycle" });
    await skill(launches.ctx);
    fits(/Reminder to book/);
    const r = await author();
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.summary).toContain('"Clinic tone" in 1 of 3 emails');
    const { original } = (await readDraft(launches.ctx, lifecycleDraftId(waitlistJourneyId(launches.CAMPAIGN_ID)), { db }))!;
    const [email] = original.skills![0]!.emails;
    // Its key starts the keys of that email's own parts, so what changed in it can be read later.
    expect(original.parts.filter((p) => p.key.startsWith(`${email}:`)).length).toBeGreaterThan(0);
  });
});

describe("a product's journey", () => {
  const written: string[] = [];
  const generate = async (prompt: string) => {
    written.push(prompt);
    return JSON.stringify({ subject: "Hi {{user.first_name|there}}", previewText: "Quick note", body: "<p>Hello {{user.first_name|there}}</p>" });
  };
  beforeEach(() => {
    written.length = 0;
    products.seedWorld(db);
    vi.stubEnv("LIFECYCLE_MODE_CEILING", "live");
  });

  it("checks all of its emails in one call, gives each only its own, and keeps one use for each skill", async () => {
    const { journey } = await products.publishOnboarding(db);
    const id = await skill(products.ctx, "Reminder", "Say the day first.");
    fits(/nudge/i);
    const r = await generateJourneyDraft(products.ctx, journey.id, { brief: "Shorter" }, { db, generate });
    expect(r.status).toBe(200);
    expect(model.pick).toHaveBeenCalledTimes(1);
    const asked = askedAbout().split(/^(?=\d+\. )/m).filter((p) => /^\d+\. /.test(p));
    const nudges = asked.filter((p) => /nudge/i.test(p)).length;
    expect(asked).toHaveLength(written.length);
    expect(nudges).toBeGreaterThan(0);
    expect(nudges).toBeLessThan(asked.length);
    expect(written.filter((p) => p.includes("Say the day first."))).toHaveLength(nudges);
    const { skills } = r.body as { skills: { of: number; used: Array<{ emails: string[] }> } };
    expect(skills).toMatchObject({ of: asked.length, unread: false, unreadIn: 0, used: [{ skillId: id, name: "Reminder" }] });
    expect(skills.used[0]!.emails).toHaveLength(nudges);
    expect(uses()).toMatchObject([{ job: "emails", skillId: id }]);
    const kept = (await readDraft(products.ctx, lifecycleDraftId(journey.id), { db }))!.original;
    expect(kept.skills).toEqual([{ skillId: id, version: 1, emails: skills.used[0]!.emails.map((e) => `email:${e}`) }]);
    for (const email of kept.skills![0]!.emails) expect(kept.parts.some((p) => p.key.startsWith(`${email}:`)), email).toBe(true);

    // "Not for this" on the editor: the next one it writes is without it.
    const without = await generateJourneyDraft(products.ctx, journey.id, { brief: "Shorter", notSkills: [id] }, { db, generate });
    expect(without.body).not.toHaveProperty("skills");
  });

  it("says nothing of an email that kept the template's words", async () => {
    const { journey } = await products.publishOnboarding(db);
    await skill(products.ctx);
    const r = await generateJourneyDraft(products.ctx, journey.id, { brief: "" }, { db, generate: async () => null });
    expect(r.body).not.toHaveProperty("skills");
    expect(uses()).toEqual([]);
  });

  it("drafted by Vizzy says which skill its emails follow, and when they couldn't be checked", async () => {
    await skill(products.ctx);
    const author = () => authorLifecycleDraft({ ctx: vizzy(products.ctx), input: { scope: { connectionId: products.CONNECTION_ID }, mode: "template" }, made: LOOPS_OFF, brief: "Warm" }, { db, generate });
    const r = await author();
    expect(r.ok && r.summary).toMatch(/Skills followed: "Clinic tone" in 9 of 9 emails\.$/);
    model.pick.mockResolvedValue(null);
    const unread = await author();
    expect(unread.ok && unread.summary).toMatch(/The brand's skills couldn't be checked this time, so they were written without them\.$/);
  });

  it("reads nothing and writes from the same prompts with the switch off", async () => {
    const { journey } = await products.publishOnboarding(db);
    await skill(products.ctx);
    fits(/^$/);
    await generateJourneyDraft(products.ctx, journey.id, { brief: "Shorter" }, { db, generate });
    const none = [...written].sort();
    written.length = 0;
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    model.pick.mockClear();
    const r = await generateJourneyDraft(products.ctx, journey.id, { brief: "Shorter" }, { db, generate });
    expect([...written].sort()).toEqual(none);
    expect(r.body).not.toHaveProperty("skills");
    expect(model.pick).not.toHaveBeenCalled();
  });
});
