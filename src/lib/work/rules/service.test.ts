import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeWorkRule } from "@/lib/tenant";
import { mergeLaneState, readBrandPointers } from "@/lib/tenant/loops";
import type { TenantContext } from "@/lib/tenant/types";
import { LUMEN_US, NINA, SAM } from "../testing/fixtures";
import { agentScope } from "../testing/keys";
import { FERNHILL, makeWorld, PEOPLE, PRIYA, ROSA, T0, type World } from "../testing/world";
import { workRuleId } from "./ids";
import { checkOffer, dropRule, editRule, keepRule, keptRule, keptRules, markInRepo, offerRule, pauseRules, rulesView, rulesWaiting, undoRule, type RuleRow } from "./service";
import type { WorkRule } from "./types";

// Rules for a brand's coding agents (Work task 68): who may do what, what each change leaves, and
// what an agent's offer finds. Made up Fernhill Plants (Priya an admin, Rosa a member) and Lumen.
const PLAIN = "Write plans on a page, and save the page's link in Work.";
const ACTS = "Once the checks pass, push the branch and merge it.";
const ASKS = "Your coding agents would stop asking before they push. Work's steps still tell them never to merge, so this rule doesn't change that.";

let w: World;
beforeEach(() => {
  w = makeWorld();
});

const seed = async (person: TenantContext, words: string, over: Partial<WorkRule> = {}, acts = false): Promise<string> => {
  const id = workRuleId(person.tenantId, words);
  await changeWorkRule(
    person,
    id,
    () => ({
      result: null,
      rule: { words, acts, saidActs: acts, state: "suggested", from: "agent", keyId: null, sessions: [], seen: null, again: null, offeredAt: T0, edited: null, kept: null, dropped: null, repo: null, updatedAt: T0, ...over },
    }),
    w.dbOf(person.region),
  );
  return id;
};
const row = (r: { ok: boolean; value?: { rule: RuleRow } }): RuleRow => {
  if (!r.ok || !r.value) throw new Error(JSON.stringify(r));
  return r.value.rule;
};
const stored = (id: string, region: "us" | "eu" = "eu") => w.dbOf(region).raw("work_rules", id) as unknown as WorkRule;

describe("keeping a rule", () => {
  it("keeps a plain one for an admin, and says who did", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    w.at("2026-11-21T09:00:00.000Z");
    const kept = row(await keepRule(await w.scope(PEOPLE.priya), id, { rev: T0, confirm: false }, w.deps));
    expect(kept).toMatchObject({ id, words: PLAIN, state: "kept", asks: null });
    expect(kept.about).toMatch(/^Kept on 21 Nov by you\. Offered by /i);
    expect(stored(id)).toMatchObject({ state: "kept", kept: { by: PRIYA, at: "2026-11-21T09:00:00.000Z" }, updatedAt: "2026-11-21T09:00:00.000Z" });
    expect((await keptRules(await w.scope(PEOPLE.priya), w.deps)).map((r) => r.id)).toEqual([id]);
  });

  it("refuses a member and a coding agent, and an owner of the organisation may", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    expect(await keepRule(await w.scope(PEOPLE.rosa), id, { rev: T0, confirm: true }, w.deps)).toMatchObject({ ok: false, status: 403, error: "rule_admins" });
    expect(await keepRule(await agentScope(w, PEOPLE.priya), id, { rev: T0, confirm: true }, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    expect(stored(id).state).toBe("suggested");
    const lumen = await seed(PEOPLE.nina, PLAIN);
    expect((await keepRule(await w.scope({ ...PEOPLE.nina, role: "member" }), lumen, { rev: T0, confirm: false }, w.deps)).ok).toBe(true);
  });

  it("asks first for one that lets agents act, naming what they would stop asking about", async () => {
    const id = await seed(PEOPLE.priya, ACTS, {}, true);
    const scope = await w.scope(PEOPLE.priya);
    const first = await keepRule(scope, id, { rev: T0, confirm: false }, w.deps);
    expect(first).toMatchObject({ ok: false, status: 409, error: "rule_confirm", message: ASKS });
    expect(stored(id)).toMatchObject({ state: "suggested", updatedAt: T0 });
    expect(row(await keepRule(scope, id, { rev: T0, confirm: true }, w.deps)).state).toBe("kept");
  });

  it("keeps nothing when the rule changed since the page showed it, so two people at once can't both decide", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    const scope = await w.scope(PEOPLE.priya);
    const both = await Promise.all([keepRule(scope, id, { rev: T0, confirm: false }, w.deps), dropRule(scope, id, { rev: T0 }, w.deps)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ status: 409, error: "rule_changed" });
  });

  it("keeps 20 at most", async () => {
    for (let i = 0; i < 20; i++) await seed(PEOPLE.priya, `Rule number ${i + 1} of the house.`, { state: "kept", kept: { by: PRIYA, at: T0 } });
    const id = await seed(PEOPLE.priya, PLAIN);
    const scope = await w.scope(PEOPLE.priya);
    expect(await keepRule(scope, id, { rev: T0, confirm: false }, w.deps)).toMatchObject({ ok: false, error: "rules_full" });
    const other = workRuleId(FERNHILL, "Rule number 1 of the house.");
    row(await dropRule(scope, other, { rev: T0 }, w.deps));
    expect((await keepRule(scope, id, { rev: T0, confirm: false }, w.deps)).ok).toBe(true);
    // The dropped one can't come back over the 20.
    expect(await undoRule(scope, other, { rev: stored(other).updatedAt }, w.deps)).toMatchObject({ ok: false, error: "rules_full" });
  });

  it("never finds another brand's rule", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    expect(await keepRule(await w.scope(PEOPLE.leo), id, { rev: T0, confirm: false }, w.deps)).toMatchObject({ ok: false, status: 404, error: "rule_missing" });
    expect(stored(id)).toMatchObject({ tenantId: FERNHILL, state: "suggested" });
  });
});

describe("editing a rule", () => {
  it("changes the words of a waiting one and leaves it waiting", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    const next = row(await editRule(await w.scope(PEOPLE.priya), id, { rev: T0, words: "  Write every plan on a page.  ", confirm: false }, w.deps));
    expect(next).toMatchObject({ id, words: "Write every plan on a page.", state: "suggested", asks: null });
    expect(stored(id)).toMatchObject({ edited: { by: PRIYA } });
    // Two changes in one millisecond still tell apart.
    expect(next.rev > T0).toBe(true);
  });

  it("checks new words as it checks an offer, and refuses them when the team can't be read", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    const scope = await w.scope(PEOPLE.priya);
    const to = (words: string, deps = w.deps) => editRule(scope, id, { rev: T0, words, confirm: false }, deps);
    expect(await to("")).toMatchObject({ error: "rule_shape" });
    expect(await to("One line.\nTwo lines.")).toMatchObject({ error: "rule_shape" });
    expect(await to("Read https://example.com/guide first.")).toMatchObject({ error: "rule_contact" });
    expect(await to("Ask Rosa before you merge.", { ...w.deps, lookup: async (uids) => uids.map((uid) => ({ uid, displayName: uid === ROSA ? "Rosa Vale" : "Priya Shah" })) })).toMatchObject({ status: 400, error: "rule_name" });
    expect(await to("Ask an owner before you merge.", { ...w.deps, lookup: async () => Promise.reject(new Error("down")) })).toMatchObject({ status: 409, error: "rule_names_unread" });
    expect(stored(id).words).toBe(PLAIN);
  });

  it("knows the brand's first admin and its business's owners by name, though neither has a row on its team", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    const scope = await w.scope(PEOPLE.priya);
    const named: string[][] = [];
    const deps = { ...w.deps, lookup: async (uids: string[]) => (named.push(uids), uids.map((uid) => ({ uid, displayName: uid === NINA ? "Nina Okoro" : "Priya Shah" }))) };
    // Nina set the brand up (its ownerId) and has no row on Fernhill's team.
    expect(await editRule(scope, id, { rev: T0, words: "Ask Nina before you change the prices.", confirm: false }, deps)).toMatchObject({ status: 400, error: "rule_name" });
    expect(named[0]).toEqual([PRIYA, NINA, ROSA]);
    w.control.seed("organisations", scope.organisationId, { ...w.control.raw("organisations", scope.organisationId), ownerIds: [SAM] });
    const owners = { ...deps, lookup: async (uids: string[]) => uids.map((uid) => ({ uid, displayName: uid === SAM ? "Sam Adeyemi" : "Priya Shah" })) };
    expect(await editRule(scope, id, { rev: T0, words: "Ask Sam before you change the prices.", confirm: false }, owners)).toMatchObject({ error: "rule_name" });
    expect(stored(id).words).toBe(PLAIN);
  });

  it("asks again when a kept rule's new words let agents act, and doesn't for a waiting one", async () => {
    const kept = await seed(PEOPLE.priya, PLAIN, { state: "kept", kept: { by: PRIYA, at: T0 } });
    const scope = await w.scope(PEOPLE.priya);
    expect(await editRule(scope, kept, { rev: T0, words: ACTS, confirm: false }, w.deps)).toMatchObject({ error: "rule_confirm" });
    expect(stored(kept)).toMatchObject({ words: PLAIN, acts: false });
    expect(row(await editRule(scope, kept, { rev: T0, words: ACTS, confirm: true }, w.deps))).toMatchObject({ state: "kept", asks: ASKS });
    const waiting = await seed(PEOPLE.priya, "Name branches after the task.");
    expect(row(await editRule(scope, waiting, { rev: T0, words: "Deploy to staging after each merge.", confirm: false }, w.deps))).toMatchObject({ state: "suggested", asks: "Work's steps tell your coding agents never to deploy, so this rule doesn't change that." });
  });

  it("refuses words another rule has", async () => {
    await seed(PEOPLE.priya, "Name branches after the task.");
    const id = await seed(PEOPLE.priya, PLAIN);
    expect(await editRule(await w.scope(PEOPLE.priya), id, { rev: T0, words: "name branches after the task", confirm: false }, w.deps)).toMatchObject({ status: 409, error: "rule_same" });
  });

  it("refuses a member before it reads the team", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    const deps = { ...w.deps, lookup: async () => Promise.reject(new Error("must not be read")) };
    expect(await editRule(await w.scope(PEOPLE.rosa), id, { rev: T0, words: "New words.", confirm: false }, deps)).toMatchObject({ error: "rule_admins" });
  });
});

describe("dropping a rule, and Undo", () => {
  it("puts back what was dropped: a kept one kept, a waiting one waiting", async () => {
    const scope = await w.scope(PEOPLE.priya);
    const kept = await seed(PEOPLE.priya, ACTS, { state: "kept", kept: { by: ROSA, at: T0 } }, true);
    const waiting = await seed(PEOPLE.priya, PLAIN);
    const a = row(await dropRule(scope, kept, { rev: T0 }, w.deps));
    const b = row(await dropRule(scope, waiting, { rev: T0 }, w.deps));
    expect([a.state, b.state]).toEqual(["dropped", "dropped"]);
    expect(await rulesView(scope, w.deps)).toMatchObject({ suggested: [], kept: [], unread: false });
    expect(row(await undoRule(scope, kept, { rev: a.rev }, w.deps)).state).toBe("kept");
    expect(stored(kept)).toMatchObject({ kept: { by: ROSA, at: T0 }, dropped: null });
    expect(row(await undoRule(scope, waiting, { rev: b.rev }, w.deps)).state).toBe("suggested");
    expect(await undoRule(scope, waiting, { rev: stored(waiting).updatedAt }, w.deps)).toMatchObject({ error: "rule_changed" });
  });
});

describe("what a coding agent offers", () => {
  it("waits for a person, with the chat it came from and who offered it", async () => {
    const session = `ws_${"a".repeat(20)}`;
    const agent = await agentScope(w, PEOPLE.nina, { session });
    expect(await checkOffer(agent, PLAIN, w.deps)).toMatchObject({ ok: true, value: { has: null } });
    expect(await offerRule(agent, { words: PLAIN, acts: false }, w.deps)).toEqual({ offered: "suggested", acts: false });
    const id = workRuleId(LUMEN_US, PLAIN);
    expect(stored(id, "us")).toMatchObject({ state: "suggested", from: "agent", sessions: [session], kept: null, acts: false });
    expect(await rulesWaiting(PEOPLE.nina, w.us)).toBe(1);
    expect(await keptRules(agent, w.deps)).toEqual([]);
    expect(await checkOffer(agent, PLAIN.toUpperCase(), w.deps)).toMatchObject({ value: { has: "waiting" } });
  });

  it("carries the label on the agent's word alone, whatever asking words the rule holds, so keeping it asks", async () => {
    const agent = await agentScope(w, PEOPLE.nina);
    const words = "Ask about the copy, and handle the rest.";
    expect(await offerRule(agent, { words, acts: true }, w.deps)).toMatchObject({ acts: true });
    const id = workRuleId(LUMEN_US, words);
    expect(await keepRule(await w.scope(PEOPLE.nina), id, { rev: stored(id, "us").updatedAt, confirm: false }, w.deps)).toMatchObject({ error: "rule_confirm" });
  });

  it("is refused with a character no one can see, whoever writes it", async () => {
    const hidden = "Write plans on a page.\u200B\u200D";
    expect(await checkOffer(await agentScope(w, PEOPLE.nina), hidden, w.deps)).toMatchObject({ ok: false, status: 400, error: "rule_hidden" });
    const id = await seed(PEOPLE.priya, PLAIN);
    expect(await editRule(await w.scope(PEOPLE.priya), id, { rev: T0, words: hidden, confirm: false }, w.deps)).toMatchObject({ error: "rule_hidden" });
  });

  it("carries the label when the agent says so or the words do", async () => {
    const agent = await agentScope(w, PEOPLE.nina);
    expect(await offerRule(agent, { words: ACTS, acts: false }, w.deps)).toMatchObject({ acts: true });
    expect(await offerRule(agent, { words: "Prüfe alles und veröffentliche es selbst.", acts: true }, w.deps)).toMatchObject({ acts: true });
  });

  it("says what the brand has already: by the words now, the words first offered, and after a drop", async () => {
    const scope = await w.scope(PEOPLE.nina);
    const agent = await agentScope(w, PEOPLE.nina);
    await offerRule(agent, { words: PLAIN, acts: false }, w.deps);
    const id = workRuleId(LUMEN_US, PLAIN);
    const edited = row(await editRule(scope, id, { rev: stored(id, "us").updatedAt, words: "Every plan goes on a page.", confirm: false }, w.deps));
    const has = async (words: string) => {
      const r = await checkOffer(agent, words, w.deps);
      return r.ok ? r.value.has : r.error;
    };
    expect([await has(PLAIN), await has("Every plan goes on a page")]).toEqual(["waiting", "waiting"]);
    const kept = row(await keepRule(scope, id, { rev: edited.rev, confirm: false }, w.deps));
    expect([await has(PLAIN), await has("Every plan goes on a page")]).toEqual(["kept", "kept"]);
    // Offered in its first words again, it answers with the words a person left it in.
    expect(await checkOffer(agent, PLAIN, w.deps)).toMatchObject({ value: { has: "kept", now: "Every plan goes on a page." } });
    expect(await offerRule(agent, { words: PLAIN, acts: false }, w.deps)).toMatchObject({ offered: "kept", now: "Every plan goes on a page." });
    row(await dropRule(scope, id, { rev: kept.rev }, w.deps));
    expect([await has(PLAIN), await has("Every plan goes on a page")]).toEqual(["dropped", "dropped"]);
    // Offering anyway changes nothing.
    expect(await offerRule(agent, { words: PLAIN, acts: false }, w.deps)).toMatchObject({ offered: "dropped" });
    expect(stored(id, "us").state).toBe("dropped");
  });

  it("stops at 20 waiting, and refuses words a rule can't have", async () => {
    const agent = await agentScope(w, PEOPLE.nina);
    for (let i = 0; i < 20; i++) await seed(PEOPLE.nina, `Rule number ${i + 1} of the house.`);
    expect(await checkOffer(agent, PLAIN, w.deps)).toMatchObject({ value: { has: "full" } });
    expect(await checkOffer(agent, "Write to sam@lumen.example first.", w.deps)).toMatchObject({ ok: false, error: "rule_contact" });
  });
});

describe("what the card reads", () => {
  it("lists what waits and what's kept, for everyone in the brand, and says who may decide", async () => {
    await seed(PEOPLE.nina, PLAIN);
    await seed(PEOPLE.nina, ACTS, { state: "kept", kept: { by: NINA, at: T0 } }, true);
    const mine = await rulesView(await w.scope(PEOPLE.nina), w.deps);
    expect(mine).toMatchObject({ decides: true, unread: false, suggested: [{ words: PLAIN, asks: null }], kept: [{ words: ACTS, asks: ASKS }] });
    w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
    expect(await rulesView(await w.scope(PEOPLE.sam), w.deps)).toMatchObject({ decides: false, suggested: [{ words: PLAIN }] });
    expect(await rulesView(await w.scope(PEOPLE.priya), w.deps)).toMatchObject({ suggested: [], kept: [] });
  });

  it("says it couldn't read, never that there are none", async () => {
    const scope = await w.scope(PEOPLE.nina);
    const down = { ...w.deps, regionDb: () => { throw new Error("down"); } };
    expect(await rulesView(scope, down)).toEqual({ suggested: [], kept: [], decides: true, unread: true, learned: null });
  });
});

describe("while rules are learned from recorded chats too", () => {
  const DAY = 86_400_000;
  const ago = (days: number) => new Date(Date.parse(T0) - days * DAY).toISOString();
  const lane = (sessionRules: Record<string, unknown>) => mergeLaneState(PEOPLE.priya, { sessionRules }, w.dbOf("eu"));
  /** A kept rule, last counted `counted` days ago with nobody saying it for the 29 days before. */
  const held = (counted = 1) => seed(PEOPLE.priya, PLAIN, { from: "learner", state: "kept", kept: { by: PRIYA, at: ago(30) }, seen: { chats: 3, of: 9, people: 2 }, again: { chats: 0, of: 5, whole: true, at: ago(counted), clear: ago(counted + 29) } });
  beforeEach(() => {
    for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED", "LOOPS_ENABLED", "WORK_SESSION_LEARNING_ENABLED"]) vi.stubEnv(s, "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("says what the newest read came to, and offers the repo for a rule that held", async () => {
    const id = await held();
    await lane({ triedAt: ago(1), at: ago(1), countedAt: ago(1), chats: 9, unread: 2 });
    const scope = await w.scope(PEOPLE.priya);
    const seen = await rulesView(scope, w.deps);
    expect(seen.learned).toMatchObject({ paused: false, read: expect.stringMatching(/^Read 9 chats on .+\. 2 more had no messages Work could read, so they taught nothing\.$/) });
    expect(seen.kept).toMatchObject([{ id, toRepo: true, about: expect.stringContaining("Learned from your coding sessions. Said again in 0 of 5 chats since.") }]);
  });

  it("offers nothing and says no count once the last one is over 4 weeks old", async () => {
    await held(29);
    const [rule] = (await rulesView(await w.scope(PEOPLE.priya), w.deps)).kept;
    expect(rule).toMatchObject({ toRepo: false });
    expect(rule!.about).not.toContain("Said again");
  });

  it("shows none of it with the switch off", async () => {
    vi.stubEnv("WORK_SESSION_LEARNING_ENABLED", "");
    const id = await held();
    await lane({ triedAt: ago(1), at: ago(1), countedAt: ago(1), chats: 9 });
    const seen = await rulesView(await w.scope(PEOPLE.priya), w.deps);
    expect(seen.learned).toBeNull();
    expect(await keptRule(await w.scope(PEOPLE.priya), id, w.deps)).toEqual({ words: PLAIN, held: false });
    expect(seen.kept[0]).toMatchObject({ toRepo: false, about: expect.not.stringContaining("Said again") });
  });

  it("sends a rule in the repo to no agent, never takes it as new, and Undo keeps it here again", async () => {
    const id = await held();
    const scope = await w.scope(PEOPLE.priya);
    expect(await keptRule(scope, id, w.deps)).toEqual({ words: PLAIN, held: true });
    const moved = row(await markInRepo(scope, id, { rev: T0 }, w.deps));
    expect(moved.state).toBe("in_repo");
    expect(stored(id)).toMatchObject({ state: "in_repo", repo: { by: PRIYA }, kept: { by: PRIYA, at: ago(30) } });
    expect(await keptRules(scope, w.deps)).toEqual([]);
    expect(await keptRule(scope, id, w.deps)).toBeNull();
    expect(await rulesView(scope, w.deps)).toMatchObject({ suggested: [], kept: [] });
    expect(await checkOffer(await agentScope(w, PEOPLE.priya), PLAIN, w.deps)).toMatchObject({ value: { has: "in_repo" } });
    expect(row(await undoRule(scope, id, { rev: moved.rev }, w.deps)).state).toBe("kept");
    expect(stored(id)).toMatchObject({ repo: null, kept: { by: PRIYA, at: ago(30) } });
  });

  it("marks only a kept rule, for those who may", async () => {
    const id = await seed(PEOPLE.priya, PLAIN);
    expect(await markInRepo(await w.scope(PEOPLE.priya), id, { rev: T0 }, w.deps)).toMatchObject({ error: "rule_changed" });
    expect(await markInRepo(await w.scope(PEOPLE.rosa), id, { rev: T0 }, w.deps)).toMatchObject({ error: "rule_admins" });
  });

  it("finds none of another brand's, whoever asks", async () => {
    // Both brands in one database, so only the brand on the rule keeps them apart.
    w = makeWorld(T0, { oneDb: true });
    const id = await held();
    const other = await w.scope(PEOPLE.nina);
    expect(await keptRule(other, id, w.deps)).toBeNull();
    expect(await markInRepo(other, id, { rev: T0 }, w.deps)).toMatchObject({ status: 404, error: "rule_missing" });
    expect(await undoRule(other, id, { rev: T0 }, w.deps)).toMatchObject({ status: 404, error: "rule_missing" });
    expect(await keptRule(await w.scope(PEOPLE.priya), id, w.deps)).toMatchObject({ words: PLAIN });
  });

  it("starts the count again when a kept rule gets new words", async () => {
    const id = await held();
    const next = row(await editRule(await w.scope(PEOPLE.priya), id, { rev: T0, words: "Run the tests before you say you're done.", confirm: false }, w.deps));
    expect(next).toMatchObject({ state: "kept", toRepo: false, about: expect.not.stringContaining("Said again") });
    expect(stored(id).again).toBeNull();
  });

  it("pauses for an admin and leaves kept rules in use, and no member or agent may", async () => {
    const id = await seed(PEOPLE.priya, ACTS, { state: "kept", kept: { by: PRIYA, at: ago(3) } });
    const scope = await w.scope(PEOPLE.priya);
    expect(await pauseRules(scope, true, w.deps)).toMatchObject({ ok: true, value: { paused: true } });
    expect((await readBrandPointers(PEOPLE.priya, w.eu)).pause).toEqual({ session_rules: { at: T0 } });
    expect(await rulesView(scope, w.deps)).toMatchObject({ learned: { paused: true }, kept: [{ id }] });
    expect((await keptRules(scope, w.deps)).map((r) => r.id)).toEqual([id]);
    expect(await pauseRules(await w.scope(PEOPLE.rosa), false, w.deps)).toMatchObject({ status: 403, error: "rules_pause_admins" });
    expect(await pauseRules(await agentScope(w, PEOPLE.priya), false, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    expect(await rulesView(scope, w.deps)).toMatchObject({ learned: { paused: true } });
    await pauseRules(scope, false, w.deps);
    expect(await rulesView(scope, w.deps)).toMatchObject({ learned: { paused: false } });
  });
});
