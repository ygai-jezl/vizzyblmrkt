import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { PieceSkills } from "@/lib/types/brandSkill";

// First intros to investors follow the brand's skills (BRAND_SKILLS_WRITERS_ENABLED, Work task 86):
// they may offer or ask for a length of time written in the skill (./offeredTime.test.ts), and every
// other check stays.

vi.mock("@/lib/plans/brandAccess", () => ({ brandCanUse: async () => true }));
const pick = vi.hoisted(() => vi.fn(async (_prompt: string): Promise<string | null> => '{"pieces":[{"piece":1,"skills":[1]}]}'));
vi.mock("@/lib/agents/gemini", async (orig) => ({ ...(await orig<typeof import("@/lib/agents/gemini")>()), generateJsonWithSchema: pick }));

const { memoryFiles, writeSkill } = await import("@/lib/brandSkills/testing/skills");
const { boardWorld } = await import("@/lib/raise/pipeline/testing/world");
const { introRequest } = await import("./intro");
const { introContext } = await import("./introContext");
const { keepMessage } = await import("./messages");
const { reasonsOn } = await import("./testing/env");
const { forTenant } = await import("@/lib/tenant");
const { vizzyIntros } = await import("@/lib/audience/agentFields");

const NOW = new Date("2026-12-07T10:00:00.000Z");
let db: FakeFirestore;
let w: Awaited<ReturnType<typeof boardWorld>>;
let jo: string;

/** The founder's own way of writing to investors: a length of time to offer, numbered steps, a term, an old metric and an example. */
const OURS = ["1. Open with the clinic we met them at.", "2. Offer 6 weeks of updates before any call.", "17. Sign off with first names.", "Never mention our £2m round or the 10% we offer.", "Never say 500 clinics use us: that was a pilot.", "Example: 1,200 clinics and £85k a month."].join("\n");
const skill = (instructions = OURS, jobs: Array<"investors" | "emails"> = ["investors"]) => writeSkill(w.ctx, { name: "Investor intro", jobs, instructions }, { db, files: memoryFiles() });

const draft = async (body: string, ask: object = {}) => {
  const generate = vi.fn(async (_prompt: string) => JSON.stringify({ subject: "Acme", body }));
  const r = await introRequest(w.ctx, { personId: jo, channel: "email", ...ask }, { db, now: () => NOW, loadTenant: async () => ({ tenantName: "Acme" }) as never, granted: async () => true, limited: async () => false, generate: generate as never });
  return { status: r.status, body: r.body as { body: string; drafted: boolean; draftId?: string; skills?: PieceSkills }, prompt: generate.mock.calls[0]?.[0] ?? "" };
};

beforeEach(async () => {
  pick.mockClear().mockResolvedValue('{"pieces":[{"piece":1,"skills":[1]}]}');
  db = new FakeFirestore();
  reasonsOn(["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED", "BRAND_SKILLS_ENABLED", "BRAND_SKILLS_WRITERS_ENABLED"]);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  w = await boardWorld(db);
  jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "research", firm: "Meadow Seed Fund" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a first intro written with a brand's skill", () => {
  it("follows it, may offer a length of time the skill says to, and never tells the check who it is for", async () => {
    const id = await skill();
    const { body, prompt } = await draft("Hi Jo, could I send you 6 weeks of updates first?");
    expect(body).toMatchObject({ drafted: true, body: "Hi Jo, could I send you 6 weeks of updates first?", skills: { used: [{ skillId: id, version: 1, name: "Investor intro" }] } });
    expect(prompt).toContain("Offer 6 weeks of updates");
    // The rules that come after the skill allow no figure but the deck's, and set the ask: what the skill may change is said between them.
    for (const said of ["One kind of figure may come from the skill, and there it comes before the rule on numbers below: a length of time it tells you to offer or ask for", "What to ask for, and how to end, come from the skill where it says"]) {
      expect(prompt.indexOf(said)).toBeGreaterThan(prompt.indexOf("</brand_skills>"));
      expect(prompt.indexOf(said)).toBeLessThan(prompt.indexOf("At most one number, copied exactly"));
    }
    expect(pick.mock.calls[0]![0]).toContain("A first intro to an investor, by email.");
    expect(pick.mock.calls[0]![0]).toContain("Meadow Seed Fund");
    expect(pick.mock.calls[0]![0]).not.toMatch(/\bJo\b|jo@example/);
    expect(db.dump("brand_skill_uses")).toMatchObject([{ job: "investors", skillId: id }]);
  });

  it("refuses every other figure the skill has, and terms: the plain draft followed none, and says which skill the refused one had", async () => {
    const id = await skill();
    const refused = [
      "Hi Jo, we're raising £2m to open more clinics.",
      "Hi Jo, we're raising £2m on a valuation cap.",
      "Hi Jo, we offer 10% for it.",
      "Hi Jo, 500 clinics use it.",
      "Hi Jo, 1,200 clinics pay us £85k a month.",
      "Hi Jo, 17 clinics use it.",
      "Hi Jo, 6 clinics use it.",
      "Hi Jo, could I send you 8 weeks of updates first?",
      "Hi Jo, clinics wait 6 weeks less with us.",
      "Hi Jo - could I send you 6 weeks of updates first?",
    ];
    for (const said of refused) {
      const { body } = await draft(said);
      expect(body.drafted, said).toBe(false);
      expect(body.skills, said).toMatchObject({ used: [], stopped: [{ skillId: id, name: "Investor intro" }] });
    }
    // Kept with the plain words, so the panel still says why after a reload, and nothing says they followed it.
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))?.draft).toMatchObject({ drafted: false, skills: { used: [], stopped: [{ skillId: id }] } });
    const contact = (await forTenant(w.ctx, db).contacts.getById(jo))!;
    expect(vizzyIntros(contact, (s) => s)?.draft).not.toHaveProperty("followedSkills");
    expect(db.dump("brand_skill_uses")).toEqual([]);
  });

  it("asks an introducer for the introduction, whatever the skill asks an investor for", async () => {
    await skill("Ask for 20 minutes next week. We charge £49 a month.");
    const direct = await draft("Hi Jo, could we find 20 minutes next week?");
    expect(direct.prompt).toContain("What to ask for, and how to end, come from the skill where it says");
    expect(direct.prompt).not.toContain("what it asks them for is the introduction");
    // A price in the skill isn't one an intro may use, so the prompt never says it is.
    expect(direct.prompt).toContain("Its figures are another matter");
    expect(direct.prompt).not.toContain("its opening hours, its prices");

    const route = w.rf.byPreset["raise.route_in"]!.key;
    await forTenant(w.ctx, db).contacts.claim(jo, (c) => ({ fields: { ...c.fields, [route]: "Sam Rivera" } }) as never);
    const warm = await draft("Hi, would you introduce me to Jo?");
    expect(warm.prompt).toContain("so what it asks them for is the introduction. What the skill says to offer an investor, or to ask one for, belongs in the blurb they can forward.");
    expect(warm.prompt).not.toContain("What to ask for, and how to end, come from the skill");
  });

  it("holds a LinkedIn note to its limit, whatever the skill says", async () => {
    const mo = await w.add({ email: "mo@example.com", first: "Mo", stage: "research", firm: "Oak Fund" });
    db.seed("contacts", mo, { ...(db.raw("contacts", mo) as object), email: null, linkedin: "https://www.linkedin.com/in/mo-example" });
    await skill("Write at least 200 words.");
    const { body, prompt } = await draft(`Hi Mo. ${"We help clinics fill their day. ".repeat(20)}`, { personId: mo, channel: "linkedin", privacy: false });
    expect(prompt).toContain("The body is never more than 300 characters.");
    expect(body.body.length).toBeLessThanOrEqual(300);
  });

  it("keeps the skill on the draft for a reload, and which version on the message sent from it", async () => {
    const id = await skill();
    const { body } = await draft("Hi Jo, could I send you 6 weeks of updates first?");
    const shown = await introContext(w.ctx, jo, { db, granted: async () => true });
    expect(shown?.draft?.skills?.used).toMatchObject([{ skillId: id, name: "Investor intro" }]);
    const contact = (await forTenant(w.ctx, db).contacts.getById(jo))!;
    expect(vizzyIntros(contact, (s) => s)?.draft).toMatchObject({ followedSkills: ["Investor intro"] });

    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))?.draft).not.toHaveProperty("skills");
    expect(vizzyIntros(contact, (s) => s)?.draft).not.toHaveProperty("followedSkills");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");

    const sent = { channel: "email" as const, subject: "Acme", body: "Hi Jo, my own words.", privacyLine: null, draftId: body.draftId ?? null, docId: null, n: null, touchedBefore: false, routeIn: false };
    const kept = await keepMessage(w.ctx, jo, sent, { db, nowIso: NOW.toISOString() });
    expect(kept?.message.skills).toEqual([{ skillId: id, version: 1 }]);
  });

  it("leaves out a skill that isn't for this person, one for another job, and says when none could be checked", async () => {
    const id = await skill();
    const without = await draft("Hi Jo, could I send you our deck?", { notSkills: [id] });
    expect(without.body.skills).toBeUndefined();
    expect(without.prompt).not.toContain("6 weeks");
    expect(pick).not.toHaveBeenCalled();
    // Kept with their draft, so it stays out after a reload.
    expect((await introContext(w.ctx, jo, { db, granted: async () => true }))?.draft?.skills).toMatchObject({ used: [], not: [id] });
    pick.mockResolvedValue(null);
    expect((await draft("Hi Jo, could I send you our deck?")).body.skills).toMatchObject({ used: [], unread: true });
  });

  it("writes from the prompt it did before when none fits, and reads nothing with the switch off", async () => {
    await skill(OURS);
    pick.mockResolvedValue('{"pieces":[{"piece":1,"skills":[]}]}');
    const none = await draft("Hi Jo, could I send you our deck?");
    expect(none.body.skills).toBeUndefined();
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    pick.mockClear();
    const off = await draft("Hi Jo, could I send you our deck?");
    expect(off.prompt).toBe(none.prompt);
    expect(off.prompt).not.toMatch(/brand_skill|\[\[/);
    expect(off.body).not.toHaveProperty("skills");
    expect(pick).not.toHaveBeenCalled();
  });

  it("leaves a follow-up as it was", async () => {
    vi.stubEnv("RAISE_FOLLOWUP_DRAFTS_ENABLED", "true");
    await skill();
    await keepMessage(w.ctx, jo, { channel: "email", subject: "Acme", body: "Hi Jo, could I send you our deck?", privacyLine: null, draftId: null, docId: null, n: null, touchedBefore: false, routeIn: false }, { db, nowIso: "2026-12-01T10:00:00.000Z" });
    const { status, prompt, body } = await draft("Hi Jo, just checking you saw my note.", { followUp: true });
    expect(status).toBe(200);
    expect(prompt).not.toContain("6 weeks");
    expect(body.skills).toBeUndefined();
    expect(pick).not.toHaveBeenCalled();
  });
});
