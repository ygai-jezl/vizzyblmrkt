import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordWorkDelivery, writeWorkShipPath } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { agentGetWork } from "./agentApi";
import { runKeyTool, type KeyToolAnswer, type KeyToolCall } from "./keyTools";
import type { WorkResult } from "./result";
import { addTask, editTask, recordDecision, taskPage } from "./service";
import type { ShipPathDoc } from "./shipPath/types";
import { SHIP_AGENT_NOTE } from "./shipPath/words";
import { LUMEN_US, ORG } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { at, logged, storedPath, task } from "./testing/shipPath";
import { makeWorld, PEOPLE, REPO, type World } from "./testing/world";
import { typedLinkKey, type TypedLink, type WorkTask } from "./types";

// What a coding agent reads of how its team ships (Work task 63): the next step after a merge in
// get_task, the same words on the task page and in Vizzy's get_work, and the whole path in whoami.
// On the made up world of src/lib/work/testing/world.ts, with the notes app's path.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PR: TypedLink = { kind: "pull_request", provider: "github", repo: REPO, number: 251 };
const LINKED = "Pull request 251 is linked. A person reviews and merges it. Log what's left.";
const NEXT = "Pull request 251 is merged. This team's next step, seen on 10 of 10 tasks: a promotion from dev to main. A person merges it. Check it hasn't happened yet: Work last looked for promotions on 7 Nov. Log what's left.";
const JUST_MERGED = "Pull request 251 is merged. Log what's left.";
const MERGED = "2026-11-26T12:00:00.000Z";
let w: World;
let t: WorkTask;
let call: KeyToolCall;

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error} ${JSON.stringify(r.issues ?? [])}`);
  return r.value;
}
function ok(r: KeyToolAnswer | null): Body {
  if (!r) throw new Error("no such tool");
  if (!r.ok) throw new Error(`refused: ${r.error}: ${r.message}`);
  return r.value;
}
const run = async (name: string, args: Record<string, unknown> = {}, as = call) => ok(await runKeyTool(as, name, args));
const nina = () => w.scope(PEOPLE.nina);

async function learned(repo = REPO, over: Partial<ShipPathDoc> = {}) {
  const doc = storedPath({ repo, ...over });
  await writeWorkShipPath("us", ORG, doc, () => doc, w.deps);
}

/** Its pull request as the delivery line reads it. */
async function read(state: "open" | "merged") {
  const merged = state === "merged";
  const pr = { key: typedLinkKey(PR), read: { ok: true as const }, title: "Export notes", state, base: "dev", headSha: null, mergeCommit: merged ? "a".repeat(40) : null, mergedAt: merged ? MERGED : null, checks: null, pushes: { checked: 0, failing: 0 }, stamped: true, here: null, etag: {}, readAt: MERGED };
  const r = await recordWorkDelivery(
    ORG,
    t.id,
    t.region,
    () => ({ delivery: { prs: [pr], switches: [], onForUsersAt: null, onForUsersObserved: false, offForUsersAt: null, forSomeBrands: false, step: merged ? "merged" : "in_review" }, nextAt: null }),
    { source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null }, at: MERGED, day: MERGED.slice(0, 10) },
    w.deps,
  );
  if (!r.ok) throw new Error(`lane write: ${r.why}`);
}

/** Both plans saved, asked and approved, Agent can build ticked, and the pull request linked. */
beforeEach(async () => {
  __resetRateLimitState();
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_DELIVERY_ENABLED", "WORK_SHIP_PATH_ENABLED"]) vi.stubEnv(s, "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
  t = value(await addTask(await nina(), { title: "Export notes as Markdown", brandId: LUMEN_US, stage: "build" }, w.deps)).task.task;
  call = await keyCall(w, PEOPLE.nina);
  for (const [i, step] of (["plan", "build"] as const).entries()) {
    w.at(`2026-11-26T1${i}:00:00.000Z`);
    await run("save_plan", { ref: t.ref, step, title: "Export notes", text: "1. Add the route" });
    await run("ask_plan_approval", { ref: t.ref, step });
    w.at(`2026-11-26T1${i}:30:00.000Z`);
    const links = value(await taskPage(await nina(), t.ref, w.deps)).task.typedLinks;
    const planId = links.flatMap((l) => (l.kind === "plan" && l.step === step ? [l.planId!] : []))[0]!;
    value(await recordDecision(await nina(), { ref: t.ref, plan: { planId }, chosen: "a" }, w.deps));
  }
  value(await editTask(await nina(), t.ref, { agentCanBuild: true }, w.deps));
  await run("link_pull_request", { ref: t.ref, repo: REPO, number: 251 });
  w.at("2026-11-26T13:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

const everywhere = async () => [
  (await run("get_task", { ref: t.ref })).next,
  value(await taskPage(await nina(), t.ref, w.deps)).next,
  ((await agentGetWork({ tenantId: LUMEN_US, region: "us", source: "agent", userId: PEOPLE.nina.userId, role: "admin" }, { ref: String(t.ref) }, w.deps)).body as Body).task.next,
];

describe("get_task's next after a merge", () => {
  it("names the step the team usually takes, the same for the agent, the task page and Vizzy", async () => {
    await learned();
    await read("merged");
    expect(await everywhere()).toEqual([NEXT, NEXT, NEXT]);
    expect([...dashesIn(NEXT), ...aiTellsIn(NEXT)]).toEqual([]);
  });

  it("moves on when the agent logs the step it saw", async () => {
    await learned();
    await read("merged");
    await run("add_log_entry", { ref: t.ref, workstream: "Export notes", state: "done", step: "promoted", where: "main", by: "person" });
    expect((await run("get_task", { ref: t.ref })).next).toBe("Pull request 251 is merged. This team's next step, seen on 10 of 10 tasks: the code in this copy of YouGrow. Work sees when it gets here. Log what's left.");
  });

  it("stays as it was while the pull request is open and with the switch off, and with no path learned says only that it merged", async () => {
    await learned();
    await read("open");
    expect(await everywhere()).toEqual([LINKED, LINKED, LINKED]);
    await read("merged");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await everywhere()).toEqual([LINKED, LINKED, LINKED]);
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    await learned(REPO, { path: null });
    expect(await everywhere()).toEqual([JUST_MERGED, JUST_MERGED, JUST_MERGED]);
  });

  it("says where a merge was read when only the Log knows of it", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const steps = (n: number) => [logged({ kind: "merged", where: "dev", by: "person", at: at(n * 24) }), logged({ kind: "promoted", where: "main", by: "person", at: at(n * 24 + 5) })];
    await learned(REPO, { tasks: [1, 2, 3].map((n) => task(n, steps(n))) });
    expect((await run("get_task", { ref: t.ref })).next).toBe(LINKED);
    await run("add_log_entry", { ref: t.ref, workstream: "Export notes", state: "done", step: "merged", where: "dev", by: "person" });
    expect((await run("get_task", { ref: t.ref })).next).toMatch(/^The Log says this task's pull request merged\. This team's next step, seen on 3 of 3 tasks: a promotion to main\. A person merges it\. Check it hasn't happened yet\. Log what's left\.$/);
  });
});

describe("whoami", () => {
  it("says each repo's whole path in a line, and that it is never an OK", async () => {
    await learned();
    const { ships } = await run("whoami");
    expect(ships.paths).toHaveLength(1);
    expect(ships.paths[0]).toMatch(/^Lumen-Example\/notes-app, from its last 11 tasks: 1 pull request \(an agent, 11 of 11 tasks\), 2 merge into dev \(a person, /);
    expect(ships.note).toBe(SHIP_AGENT_NOTE);
  });

  it("gives at most three repos, and says when there are more", async () => {
    const names = ["site", "docs", "ios", "android"].map((n) => `lumen-example/${n}`);
    const lumen = w.control.raw("tenants", LUMEN_US)! as Body;
    w.control.seed("tenants", LUMEN_US, { ...lumen, gitConnections: { github: { ...lumen.gitConnections.github, repos: names.map((fullPath) => ({ ...lumen.gitConnections.github.repos[0], fullPath })) } } });
    for (const n of names) await learned(n);
    const { ships } = await run("whoami", {}, await keyCall(w, PEOPLE.nina));
    expect(ships.paths.map((p: string) => p.split(",")[0])).toEqual(["lumen-example/android", "lumen-example/docs", "lumen-example/ios", "1 more repo has a path: get_task names a merged task's next step."]);
  });

  it("says nothing of it with no path, for a brand without the repo, or with the switch off", async () => {
    expect(await run("whoami")).not.toHaveProperty("ships");
    await learned();
    expect(await run("whoami", {}, await keyCall(w, PEOPLE.leo))).not.toHaveProperty("ships");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "false");
    expect(await run("whoami")).not.toHaveProperty("ships");
  });

  it("answers as before when the paths can't be read", async () => {
    await learned();
    const down = { ...call, scope: { ...call.scope, organisationId: "" } };
    expect(await run("whoami", {}, down)).not.toHaveProperty("ships");
  });
});
