import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELIVERY_COPY, listWorkLog, recordWorkDelivery, type NewDeliveryRow, type WorkWrite } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { addTask, type ChangeDone } from "./service";
import type { WorkResult } from "./result";
import { listScreen, logScreen, taskScreen } from "./screens";
import { makeWorld, PEOPLE, REPO, type World } from "./testing/world";
import { ORG } from "./testing/fixtures";
import type { TypedLink, WorkDelivery, WorkTask } from "./types";
import { DELIVERY_WORDS, permissionLine } from "./delivery/words";
import { deliveryRowWords } from "./delivery/view";
import { rowForViewer } from "./log";

/**
 * Work's screens with the delivery line (ADR-0038): the list's chips and its one access line, the
 * task page's line and this copy's repo and commit, and the Log's delivery rows, each only while
 * WORK_DELIVERY_ENABLED is on. Lumen [made up]: Nina owns it, Sam is a member of Lumen Notes, whose
 * repo is this copy's own here (LOOPS_SOURCE_REPO). Made-up repos and commits only.
 */

const NOW = "2026-11-20T15:00:00.000Z";
const SHA = "e".repeat(40);
const COMMIT = "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d";
const PR: TypedLink = { kind: "pull_request", provider: "github", repo: REPO, number: 118 };

let w: World;
beforeEach(() => {
  w = makeWorld(NOW);
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("LOOPS_SOURCE_REPO", REPO);
  vi.stubEnv("K_SERVICE", "");
});
afterEach(() => vi.unstubAllEnvs());

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const add = async (body: Parameters<typeof addTask>[1], who: TenantContext = PEOPLE.nina) => value<ChangeDone>(await addTask(await w.scope(who), body, w.deps)).task.task;
const lane = (at: string): WorkWrite => ({ source: { who: { kind: "system", id: null }, tool: "delivery_lane", session: null }, at, day: at.slice(0, 10) });

function aLine(over: Partial<WorkDelivery["prs"][number]> = {}, line: Partial<WorkDelivery> = {}): WorkDelivery {
  return {
    prs: [
      {
        key: `pr:github:${REPO.toLowerCase()}#118`,
        read: { ok: true },
        title: "Shared notebooks",
        state: "open",
        base: "main",
        headSha: SHA,
        mergeCommit: null,
        mergedAt: null,
        checks: null,
        pushes: { checked: 0, failing: 0 },
        stamped: true,
        here: null,
        etag: { pr: 'W/"1"' },
        readAt: "2026-11-20T14:50:00.000Z",
        ...over,
      },
    ],
    switches: [],
    onForUsersAt: null,
    onForUsersObserved: false,
    offForUsersAt: null,
    forSomeBrands: false,
    step: "in_review",
    ...line,
  };
}

async function writeLine(t: WorkTask, line: WorkDelivery, rows: NewDeliveryRow[] = []) {
  const r = await recordWorkDelivery(ORG, t.id, t.region, () => ({ delivery: line, nextAt: "2026-11-20T16:00:00.000Z", rows }), lane(NOW), w.deps);
  if (!r.ok) throw new Error(`lane write: ${r.why}`);
}

describe("the list with the delivery line", () => {
  it("says where each pull request is on its chip, and #118 with the switch off", async () => {
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] });
    await writeLine(t, aLine());
    const on = await listScreen(await w.scope(PEOPLE.nina), new URLSearchParams(), w.deps);
    expect(on.workDelivery).toBe(true);
    expect(on.rows.find((r) => r.ref === t.ref)!.prs).toEqual(["PR 118 · In review"]);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const off = await listScreen(await w.scope(PEOPLE.nina), new URLSearchParams(), w.deps);
    expect(off.workDelivery).toBe(false);
    expect(off.rows.find((r) => r.ref === t.ref)!.prs).toEqual(["#118"]);
    expect(off.deliveryAccess).toBeNull();
  });

  it("shows owners and admins one line when GitHub won't let Work read, and members none", async () => {
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] });
    await writeLine(t, aLine({ read: { ok: false, why: "permission", since: NOW, account: "lumen-example" } }, { step: null }));
    const nina = await listScreen(await w.scope(PEOPLE.nina), new URLSearchParams(), w.deps);
    expect(nina.deliveryAccess).toBe(permissionLine("lumen-example"));
    expect(nina.rows.find((r) => r.ref === t.ref)!.prs).toEqual(["PR 118 · Waiting"]);
    const sam = await listScreen(await w.scope(PEOPLE.sam), new URLSearchParams(), w.deps);
    expect(sam.deliveryAccess).toBeNull();
    expect(JSON.stringify(sam)).not.toContain("lumen-example");
    await writeLine(t, aLine({ read: { ok: false, why: "app_missing", since: NOW } }, { step: null }));
    expect((await listScreen(await w.scope(PEOPLE.nina), new URLSearchParams(), w.deps)).deliveryAccess).toBe(DELIVERY_WORDS.appMissing);
  });
});

describe("the task page with the delivery line", () => {
  it("draws the line and says where the measure looks from, and has none with the switch off", async () => {
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] });
    await writeLine(t, aLine());
    const on = (await taskScreen(await w.scope(PEOPLE.nina), t.ref, w.deps))!;
    expect(on.workDelivery).toBe(true);
    expect(on.delivery).toMatchObject({ step: "In review", measureFrom: "on_for_users", checked: "Checked on GitHub 10 minutes ago." });
    expect(on.delivery!.prs[0]!.rungs.map((r) => r.state)).toEqual(["skip", "done", "now", "next", "next", "next", "skip"]);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const off = (await taskScreen(await w.scope(PEOPLE.nina), t.ref, w.deps))!;
    expect(off).toMatchObject({ workDelivery: false, delivery: null });
    expect(off.page).not.toHaveProperty("delivery");
  });

  it("names this copy's repo and commit to owners and admins only", async () => {
    w.control.seed(DELIVERY_COPY, "local", { commit: COMMIT, repo: REPO.toLowerCase(), provider: "github", branch: "main", from: "file", since: null, seenAt: NOW });
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] }, PEOPLE.sam);
    await writeLine(t, aLine());
    const nina = (await taskScreen(await w.scope(PEOPLE.nina), t.ref, w.deps))!;
    expect(nina.delivery!.copyLine).toBe("This copy runs lumen-example/notes-app at commit 1a2b3c4 on main. It reads that from .build-commit.");
    // Only the line goes to the browser: never the copy's raw build values.
    expect(nina).not.toHaveProperty("deliveryCopy");
    expect(JSON.stringify(nina)).not.toContain(COMMIT);
    const sam = (await taskScreen(await w.scope(PEOPLE.sam), t.ref, w.deps))!;
    expect(sam.delivery!.copyLine).toBeNull();
    expect(JSON.stringify(sam)).not.toContain(COMMIT.slice(0, 7));
    // The stored line never reaches a screen, only its narrow summary and view.
    expect(JSON.stringify(nina)).not.toMatch(/etag|headSha|deliveryNextAt/);
  });

  it("has no line for a task with no pull request", async () => {
    const t = await add({ title: "Price list" });
    expect((await taskScreen(await w.scope(PEOPLE.nina), t.ref, w.deps))!).toMatchObject({ workDelivery: true, delivery: null });
  });
});

describe("the Log with the delivery line", () => {
  it("lists the line's moves while the switch is on, and leaves them out while it is off", async () => {
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] });
    await writeLine(t, aLine({ state: "merged", mergeCommit: SHA, mergedAt: NOW }, { step: "merged" }), [{ moment: "merged", before: "open", after: "merged", detail: { pr: { provider: "github", repo: REPO, number: 118 }, sha: SHA } }]);
    const on = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    const moved = on.ok ? on.screen.day.moved.find((m) => m.taskId === t.id)! : null;
    expect(moved!.rows.map((r) => r.kind)).toEqual(["change", "delivery"]);
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    const off = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    expect(off.ok && off.screen.day.moved.find((m) => m.taskId === t.id)!.rows.map((r) => r.kind)).toEqual(["change"]);
    expect(JSON.stringify(off)).not.toContain('"delivery"');
  });

  it("sends a delivery row's pull request and counts, never a commit id or GitHub's time", async () => {
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] });
    const COPY_COMMIT = "c".repeat(40);
    await writeLine(t, aLine({ state: "merged", mergeCommit: SHA, mergedAt: NOW }, { step: "merged" }), [
      { moment: "merged", before: "open", after: "merged", detail: { pr: { provider: "github", repo: REPO, number: 118 }, sha: SHA, githubAt: NOW } },
      { moment: "checks", before: null, after: "passing", detail: { pr: { provider: "github", repo: REPO, number: 118 }, sha: SHA, passed: 3, failed: 0 } },
      { moment: "on_for_users", before: "off", after: "on", detail: { pr: null, switches: ["SHARED_NOTEBOOKS_ENABLED"], commit: COPY_COMMIT, forSomeBrands: false } },
    ]);
    // Nina is an owner, not one of this copy's operators.
    const day = await logScreen(await w.scope(PEOPLE.nina), null, w.deps);
    const rows = day.ok ? day.screen.day.moved.find((m) => m.taskId === t.id)!.rows.filter((r) => r.kind === "delivery") : [];
    const details = rows.map((r) => (r.kind === "delivery" ? r.detail : null));
    expect(details).toHaveLength(3);
    expect(details).toEqual(
      expect.arrayContaining([
        { pr: { provider: "github", repo: REPO, number: 118 } },
        { pr: { provider: "github", repo: REPO, number: 118 }, passed: 3, failed: 0 },
        { pr: null, switches: ["SHARED_NOTEBOOKS_ENABLED"], forSomeBrands: false },
      ]),
    );
    expect(JSON.stringify(day)).not.toContain(SHA);
    expect(JSON.stringify(day)).not.toContain(COPY_COMMIT);
  });

  it("sends a move in or out of this copy with where the code is, never this copy's commit, to anyone not an operator", async () => {
    // Sam's brand's task, so the owner and the member both see it.
    const t = await add({ title: "Shared notebooks", typedLinks: [PR] }, PEOPLE.sam);
    const COPY_COMMIT = "c".repeat(40);
    const NEXT_COMMIT = "d".repeat(40);
    const pr = { provider: "github" as const, repo: REPO, number: 118 };
    await writeLine(t, aLine({ state: "merged", mergeCommit: SHA, mergedAt: NOW }, { step: "merged" }), [
      { moment: "in_this_copy", before: "not_yet", after: COPY_COMMIT.slice(0, 12), detail: { pr, commit: COPY_COMMIT } },
      { moment: "left_this_copy", before: COPY_COMMIT.slice(0, 12), after: NEXT_COMMIT.slice(0, 12), detail: { pr, commit: NEXT_COMMIT } },
    ]);
    for (const person of [PEOPLE.nina, PEOPLE.sam]) {
      const day = await logScreen(await w.scope(person), null, w.deps);
      const rows = day.ok ? day.screen.day.moved.find((m) => m.taskId === t.id)!.rows.filter((r) => r.kind === "delivery") : [];
      // Both written in one go: the Log orders them by id.
      expect(rows.map((r) => (r.kind === "delivery" ? [r.moment, r.before, r.after] : null))).toEqual(
        expect.arrayContaining([
          ["in_this_copy", "not_yet", "here"],
          ["left_this_copy", "here", "left"],
        ]),
      );
      expect(rows.map((r) => (r.kind === "delivery" ? deliveryRowWords(r) : "")).sort()).toEqual(["saw pull request 118 in this copy", "saw pull request 118 leave this copy"]);
      const sent = JSON.stringify(day);
      for (const c of [COPY_COMMIT, NEXT_COMMIT]) expect(sent).not.toContain(c.slice(0, 7));
    }
    // An operator reads the stored row as it is.
    const stored = (await listWorkLog(ORG, { from: "2026-11-01T00:00:00.000Z", to: "2026-12-31T00:00:00.000Z" }, w.deps)).rows.find((r) => r.kind === "delivery" && r.moment === "left_this_copy")!;
    expect(rowForViewer({ operator: true }, stored)).toEqual(stored);
  });
});
