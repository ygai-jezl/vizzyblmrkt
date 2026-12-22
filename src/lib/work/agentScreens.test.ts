import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revokeWorkKey } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { draftWorkDecision } from "./drafts";
import type { KeyToolCall } from "./keyTools";
import { buildsSoftware } from "./keys/software";
import { addLogEntry } from "./log";
import { askPlanApproval, savePlan } from "./plans";
import type { WorkResult } from "./result";
import { listScreen, logScreen, openRow, taskScreen } from "./screens";
import { addTask, editTask, recordDecision } from "./service";
import { sessionEvent } from "./sessions/service";
import { NO_AGENTS, NO_LOG_AGENTS } from "./taskAgents";
import { LUMEN_US, SAM } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { storedConnection, storedKey } from "./testing/keys";
import { agentId } from "./testing/sessions";
import { FERNHILL, makeWorld, PEOPLE, T0, type World } from "./testing/world";
import type { PlanLink, WorkTask } from "./types";

// What Work's screens read about coding agents on the server (K's Work slice): a made up world
// (src/lib/work/testing/world.ts). Lumen builds software (Lumen Notes has a repo); Nina owns it and
// works #1 with Claude Code on her key; Sam is a member. Fernhill Plants has no repo and no key.

let w: World;
let t: WorkTask;
let nina: KeyToolCall;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const PLAN = "# Export notes as Markdown\n\n## What and why\nPeople want their notes out.\n\n## How we'll know\nnote_exported events, 14 days after Done.";
const save = async (version: number) => value(await savePlan(nina.scope, { ref: t.ref, step: "plan", title: "Export notes plan", text: `${PLAN}\n\nVersion ${version}.` }, w.deps));
const ask = async () => value(await askPlanApproval(nina.scope, { ref: t.ref, step: "plan" }, w.deps));
const stepLink = (task: WorkTask) => task.typedLinks.find((l): l is PlanLink => l.kind === "plan" && l.step === "plan")!;
const screen = async (who = PEOPLE.nina, o: { decisionDraft?: string } = {}) => (await taskScreen(await w.scope(who), t.ref, w.deps, o))!;

beforeEach(async () => {
  __resetRateLimitState();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
  nina = await keyCall(w, PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("whether the organisation builds software", () => {
  it("is yes with a connected repo, with no key read", async () => {
    expect(await buildsSoftware(await w.scope(PEOPLE.nina), w.deps)).toBe(true);
  });

  it("is no for a plant shop with no repo and no key, and yes once someone there has a live key, until it is revoked", async () => {
    const priya = await w.scope(PEOPLE.priya);
    expect(await buildsSoftware(priya, w.deps)).toBe(false);
    const { key } = await storedKey(w.control, PEOPLE.priya.userId!, FERNHILL);
    expect(await buildsSoftware(priya, w.deps)).toBe(true);
    await revokeWorkKey(key.id, { by: PEOPLE.priya.userId!, why: "not_needed", at: "2026-11-26T09:30:00.000Z" }, w.control);
    expect(await buildsSoftware(priya, w.deps)).toBe(false);
    // A key past its expiry is not live.
    await storedKey(w.control, PEOPLE.priya.userId!, FERNHILL, { expiresAt: "2026-11-25T09:00:00.000Z" });
    expect(await buildsSoftware(priya, w.deps)).toBe(false);
  });

  it("is no for a plant shop whose only record is an app that signed in, and yes once a key joins it", async () => {
    const priya = await w.scope(PEOPLE.priya);
    await storedConnection(w.control, PEOPLE.priya.userId!, FERNHILL, "sites");
    expect(await buildsSoftware(priya, w.deps)).toBe(false);
    await storedKey(w.control, PEOPLE.priya.userId!, FERNHILL);
    expect(await buildsSoftware(priya, w.deps)).toBe(true);
  });

  it("is no with Work keys off, whatever the organisation has", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect(await buildsSoftware(await w.scope(PEOPLE.nina), w.deps)).toBe(false);
  });
});

describe("the task page", () => {
  it("names the agent on its plan rows and History, reads each version's length and the choice on the one before", async () => {
    await save(1);
    const v1 = (await ask()).link;
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { planId: v1.planId! }, chosen: "b", why: "Keep each export under 5 MB." }, w.deps));
    await save(2);
    await ask();
    const s = await screen();
    const v2 = stepLink(s.page.task);
    expect(s.agents.buildsSoftware).toBe(true);
    expect(s.agents.keys).toEqual({ [nina.key.id]: { app: "claude_code", userId: PEOPLE.nina.userId } });
    expect(s.agents.plans[v2.planId!]).toMatchObject({ lines: 9, prior: "On v1 you chose Change it: “Keep each export under 5 MB.”", title: "Export notes plan, version 2", href: `/admin/work/${t.ref}/plans/plan?v=2` });
    // The version the decision answered is read too, so the decision names it and opens its page.
    expect(s.agents.plans[v1.planId!]).toMatchObject({ prior: null, title: "Export notes plan, version 1", href: `/admin/work/${t.ref}/plans/plan?v=1` });
    expect(s.page.next).toMatch(/^Plan v2 waits for a person's OK/);
    expect(s.page.can.agentCanBuild).toBe(true);
    // Sam reads the same rows, and the key's person by name.
    const sam = await screen(PEOPLE.sam);
    expect(sam.agents.keys[nina.key.id]).toEqual({ app: "claude_code", userId: PEOPLE.nina.userId });
    expect(sam.page.names[PEOPLE.nina.userId!]).toBe("nina");
  });

  it("lists the decisions coding agents drafted on it, but not in the open row, nor the one opened from Review twice", async () => {
    const d = value(await draftWorkDecision(nina.scope, { ref: t.ref, question: "Which format do tables use?", options: ["GitHub tables", "HTML tables", "Plain text"], recommended: "a", reason: "They open in most editors." }, w.deps));
    const s = await screen();
    expect(s.agents.drafts).toEqual([expect.objectContaining({ id: d.action.id, question: "Which format do tables use?", by: "Claude Code", recommended: { option: "a", reason: "They open in most editors." } })]);
    const opened = await screen(PEOPLE.nina, { decisionDraft: d.action.id });
    expect(opened.draftedDecision).toMatchObject({ id: d.action.id, by: "Claude Code" });
    expect(opened.agents.drafts).toEqual([]);
    const row = await openRow(await w.scope(PEOPLE.nina), t.ref, { brand: null, stage: null, status: "open", mustHave: false, due: false, kind: null }, w.deps);
    expect(row.kind === "task" && row.screen.agents.drafts).toEqual([]);
  });

  it("lists a draft on it behind 20 on other tasks, and none past its expiry (Work task 41)", async () => {
    const other = value(await addTask(await w.scope(PEOPLE.nina), { title: "Import from other note apps", brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
    for (let i = 1; i <= 20; i++) value(await draftWorkDecision(nina.scope, { ref: other.ref, question: `Import question ${i}?`, options: ["Yes", "No"] }, w.deps));
    const d = value(await draftWorkDecision(nina.scope, { ref: t.ref, question: "Which format do tables use?", options: ["GitHub tables", "Plain text"] }, w.deps));
    expect((await screen()).agents.drafts.map((x) => x.id)).toEqual([d.action.id]);
    // 8 days on, past a draft's 7 days, with no sweep run.
    w.at("2026-12-04T09:00:00.000Z");
    expect((await screen()).agents.drafts).toEqual([]);
  });

  it("shows the task's coding sessions, with the key's name and who may remove them", async () => {
    const started = await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(1), source: "startup", where: "local", branch: `feat/work-${t.ref}-export-notes`, repo: { provider: "github", name: "Lumen-Example/notes-app" } });
    expect(started.ok).toBe(true);
    const s = await screen();
    expect(s.agents.sessions?.rows).toHaveLength(1);
    expect(s.agents.sessions!.rows[0]).toMatchObject({ who: "Claude Code, with your key Laptop", branch: `feat/work-${t.ref}-export-notes`, state: "active", can: { remove: true, unlink: true } });
    const sam = await screen(PEOPLE.sam);
    expect(sam.agents.sessions!.rows[0]).toMatchObject({ who: "Claude Code, with nina's key Laptop", can: { remove: false, unlink: true } });
    expect(sam.agents.sessions!.rows[0]!.transcriptLine).toBe("No transcript is kept for this session.");
  });

  it("reads nothing about coding agents with Work keys off, or for a business that doesn't build software", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect((await screen()).agents).toBe(NO_AGENTS);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    const plant = value(await addTask(await w.scope(PEOPLE.priya), { title: "Van insurance" }, w.deps)).task.task;
    const p = (await taskScreen(await w.scope(PEOPLE.priya), plant.ref, w.deps))!;
    expect(p.agents).toMatchObject({ buildsSoftware: false, drafts: [], sessions: null });
    expect(p.page.can.agentCanBuild).toBe(false);
  });
});

describe("the list", () => {
  it("shows Plan waiting while an asked plan waits and Agent can build once the gate is open, and Connect an AI app", async () => {
    await save(1);
    await ask();
    const l = await listScreen(await w.scope(PEOPLE.nina), new URLSearchParams(), w.deps);
    expect(l.buildsSoftware).toBe(true);
    expect(l.rows.find((r) => r.ref === t.ref)?.agent).toBe("plan_waiting");
    // Approve both plans and tick Agent can build: the gate opens.
    const owner = await w.scope(PEOPLE.nina);
    value(await recordDecision(owner, { ref: t.ref, plan: { planId: stepLink((await screen()).page.task).planId! }, chosen: "a" }, w.deps));
    w.at("2026-11-26T10:00:00.000Z");
    value(await savePlan(nina.scope, { ref: t.ref, step: "build", title: "Export notes build plan", text: "1. Add the route.\n2. Test it." }, w.deps));
    const build = (await screen()).page.task.typedLinks.find((l): l is PlanLink => l.kind === "plan" && l.step === "build")!;
    value(await recordDecision(owner, { ref: t.ref, plan: { planId: build.planId! }, chosen: "a" }, w.deps));
    expect((await listScreen(owner, new URLSearchParams(), w.deps)).rows.find((r) => r.ref === t.ref)?.agent).toBeUndefined();
    value(await editTask(owner, t.ref, { agentCanBuild: true }, w.deps));
    expect((await listScreen(owner, new URLSearchParams(), w.deps)).rows.find((r) => r.ref === t.ref)?.agent).toBe("can_build");
  });

  it("shows no chip, no Connect an AI app and no foot line for a business that doesn't build software", async () => {
    await addTask(await w.scope(PEOPLE.priya), { title: "Van insurance" }, w.deps);
    const l = await listScreen(await w.scope(PEOPLE.priya), new URLSearchParams(), w.deps);
    expect(l.buildsSoftware).toBe(false);
    expect(l.rows.every((r) => r.agent === undefined)).toBe(true);
  });
});

describe("the Log", () => {
  it("names the agent on its rows, links a kept plan version's decision to its plan page, and shows a session in flight", async () => {
    await save(1);
    const v1 = stepLink((await screen()).page.task);
    value(await recordDecision(await w.scope(PEOPLE.nina), { ref: t.ref, plan: { planId: v1.planId! }, chosen: "a" }, w.deps));
    value(await addLogEntry(nina.scope, { workstream: "Export tests", state: "doing", ref: t.ref }, w.deps));
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(2), source: "startup", where: "local", branch: `feat/work-${t.ref}-export-notes` });
    const r = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!r.ok) throw new Error(r.message);
    const { agents } = r.screen;
    expect(agents.keys[nina.key.id]).toEqual({ app: "claude_code", userId: PEOPLE.nina.userId });
    expect(Object.values(agents.planPages)).toEqual([{ title: "Export notes plan", href: `/admin/work/${t.ref}/plans/plan?v=1` }]);
    const stream = r.screen.day.inFlight.find((f) => f.sessionId);
    expect(stream).toBeDefined();
    expect(agents.sessions[stream!.sessionId!]).toMatchObject({ href: `/admin/work/sessions/${stream!.sessionId}` });
    expect(agents.sessions[stream!.sessionId!]!.line).toMatch(/^Claude Code, with your key Laptop · feat\/work-1-export-notes · last active/);
    expect(agents.notLinked).toBeNull();
  });

  it("lists a session not linked to a task yet for the person who opens it, not for a member who doesn't", async () => {
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(3), source: "startup", where: "local" });
    const r = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!r.ok) throw new Error(r.message);
    expect(r.screen.agents.notLinked?.rows).toEqual([expect.objectContaining({ who: "Claude Code, with your key Laptop", can: expect.objectContaining({ link: true, close: true }) })]);
    const sam = await logScreen(await w.scope(PEOPLE.sam), null, w.deps);
    expect(sam.ok && sam.screen.agents.notLinked).toBeNull();
  });

  it("names a session after its chat on Today and on its task while WORK_SESSION_TITLES_ENABLED is on, and not while it is off", async () => {
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(4), source: "startup", where: "local" });
    await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(4), turns: 1, title: "Export notes as Markdown files" });
    const on = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!on.ok) throw new Error(on.message);
    expect(on.screen.agents.notLinked?.rows[0]).toMatchObject({ name: "Export notes as Markdown files", who: "Claude Code, with your key Laptop" });
    expect(on.screen.agents.notLinked?.rows[0]!.line).toMatch(/^Claude Code, with your key Laptop · last active/);
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(5), source: "startup", where: "local", branch: `feat/work-${t.ref}-export-notes` });
    await sessionEvent(nina, { v: 1, event: "stop", agentSessionId: agentId(5), turns: 1, title: "Markdown export" });
    expect((await screen()).agents.sessions!.rows[0]).toMatchObject({ title: "Markdown export", who: "Claude Code, with your key Laptop" });
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "");
    const off = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!off.ok) throw new Error(off.message);
    expect(off.screen.agents.notLinked?.rows[0]).toMatchObject({ name: "Claude Code, with your key Laptop" });
    expect((await screen()).agents.sessions!.rows[0]!.title).toBeNull();
  });

  it("says what a session's chat is doing now on Today and on its task while WORK_SESSION_STATUS_ENABLED is on", async () => {
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(6), source: "startup", where: "local" });
    await sessionEvent(nina, { v: 1, event: "status", agentSessionId: agentId(6), status: "needs_you", why: "permission" });
    const on = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!on.ok) throw new Error(on.message);
    expect(on.screen.agents.notLinked?.rows[0]!.line).toBe("Needs you: permission");
    await sessionEvent(nina, { v: 1, event: "start", agentSessionId: agentId(7), source: "startup", where: "local", branch: `feat/work-${t.ref}-export-notes` });
    await sessionEvent(nina, { v: 1, event: "status", agentSessionId: agentId(7), status: "working" });
    expect((await screen()).agents.sessions!.rows[0]).toMatchObject({ status: "Working now" });
    expect((await screen(PEOPLE.sam)).agents.sessions!.rows[0]).toMatchObject({ status: "Working now" });
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "");
    const off = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    if (!off.ok) throw new Error(off.message);
    expect(off.screen.agents.notLinked?.rows[0]!.line).toMatch(/^last active/);
    expect((await screen()).agents.sessions!.rows[0]!.status).toBeNull();
  });

  it("reads nothing about coding agents with Work keys off", async () => {
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    const r = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    expect(r.ok && r.screen.agents).toBe(NO_LOG_AGENTS);
  });
});
