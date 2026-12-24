import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_LOG, WORK_TASKS } from "@/lib/tenant";
import { AGENT_ACTIONS } from "@/lib/tenant/agentActions";
import type { TenantContext } from "@/lib/tenant/types";
import type { ReviewItem } from "@/lib/review/summary";
import { dismissDecisionDraft, draftWorkDecision, saveDecisionDraft } from "./drafts";
import { DecisionBodySchema } from "./inputs";
import { DRAFT_TASK_NOT_OPEN } from "./reviewCards";
import type { WorkKey } from "./keys/types";
import { askPlanApproval, savePlan } from "./plans";
import type { WorkResult } from "./result";
import { seesAgentItem, workReviewItems } from "./review";
import { taskScreen } from "./screens";
import type { WorkReviewPayload } from "./reviewCards";
import { addTask, editTask, removeTask, recordDecision } from "./service";
import type { SuggestedTask } from "./suggestion";
import { addSuggestion, proposeWorkSuggestion, suggestionForForm } from "./suggestions";
import { LUMEN_EU, LUMEN_US, NINA, SAM } from "./testing/fixtures";
import { agentScope, storedKey } from "./testing/keys";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import type { WorkLogRowOf, WorkTask } from "./types";

// Review's From your coding agents (K's Work slice, group 5): plans a coding agent asked about,
// decisions it drafted, tasks it suggested, and the person's own keys about to expire, each for its
// key's person and the organisation's owners only. Made up Lumen: Nina owns it (Lumen Notes in the
// United States, with a repo, and Lumen Europe); Sam is a member of Lumen Notes and Leo an admin of
// Lumen Europe. Every key is made by the code, so no whole key is written here.

let w: World;
let t: WorkTask;
const keys: Record<string, WorkKey> = {};

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
type Of<K extends WorkReviewPayload["kind"]> = ReviewItem & { work: Extract<WorkReviewPayload, { kind: K }> };

const SHORT = "# Rename the Sync button\n\n- Call it Save to cloud.\n- Keep the icon.";
const LONG = Array.from({ length: 13 }, (_, i) => `- Step ${i + 1} of the export.`).join("\n");

/** A key for this person in this brand, stored as the store keeps it, and its coding agent's scope. */
async function keyOf(who: TenantContext, over: Partial<WorkKey> = {}): Promise<WorkKey> {
  const { key } = await storedKey(w.control, who.userId!, who.tenantId, over);
  keys[`${who.userId}:${key.name}`] = key;
  return key;
}
const agent = async (who: TenantContext, key: WorkKey) => agentScope(w, who, { keyId: key.id, app: key.app });
const items = async (who: TenantContext) => (await workReviewItems(who, w.deps)).filter((i) => i.kind === "work_agent");
const suggestion = (over: Partial<SuggestedTask> = {}): SuggestedTask => ({
  title: "Fix the flaky export test",
  description: "",
  stage: "build",
  brandId: LUMEN_US,
  typedLinks: [],
  measure: null,
  proposed: { kind: "runs_better", reason: "The export test failed 3 times this week on main." },
  from: "from the task's log",
  why: "It blocks every pull request on the export.",
  ...over,
});
const add = async (title: string, who: TenantContext = PEOPLE.nina, brandId: string | null = LUMEN_US) => value(await addTask(await w.scope(who), { title, brandId }, w.deps)).task.task;

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  t = await add("Rename the Sync button");
});
afterEach(() => vi.unstubAllEnvs());

/** A plan a person's coding agent saves on task `task` and asks about. */
async function askedPlan(who: TenantContext, key: WorkKey, text = SHORT, task: WorkTask = t, step: "plan" | "build" = "plan") {
  const scope = await agent(who, key);
  const saved = value(await savePlan(scope, { ref: task.ref, step, title: `${task.title} plan`, text }, w.deps));
  value(await askPlanApproval(scope, { ref: task.ref, step }, w.deps));
  return saved;
}

describe("From your coding agents", () => {
  it("lists plans asked, then decisions drafted, then tasks suggested, then the person's keys about to expire, after Checks due today", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    await keyOf(PEOPLE.nina, { name: "Weekly report", app: "script", access: "read", expiresAt: "2026-12-02T09:00:00.000Z" });
    await askedPlan(PEOPLE.nina, laptop);
    value(
      await draftWorkDecision(
        await agent(PEOPLE.nina, laptop),
        { ref: t.ref, question: "Which format do tables use?", options: ["GitHub tables", "HTML tables", "Plain text"], recommended: "a", reason: "They open in most editors." },
        w.deps,
      ),
    );
    value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion() }, w.deps));
    await add("Check the export again", PEOPLE.nina);

    const all = await workReviewItems(PEOPLE.nina, w.deps);
    const mine = all.filter((i) => i.kind === "work_agent");
    expect(mine.map((i) => i.work?.kind)).toEqual(["plan_ask", "agent_draft", "suggestion", "key_expiring"]);
    // In Work's own order: From your coding agents sits before Ready to start.
    const kinds = all.map((i) => i.kind);
    expect(kinds.lastIndexOf("work_agent")).toBeLessThan(kinds.indexOf("work_ready"));

    const [ask, draft, suggested, key] = mine as [Of<"plan_ask">, Of<"agent_draft">, Of<"suggestion">, Of<"key_expiring">];
    expect(ask).toMatchObject({
      title: `Approve the plan: #${t.ref} Rename the Sync button`,
      detail: "Plan v1, 4 lines, from Claude Code, with your key",
      href: `/admin/work/${t.ref}/plans/plan?v=1`,
      work: { kind: "plan_ask", ref: t.ref, step: "plan", version: "v1", approves: { planId: expect.stringMatching(/^wp_/), version: "1" }, text: SHORT },
    });
    expect(draft).toMatchObject({
      title: "Which format do tables use?",
      detail: `#${t.ref} Rename the Sync button · from Claude Code, with your key`,
      work: {
        kind: "agent_draft",
        ref: t.ref,
        options: [
          { id: "a", label: "GitHub tables" },
          { id: "b", label: "HTML tables" },
          { id: "c", label: "Plain text" },
        ],
        pick: { option: "a", line: "Claude Code's pick: GitHub tables. They open in most editors." },
        openHref: expect.stringMatching(new RegExp(`^/admin/work/${t.ref}\\?decision=aa_[0-9a-f]+#decisions$`)),
      },
    });
    expect(suggested).toMatchObject({
      title: "Fix the flaky export test",
      detail: "From Claude Code, with your key · From the task's log · It blocks every pull request on the export.",
      work: { kind: "suggestion", stage: { n: 4, label: "Build" }, agent: { words: "Claude Code, with your key", app: "Claude Code" }, measure: { text: "Runs better.", kindOnly: true } },
    });
    expect(key).toMatchObject({ title: "Your key Weekly report stops on 2 Dec. Make a new one.", detail: "A script · Read only", href: "/admin/work/keys", action: "Open Work keys" });
    // Each a row of its own, once.
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
  });

  it("shows an ask, a draft and a suggestion to the key's person and the owners only", async () => {
    const samDesk = await keyOf(PEOPLE.sam, { name: "Desk" });
    const ninaLaptop = await keyOf(PEOPLE.nina);
    const other = await add("Export notes as Markdown");
    await askedPlan(PEOPLE.sam, samDesk);
    await askedPlan(PEOPLE.nina, ninaLaptop, SHORT, other);
    value(await proposeWorkSuggestion(await agent(PEOPLE.nina, ninaLaptop), { task: suggestion() }, w.deps));
    value(await draftWorkDecision(await agent(PEOPLE.nina, ninaLaptop), { ref: other.ref, question: "Which format do tables use?", options: ["GitHub tables", "Plain text"] }, w.deps));

    // Nina owns Lumen: she sees Sam's agent's ask too, named by its key (the made up lookup names Sam "sam").
    const nina = await items(PEOPLE.nina);
    expect(nina.map((i) => i.title).sort()).toEqual(
      [`Approve the plan: #${t.ref} Rename the Sync button`, `Approve the plan: #${other.ref} Export notes as Markdown`, "Fix the flaky export test", "Which format do tables use?"].sort(),
    );
    expect(nina.find((i) => i.title.includes(`#${t.ref} `))!.detail).toBe("Plan v1, 4 lines, from Claude Code, with sam's key");
    // Sam sees both tasks in Work, but only his own key's ask in Review.
    const sam = await items(PEOPLE.sam);
    expect(sam.map((i) => i.title)).toEqual([`Approve the plan: #${t.ref} Rename the Sync button`]);
    expect(sam[0]!.detail).toBe("Plan v1, 4 lines, from Claude Code, with your key");
    // Leo is an admin, not an owner, in Lumen Europe: none of these are his.
    expect(await items(PEOPLE.leo)).toEqual([]);
    expect(seesAgentItem({ owner: false, userId: SAM }, NINA)).toBe(false);
    expect(seesAgentItem({ owner: true, userId: NINA }, SAM)).toBe(true);
    expect(seesAgentItem({ owner: false, userId: SAM }, null)).toBe(false);
  });

  it("puts a long plan, a removed one or an outside page behind Read the plan, with no Approve on the card", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    await askedPlan(PEOPLE.nina, laptop, LONG);
    const [long] = (await items(PEOPLE.nina)) as Of<"plan_ask">[];
    expect(long!.detail).toBe("Plan v1, 13 lines, from Claude Code, with your key");
    expect(long!.work.text).toBeNull();
    expect(long!.work.readHref).toBe(`/admin/work/${t.ref}/plans/plan?v=1`);
    expect(long!.action).toBe("Read the plan");

    // An outside page with its own version: the card says so and opens the step's page.
    const outside = await add("Import from other note apps");
    const scope = await agent(PEOPLE.nina, laptop);
    value(await savePlan(scope, { ref: outside.ref, step: "plan", title: "Import plan", url: "https://docs.lumen.example/import", version: "draft 2" }, w.deps));
    value(await askPlanApproval(scope, { ref: outside.ref, step: "plan" }, w.deps));
    const page = ((await items(PEOPLE.nina)) as Of<"plan_ask">[]).find((i) => i.work.ref === outside.ref)!;
    expect(page.detail).toBe("Plan draft 2, outside Work, from Claude Code, with your key");
    expect(page.work).toMatchObject({ text: null, approves: { url: "https://docs.lumen.example/import", version: "draft 2" }, readHref: `/admin/work/${outside.ref}/plans/plan` });
  });

  it("records the person as the chooser on Approve from Review, and the ask leaves Review; a new version asks again", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    await askedPlan(PEOPLE.nina, laptop);
    const [ask] = (await items(PEOPLE.nina)) as Of<"plan_ask">[];
    // The body the card sends, as the decisions route parses it.
    const body = DecisionBodySchema.parse({ ref: ask!.work.ref, plan: ask!.work.approves, chosen: "a" });
    const row = value(await recordDecision(await w.scope(PEOPLE.nina), body, w.deps)).row;
    expect(row.decision).toMatchObject({ question: "Approve the plan", chosen: { option: "a", by: NINA }, recommended: null, plan: ask!.work.approves });
    expect(row.source.who).toEqual({ kind: "person", id: NINA });
    expect(await items(PEOPLE.nina)).toEqual([]);
    // An approval covers its version only: v2, asked, is back.
    await askedPlan(PEOPLE.nina, laptop, "# Rename the Sync button, v2\n\nSave to cloud, with the old icon.");
    expect(((await items(PEOPLE.nina)) as Of<"plan_ask">[]).map((i) => i.work.version)).toEqual(["v2"]);
  });

  it("drops a drafted decision once someone chooses or dismisses it, and Dismiss records nothing on the task", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    const first = value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: t.ref, question: "Ship it on Friday?", options: ["Yes", "No"], recommended: "a", reason: "It is quicker." }, w.deps));
    const second = value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: t.ref, question: "Keep the old name in the tooltip?", options: ["Yes", "No"] }, w.deps));
    expect((await items(PEOPLE.nina)).map((i) => i.title).sort()).toEqual(["Keep the old name in the tooltip?", "Ship it on Friday?"]);

    const decisionsBefore = w.us.dump(WORK_LOG).filter((r) => r.kind === "decision").length;
    expect(value(await dismissDecisionDraft(await w.scope(PEOPLE.nina), { actionId: second.action.id, rev: second.action.rev }, w.deps))).toEqual({ line: `Dismissed the drafted decision on #${t.ref}. Nothing was recorded.` });
    expect(w.us.dump(WORK_LOG).filter((r) => r.kind === "decision")).toHaveLength(decisionsBefore);
    expect(w.us.raw("agent_actions", second.action.id)).toMatchObject({ state: "declined", declined: { reason: "dismissed" } });
    // Dismissed once: again, it is gone; and a coding agent can't dismiss one.
    expect(await dismissDecisionDraft(await w.scope(PEOPLE.nina), { actionId: second.action.id, rev: second.action.rev }, w.deps)).toMatchObject({ ok: false, error: "draft_decided" });
    expect(await dismissDecisionDraft(await agent(PEOPLE.nina, laptop), { actionId: first.action.id, rev: first.action.rev }, w.deps)).toMatchObject({ ok: false, error: "agent_not_allowed" });
    expect(await dismissDecisionDraft(await w.scope(PEOPLE.nina), { actionId: first.action.id, rev: first.action.rev + 1 }, w.deps)).toMatchObject({ ok: false, error: "draft_changed" });

    // Choosing on it, as the card does: the pick is kept as Claude Code's, and the person chose.
    const choice = DecisionBodySchema.parse({ ref: t.ref, draft: { id: first.action.id, rev: first.action.rev }, chosen: "b" });
    const row = value(await saveDecisionDraft(await w.scope(PEOPLE.nina), { ...choice, draft: choice.draft! }, w.deps)).row;
    expect(row.decision).toMatchObject({ chosen: { option: "b", by: NINA }, recommended: { option: "a", by: { kind: "coding_agent", name: "Claude Code" } }, agreed: false });
    expect(await items(PEOPLE.nina)).toEqual([]);
  });

  it("leaves out a draft on a task the person can't see, and a suggestion for a brand they don't see", async () => {
    const samDesk = await keyOf(PEOPLE.sam, { name: "Desk" });
    // A whole business task: Sam, a member of a two brand organisation, doesn't see it.
    const whole = await add("Agree how the team names its plans", PEOPLE.nina, null);
    const ninaLaptop = await keyOf(PEOPLE.nina);
    value(await draftWorkDecision(await agent(PEOPLE.nina, ninaLaptop), { ref: whole.ref, question: "Who names them?", options: ["Each team", "One person"] }, w.deps));
    value(await proposeWorkSuggestion(await agent(PEOPLE.sam, samDesk), { task: suggestion() }, w.deps));
    // Sam's own suggestion shows to him; the draft on a task he can't see never does.
    expect((await items(PEOPLE.sam)).map((i) => i.title)).toEqual(["Fix the flaky export test"]);
    expect((await items(PEOPLE.nina)).map((i) => i.title).sort()).toEqual(["Fix the flaky export test", "Who names them?"]);
    // Suggestions wait in the Review of the brand the key was made in: not in Lumen Europe's.
    expect((await items(PEOPLE.ninaEu)).map((i) => i.title)).toEqual([]);
  });

  it("adds an agent's suggestion through Edit then add with an origin naming the coding agent and its key", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    const made = value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion() }, w.deps));
    expect(made.action).toMatchObject({ agent: "coding_agent", review: { kind: "work_agent", href: `/admin/work/new?suggestion=${made.action!.id}` } });
    const [card] = (await items(PEOPLE.nina)) as Of<"suggestion">[];
    expect(card!.work.editHref).toBe(`/admin/work/new?suggestion=${made.action!.id}`);
    // The add page it opens names the key it came through, so it says Claude Code, not Vizzy.
    expect(value(await suggestionForForm(await w.scope(PEOPLE.nina), made.action!.id, w.deps)).agent).toEqual({ id: laptop.id, userId: NINA, app: "claude_code" });
    const added = value(
      await addSuggestion(await w.scope(PEOPLE.nina), { actionId: card!.work.actionId, rev: card!.work.rev, task: { title: "Fix the flaky export test on main", status: "todo", stage: "build", brandId: LUMEN_US } }, w.deps),
    );
    expect(added.edited).toContain("title");
    const task = w.us.dump(WORK_TASKS).find((r) => r.title === "Fix the flaky export test on main") as WorkTask;
    expect(task.origin).toEqual({ kind: "suggestion", agent: "coding_agent", keyId: laptop.id, agentActionId: made.action!.id, evidence: [], by: NINA });
    expect(task.mustHave).toBe(false);
    expect(await items(PEOPLE.nina)).toEqual([]);
  });

  it("shows a key with 6 days left to its person only, and none once revoked, expired or with more days left", async () => {
    await keyOf(PEOPLE.sam, { name: "Desk", expiresAt: "2026-12-02T09:00:00.000Z" });
    await keyOf(PEOPLE.nina, { name: "Laptop", expiresAt: "2027-02-24T09:00:00.000Z" });
    await keyOf(PEOPLE.nina, { name: "Old laptop", expiresAt: "2026-11-29T09:00:00.000Z", revokedAt: "2026-11-25T09:00:00.000Z", revokedBy: NINA, revokedWhy: "lost", hash: "" });
    await keyOf(PEOPLE.nina, { name: "Gone", expiresAt: "2026-11-25T09:00:00.000Z" });
    const sam = await items(PEOPLE.sam);
    // 2 Dec in New York, Lumen Notes' time zone.
    expect(sam.map((i) => i.title)).toEqual(["Your key Desk stops on 2 Dec. Make a new one."]);
    expect(sam[0]!.work).toEqual({ kind: "key_expiring", keyId: keys[`${SAM}:Desk`]!.id, href: "/admin/work/keys" });
    // Nina owns Lumen, but Sam's key is Sam's to replace.
    expect(await items(PEOPLE.nina)).toEqual([]);
  });

  it("is gone with Work keys off, and Vizzy's own suggestions stay where they are", async () => {
    const laptop = await keyOf(PEOPLE.nina, { expiresAt: "2026-11-30T09:00:00.000Z" });
    await askedPlan(PEOPLE.nina, laptop);
    value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion() }, w.deps));
    value(await proposeWorkSuggestion(await w.scope(PEOPLE.nina), { task: suggestion({ title: "Answer “Does Lumen work offline?” on your site" }) }, w.deps));
    expect((await items(PEOPLE.nina)).length).toBe(3);
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    const all = await workReviewItems(PEOPLE.nina, w.deps);
    expect(all.filter((i) => i.kind === "work_agent")).toEqual([]);
    // A coding agent's suggestion is never drawn as Vizzy's.
    expect(all.filter((i) => i.kind === "work_suggestion").map((i) => i.title)).toEqual(["Answer “Does Lumen work offline?” on your site"]);
  });
});

describe("Vizzy's suggestions beside coding agents'", () => {
  it("shows 45 open Vizzy suggestions and 10 agent ones, each in its own section", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    for (let i = 1; i <= 45; i++) value(await proposeWorkSuggestion(await w.scope(PEOPLE.nina), { task: suggestion({ title: `Vizzy idea number ${i}`, proposed: null }) }, w.deps));
    // The agents' are newer, so a read of the newest 50 of every suggestion would leave 5 of Vizzy's out.
    w.at("2026-11-26T10:00:00.000Z");
    for (let i = 1; i <= 10; i++) value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion({ title: `Agent follow up number ${i}` }) }, w.deps));
    const all = await workReviewItems(PEOPLE.nina, w.deps);
    const vizzy = all.filter((i) => i.kind === "work_suggestion");
    const agents = all.filter((i) => i.kind === "work_agent");
    expect(vizzy).toHaveLength(45);
    expect(vizzy.every((i) => i.title.startsWith("Vizzy idea"))).toBe(true);
    expect(agents).toHaveLength(10);
    expect(agents.every((i) => i.title.startsWith("Agent follow up") && i.work?.kind === "suggestion" && i.work.agent?.words === "Claude Code, with your key")).toBe(true);
  });
});

describe("the brand a coding agent's draft waits in", () => {
  it("is the one its key was made in, and a person's Vizzy drafts stay out of Review", async () => {
    const eu = await add("Lumen Europe price page", PEOPLE.nina, LUMEN_EU);
    const euKey = await keyOf(PEOPLE.ninaEu, { name: "Berlin desk" });
    value(await draftWorkDecision(await agent(PEOPLE.ninaEu, euKey), { ref: eu.ref, question: "Euros only?", options: ["Yes", "No"] }, w.deps));
    // Vizzy's draft, made in Nina's chat, is opened from the chat's card: no Review place.
    const vizzy = value(await draftWorkDecision(await w.scope(PEOPLE.nina), { ref: t.ref, question: "Rename it this week?", options: ["Yes", "No"] }, w.deps));
    expect(vizzy.action.review).toBeNull();
    expect((await items(PEOPLE.ninaEu)).map((i) => i.title)).toEqual(["Euros only?"]);
    expect((await items(PEOPLE.nina)).map((i) => i.title)).toEqual([]);
  });
});

describe("what the limit counts, Review shows (Work task 41)", () => {
  /** Strip the key from one stored row, as a row written before keys were kept would read. */
  function withoutKey(id: string) {
    const row = w.us.raw(AGENT_ACTIONS, id) as { proposal: Record<string, unknown> };
    const { key: _gone, ...rest } = row.proposal;
    w.us.seed(AGENT_ACTIONS, id, { ...row, proposal: rest });
  }

  it("shows every waiting suggestion and draft, past 10 of each", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    for (let i = 1; i <= 12; i++) value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion({ title: `Agent follow up number ${i}` }) }, w.deps));
    for (let i = 1; i <= 12; i++) value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: t.ref, question: `Question number ${i}?`, options: ["Yes", "No"] }, w.deps));
    const mine = await items(PEOPLE.nina);
    expect(mine.filter((i) => i.work?.kind === "suggestion")).toHaveLength(12);
    expect(mine.filter((i) => i.work?.kind === "agent_draft")).toHaveLength(12);
  });

  it("never shows a suggestion or draft past its expiry, or one whose key can't be read", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: t.ref, question: "Ship it on Friday?", options: ["Yes", "No"] }, w.deps));
    value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion() }, w.deps));
    const broken = value(await proposeWorkSuggestion(await agent(PEOPLE.nina, laptop), { task: suggestion({ title: "Tidy the export folder" }) }, w.deps));
    withoutKey(broken.action!.id);
    expect((await items(PEOPLE.nina)).map((i) => i.title).sort()).toEqual(["Fix the flaky export test", "Ship it on Friday?"]);
    // 8 days on, the draft (7 days) has expired and the suggestion (30 days) still waits; none were swept.
    w.at("2026-12-04T09:00:00.000Z");
    expect((await items(PEOPLE.nina)).map((i) => i.title)).toEqual(["Fix the flaky export test"]);
    w.at("2026-12-27T09:00:00.000Z");
    expect(await items(PEOPLE.nina)).toEqual([]);
  });

  it("shows a draft on a task that isn't open any more by its number, with its title when the person sees it", async () => {
    const laptop = await keyOf(PEOPLE.nina);
    const closed = await add("Export notes as Markdown");
    const gone = await add("Import from other note apps");
    value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: closed.ref, question: "Keep the old export?", options: ["Yes", "No"] }, w.deps));
    value(await draftWorkDecision(await agent(PEOPLE.nina, laptop), { ref: gone.ref, question: "Import tags too?", options: ["Yes", "No"] }, w.deps));
    value(await editTask(await w.scope(PEOPLE.nina), closed.ref, { status: "done" }, w.deps));
    value(await removeTask(await w.scope(PEOPLE.nina), gone.ref, w.deps));
    const drafts = ((await items(PEOPLE.nina)) as Of<"agent_draft">[]).filter((i) => i.work.kind === "agent_draft");
    expect(Object.fromEntries(drafts.map((i) => [i.title, i.detail]))).toEqual({
      "Keep the old export?": `#${closed.ref} Export notes as Markdown · from Claude Code, with your key`,
      "Import tags too?": `#${gone.ref} ${DRAFT_TASK_NOT_OPEN} · from Claude Code, with your key`,
    });
  });
});

describe("a choice made in chat (WORK_SIGNALS_ENABLED)", () => {
  const TABLES = { question: "Which format do tables use?", options: ["GitHub tables", "HTML tables"], recommended: "a", reason: "They open everywhere.", chosenInChat: true };
  const cards = async (who: TenantContext) => ((await items(who)) as Of<"agent_draft">[]).filter((i) => i.work.kind === "agent_draft");
  const rows = () => w.us.dump("work_log").filter((r) => r.kind === "decision") as unknown as WorkLogRowOf<"decision">[];
  beforeEach(() => vi.stubEnv("WORK_SIGNALS_ENABLED", "true"));

  it("leads its person's card with their choice, and records it with no recommendation, marked chosen in chat", async () => {
    const d = value(await draftWorkDecision(await agent(PEOPLE.sam, await keyOf(PEOPLE.sam)), { ref: t.ref, ...TABLES }, w.deps));
    expect(d.draft).toMatchObject({ recommended: null, chat: { option: "a", why: "They open everywhere." } });
    const [card] = await cards(PEOPLE.sam);
    expect(card!.work).toMatchObject({ pick: null, chat: { option: "a", mine: true, line: "Claude Code says you chose “GitHub tables” in chat. Why: “They open everywhere.”" } });
    const r = value(await saveDecisionDraft(await w.scope(PEOPLE.sam), { ref: t.ref, draft: { id: d.action.id, rev: 1 }, chosen: "a" }, w.deps));
    expect(r.row.decision).toMatchObject({ recommended: null, agreed: null, chosenIn: "chat", why: "They open everywhere.", chosen: { option: "a" } });
    expect(rows()).toHaveLength(1);
    expect(await cards(PEOPLE.sam)).toEqual([]);
  });

  it("is an ordinary choice when its person picks another option, or an owner chooses on it", async () => {
    const key = await keyOf(PEOPLE.sam);
    const one = value(await draftWorkDecision(await agent(PEOPLE.sam, key), { ref: t.ref, ...TABLES }, w.deps));
    const other = value(await saveDecisionDraft(await w.scope(PEOPLE.sam), { ref: t.ref, draft: { id: one.action.id, rev: 1 }, chosen: "b" }, w.deps));
    expect(other.row.decision).not.toHaveProperty("chosenIn");
    expect(other.row.decision.why).toBeNull();
    const two = value(await draftWorkDecision(await agent(PEOPLE.sam, key), { ref: t.ref, ...TABLES, question: "Which one, again?" }, w.deps));
    const [seen] = await cards(PEOPLE.nina);
    expect(seen!.work.chat).toMatchObject({ mine: false, line: "Claude Code says its person chose “GitHub tables” in chat. Why: “They open everywhere.” What you choose here is recorded as yours." });
    const owner = value(await saveDecisionDraft(await w.scope(PEOPLE.nina), { ref: t.ref, draft: { id: two.action.id, rev: 1 }, chosen: "a" }, w.deps));
    expect(owner.row.decision).not.toHaveProperty("chosenIn");
    expect(owner.row.decision.why).toBeNull();
  });

  it("dismissed, records nothing and says what that costs", async () => {
    const d = value(await draftWorkDecision(await agent(PEOPLE.nina, await keyOf(PEOPLE.nina)), { ref: t.ref, ...TABLES }, w.deps));
    expect(value(await dismissDecisionDraft(await w.scope(PEOPLE.nina), { actionId: d.action.id, rev: 1 }, w.deps))).toEqual({ line: "Not recorded. Work can't learn from this choice." });
    expect(rows()).toEqual([]);
  });

  it("sets aside what the person's own agents drafted earlier on the same question, and nobody else's", async () => {
    const [sams, ninas] = [await keyOf(PEOPLE.sam), await keyOf(PEOPLE.nina)];
    const { chosenInChat: _c, ...pick } = TABLES;
    const mine = value(await draftWorkDecision(await agent(PEOPLE.sam, sams), { ref: t.ref, ...pick, options: ["HTML tables", "GitHub  tables"], recommended: "a" }, w.deps));
    const other = value(await draftWorkDecision(await agent(PEOPLE.sam, sams), { ref: t.ref, ...pick, question: "Keep the old export?" }, w.deps));
    const hers = value(await draftWorkDecision(await agent(PEOPLE.nina, ninas), { ref: t.ref, ...pick }, w.deps));
    const chat = value(await draftWorkDecision(await agent(PEOPLE.sam, sams), { ref: t.ref, ...TABLES }, w.deps));
    const state = (id: string) => w.us.raw("agent_actions", id) as { state: string; declined: unknown };
    expect(state(mine.action.id)).toMatchObject({ state: "declined", declined: { reason: "superseded" } });
    for (const d of [other, hers, chat]) expect(state(d.action.id).state).toBe("proposed");
  });

  it("keeps two people's same choice apart, and shows each only to its person and the owners", async () => {
    const samsAgent = await agent(PEOPLE.sam, await keyOf(PEOPLE.sam));
    const ninas = value(await draftWorkDecision(await agent(PEOPLE.nina, await keyOf(PEOPLE.nina)), { ref: t.ref, ...TABLES }, w.deps));
    const sams = value(await draftWorkDecision(samsAgent, { ref: t.ref, ...TABLES }, w.deps));
    expect(sams.outcome).toBe("created");
    expect(sams.action.id).not.toBe(ninas.action.id);
    const sam = await w.scope(PEOPLE.sam);
    const read = async (who: typeof sam) => JSON.stringify(await taskScreen(who, t.ref, w.deps));
    expect(await read(sam)).toContain(sams.action.id);
    expect(await read(sam)).not.toContain(ninas.action.id);
    expect(await read(await w.scope(PEOPLE.nina))).toContain(sams.action.id);
    // Someone else can't choose on it, or dismiss it, by its id.
    expect(await saveDecisionDraft(sam, { ref: t.ref, draft: { id: ninas.action.id, rev: 1 }, chosen: "b" }, w.deps)).toMatchObject({ ok: false, error: "draft_missing" });
    expect(await dismissDecisionDraft(sam, { actionId: ninas.action.id, rev: 1 }, w.deps)).toMatchObject({ ok: false, error: "draft_missing" });
  });

  it("needs the option they chose, and only a coding agent with the switch on may send it", async () => {
    const key = await keyOf(PEOPLE.nina);
    const { recommended: _r, reason: _w, ...bare } = TABLES;
    expect(await draftWorkDecision(await agent(PEOPLE.nina, key), { ref: t.ref, ...bare }, w.deps)).toMatchObject({ ok: false, error: "invalid_input" });
    expect(await draftWorkDecision(await w.scope(PEOPLE.nina), { ref: t.ref, ...TABLES }, w.deps)).toMatchObject({ ok: false, error: "invalid_input" });
    value(await draftWorkDecision(await agent(PEOPLE.nina, key), { ref: t.ref, ...TABLES, reason: undefined }, w.deps));
    vi.stubEnv("WORK_SIGNALS_ENABLED", "");
    expect(await draftWorkDecision(await agent(PEOPLE.nina, key), { ref: t.ref, ...TABLES }, w.deps)).toMatchObject({ ok: false, error: "invalid_input" });
    // One drafted while it was on reads as a plain draft once it is off.
    const [card] = await cards(PEOPLE.nina);
    expect(card!.work).not.toHaveProperty("chat");
  });
});
