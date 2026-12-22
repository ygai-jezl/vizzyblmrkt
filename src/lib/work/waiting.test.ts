import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { AGENT_ACTIONS } from "@/lib/tenant/agentActions";
import { listOpenAgentActionsFrom } from "@/lib/ontology/agentActions";
import { draftWorkDecision } from "./drafts";
import type { WorkKey } from "./keys/types";
import type { WorkResult } from "./result";
import { addTask } from "./service";
import type { SuggestedTask } from "./suggestion";
import { proposeWorkSuggestion } from "./suggestions";
import { LUMEN_US } from "./testing/fixtures";
import { agentScope, storedKey } from "./testing/keys";
import { makeWorld, PEOPLE, type World } from "./testing/world";
import type { WorkTask } from "./types";
import { WAITING_READ, waitingAgentDrafts, waitingAgentSuggestions } from "./waiting";

// What coding agents have waiting (Work task 41): the one list the limit, Review, Vizzy's view and
// a task's drafts all read. Made up Lumen: Nina owns Lumen Notes in the United States.

const T0 = "2026-11-26T09:00:00.000Z";
let w: World;
let t: WorkTask;
let key: WorkKey;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
const nina = PEOPLE.nina as TenantContext;
const now = () => w.deps.now!().toISOString();
const agent = () => agentScope(w, nina, { keyId: key.id, app: key.app });
const task = (title: string): SuggestedTask => ({
  title,
  description: "",
  stage: "build",
  brandId: LUMEN_US,
  typedLinks: [],
  measure: null,
  proposed: null,
  from: "from the task's log",
  why: "",
});
const suggest = async (title: string) => value(await proposeWorkSuggestion(await agent(), { task: task(title) }, w.deps));
const draft = async (question: string) => value(await draftWorkDecision(await agent(), { ref: t.ref, question, options: ["This", "That"] }, w.deps));
const suggestions = async () => waitingAgentSuggestions(nina, { now: now(), db: w.us });
const drafts = async () => waitingAgentDrafts(nina, { now: now(), db: w.us });

/** Strip the key from one stored row, as a row written before keys were kept would read. */
function withoutKey(id: string) {
  const row = w.us.raw(AGENT_ACTIONS, id) as { proposal: Record<string, unknown> };
  const { key: _gone, ...rest } = row.proposal;
  w.us.seed(AGENT_ACTIONS, id, { ...row, proposal: rest });
}
const stored = (action: string) => (w.us.dump(AGENT_ACTIONS) as { action: string }[]).filter((r) => r.action === action);

beforeEach(async () => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(T0);
  ({ key } = await storedKey(w.control, nina.userId!, nina.tenantId));
  t = value(await addTask(await w.scope(nina), { title: "Rename the Sync button", brandId: LUMEN_US }, w.deps)).task.task;
});
afterEach(() => vi.unstubAllEnvs());

describe("what coding agents have waiting", () => {
  it("lists a brand's waiting suggestions newest first, with their key and task", async () => {
    await suggest("Fix the flaky export test");
    w.at("2026-11-26T10:00:00.000Z");
    await suggest("Name the export file by date");
    const list = await suggestions();
    expect(list.map((x) => x.s.title)).toEqual(["Name the export file by date", "Fix the flaky export test"]);
    expect(list[0]!.key).toMatchObject({ id: key.id, userId: nina.userId });
  });

  it("leaves out suggestions and drafts past their expiry, though they still wait for the sweep", async () => {
    await suggest("Fix the flaky export test");
    await draft("Ship it on Friday?");
    w.at("2026-12-27T09:00:00.000Z");
    expect(stored("work_task.suggest")).toHaveLength(1);
    expect(await suggestions()).toEqual([]);
    expect(await drafts()).toEqual([]);
  });

  it("leaves out a row whose key can't be read", async () => {
    await suggest("Fix the flaky export test");
    await suggest("Name the export file by date");
    const rows = await listOpenAgentActionsFrom(nina, { action: "work_task.suggest", agent: "coding_agent", now: now(), db: w.us });
    const gone = rows.find((a) => (a.proposal as { task: { title: string } }).task.title === "Name the export file by date");
    withoutKey(gone!.id);
    expect((await suggestions()).map((x) => x.s.title)).toEqual(["Fix the flaky export test"]);
  });

  it("reads past 20 rows, the old read, up to its own bound", async () => {
    for (let i = 0; i < 25; i++) {
      w.at(new Date(Date.parse(T0) + i * 60_000).toISOString());
      await suggest(`Follow up ${i}`);
    }
    expect(await suggestions()).toHaveLength(25);
    expect(WAITING_READ).toBe(100);
  });

  it("leaves out Vizzy's suggestions, which wait in their own list", async () => {
    value(await proposeWorkSuggestion(await w.scope(nina), { task: task("Vizzy's idea") }, w.deps));
    expect(await suggestions()).toEqual([]);
  });

  it("lists drafted decisions with their draft", async () => {
    await draft("Ship it on Friday?");
    expect((await drafts()).map((x) => [x.d.ref, x.d.question])).toEqual([[t.ref, "Ship it on Friday?"]]);
  });
});
