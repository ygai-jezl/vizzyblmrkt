import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkTask, TenantValidationError, WORK_TASKS, type NewWorkTask } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { __resetDeliveryCaches } from "@/lib/integrations/githubApp";
import { WORK_MESSAGES } from "../words";
import { aTask, aWrite, LUMEN_EU, LUMEN_US, ORG, taskId } from "../testing/fixtures";
import { makeWorld, PEOPLE, type World } from "../testing/world";
import type { TypedLink, WorkTask } from "../types";
import { checkDeliveryNow, CHECK_NOW_DEADLINE_MS, type CheckNowDeps } from "./checkNow";

/**
 * Check now (ADR-0038) on Lumen's made-up world, with a fake GitHub. Nina owns Lumen; Sam is a
 * member who sees Lumen Notes only. No real people, repos or installations.
 */

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP = { appId: "12345", privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
const NOW = "2026-12-01T12:00:00.000Z";
const HEAD = "b".repeat(40);
const PR: TypedLink = { kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 118 };
const ALL_READS = { metadata: "read", contents: "read", pull_requests: "read", checks: "read", statuses: "read" };

let w: World;
let calls: string[];
let installPerms: Record<string, string>;
let hang: boolean;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fakeFetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const path = new URL(String(input)).pathname;
  calls.push(`${init?.method ?? "GET"} ${path}`);
  if (hang) {
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })));
    });
  }
  if (path === "/app") return Promise.resolve(json({ permissions: ALL_READS }));
  if (path === "/app/installations/7") return Promise.resolve(json({ account: { login: "lumen-example", type: "Organization" }, permissions: installPerms }));
  if (path === "/app/installations/7/access_tokens") return Promise.resolve(json({ token: "tok", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201));
  if (path === "/repos/acme/yougrow/pulls/118") {
    return Promise.resolve(json({ state: "open", draft: false, merged: false, title: "Shared notebooks", body: "", head: { sha: HEAD }, base: { ref: "main", repo: { private: false } } }));
  }
  if (path.endsWith("/check-runs")) return Promise.resolve(json({ total_count: 0, check_runs: [] }));
  if (path.endsWith("/check-suites")) return Promise.resolve(json({ total_count: 0, check_suites: [] }));
  if (path.endsWith("/status")) return Promise.resolve(json({ state: "pending", total_count: 0, statuses: [] }));
  return Promise.resolve(json({ message: "unexpected" }, 500));
}) as typeof fetch;

let ref = 100;
async function addTask(over: Partial<NewWorkTask> = {}): Promise<WorkTask> {
  ref += 1;
  return (await createWorkTask(aTask({ id: taskId(), ref, typedLinks: [PR], ...over }), aWrite(), w.deps, { watchDelivery: true })).task;
}

function deps(over: Partial<CheckNowDeps> = {}): CheckNowDeps {
  return {
    ...w.deps,
    fetch: fakeFetch,
    app: APP,
    facts: { commit: null, repo: "acme/yougrow", branch: null, from: "none", switches: new Set() },
    copyId: "local",
    heldBack: () => false,
    ...over,
  };
}

beforeEach(() => {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("LOOPS_SOURCE_REPO", "");
  __resetDeliveryCaches();
  __resetRateLimitState();
  w = makeWorld(NOW);
  calls = [];
  installPerms = ALL_READS;
  hang = false;
  const lumen = w.control.raw("tenants", LUMEN_US)!;
  w.control.seed("tenants", LUMEN_US, {
    ...lumen,
    gitConnections: { github: { provider: "github", kind: "app", installationId: 7, connectedAt: NOW, seenRepos: { repos: [{ id: 101, fullPath: "acme/yougrow" }], takenAt: NOW } } },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Check now", () => {
  it("reads the task now and answers with its narrow line, written as check_now", async () => {
    const t = await addTask();
    const r = await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps());
    expect(r).toMatchObject({ ok: true, value: { ref: t.ref, delivery: { step: "in_review", prs: [{ number: 118, state: "open", title: "Shared notebooks" }] } } });
    const stored = w.us.raw(WORK_TASKS, t.id)!;
    expect(stored).toMatchObject({ delivery: { step: "in_review" } });
    // Never the stored line: no ETags, commit ids or read times beyond when it was checked.
    expect(JSON.stringify(r)).not.toMatch(/etag|headSha|readAt|deliveryNextAt/);
  });

  it("is refused while the switch is off", async () => {
    const t = await addTask();
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    expect(await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps())).toMatchObject({ ok: false, status: 404, error: "delivery_off" });
    expect(calls).toEqual([]);
  });

  it("never checks a task the person can't see", async () => {
    const t = await addTask({ brandId: LUMEN_EU, addedFrom: LUMEN_EU, region: "eu" });
    expect(await checkDeliveryNow(await w.scope(PEOPLE.sam), t.ref, deps())).toMatchObject({ ok: false, status: 404, error: "not_found" });
    expect(await checkDeliveryNow(await w.scope(PEOPLE.sam), 9999, deps())).toMatchObject({ ok: false, status: 404 });
    expect(calls).toEqual([]);
  });

  it("allows once a minute per task, with its words", async () => {
    const t = await addTask();
    const nina = await w.scope(PEOPLE.nina);
    expect((await checkDeliveryNow(nina, t.ref, deps())).ok).toBe(true);
    const again = await checkDeliveryNow(nina, t.ref, deps());
    expect(again).toEqual({ ok: false, status: 429, error: "delivery_too_soon", message: WORK_MESSAGES.delivery_too_soon });
    w.at("2026-12-01T12:01:30.000Z");
    expect((await checkDeliveryNow(nina, t.ref, deps())).ok).toBe(true);
  });

  it("allows 30 an hour per organisation", async () => {
    const nina = await w.scope(PEOPLE.nina);
    const tasks = [];
    for (let i = 0; i < 31; i += 1) tasks.push(await addTask({ typedLinks: [] }));
    for (const t of tasks.slice(0, 30)) expect(await checkDeliveryNow(nina, t.ref, deps())).toMatchObject({ ok: true, value: { delivery: null } });
    expect(await checkDeliveryNow(nina, tasks[30]!.ref, deps())).toMatchObject({ ok: false, status: 429, error: "delivery_org_busy" });
  });

  it("refuses with no GitHub call while GitHub has asked to slow down, before any limit counts", async () => {
    const t = await addTask();
    const raw = w.us.raw(WORK_TASKS, t.id)!;
    const until = "2026-12-01T12:20:00.000Z";
    w.us.seed(WORK_TASKS, t.id, {
      ...raw,
      delivery: {
        prs: [{ key: "pr:github:acme/yougrow#118", read: { ok: false, why: "slow_down", since: NOW, until }, title: null, state: null, base: null, headSha: null, mergeCommit: null, mergedAt: null, checks: null, pushes: { checked: 0, failing: 0 }, stamped: null, here: null, etag: {}, readAt: NOW }],
        switches: [],
        onForUsersAt: null,
        onForUsersObserved: false,
        offForUsersAt: null,
        forSomeBrands: false,
        step: null,
      },
    });
    const limit = vi.fn(async () => false);
    expect(await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps({ limit }))).toMatchObject({ ok: false, status: 429, error: "delivery_slow_down" });
    expect(calls).toEqual([]);
    expect(limit).not.toHaveBeenCalled();
    // Once GitHub's time has passed, it reads.
    w.at("2026-12-01T12:21:00.000Z");
    expect((await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps({ limit }))).ok).toBe(true);
  });

  it("gives the GitHub account to owners and admins only", async () => {
    installPerms = { metadata: "read", contents: "read" };
    const t = await addTask();
    const nina = await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps());
    expect(nina).toMatchObject({ ok: true, value: { delivery: { prs: [{ waiting: { why: "permission" }, account: "lumen-example" }] } } });
    w.at("2026-12-01T12:05:00.000Z");
    const sam = await checkDeliveryNow(await w.scope(PEOPLE.sam), t.ref, deps());
    expect(sam).toMatchObject({ ok: true, value: { delivery: { prs: [{ waiting: { why: "permission" } }] } } });
    expect(JSON.stringify(sam)).not.toContain("lumen-example");
  });

  it("answers with the line as it was when its write fails", async () => {
    const t = await addTask();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(w.us, "runTransaction").mockRejectedValue(new TenantValidationError("bad_work:delivery:prs.0.title"));
    const r = await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps());
    expect(r).toMatchObject({ ok: true, value: { ref: t.ref, delivery: { step: null, prs: [{ number: 118, state: null }] } } });
  });

  it("stops at its deadline with no error recorded, and the lane reads it on its next run", async () => {
    expect(CHECK_NOW_DEADLINE_MS).toBe(8_000);
    const t = await addTask();
    hang = true;
    const started = Date.now();
    const r = await checkDeliveryNow(await w.scope(PEOPLE.nina), t.ref, deps({ deadlineMs: 2_500 }));
    expect(Date.now() - started).toBeLessThan(5_000);
    // Its own deadline, not GitHub: nothing waits, and nothing was read.
    expect(r).toMatchObject({ ok: true, value: { delivery: { prs: [{ waiting: null, state: null }] } } });
    const stored = w.us.raw(WORK_TASKS, t.id) as unknown as WorkTask;
    expect(stored.organisationId).toBe(ORG);
    expect(stored.delivery?.prs.every((p) => p.read.ok)).toBe(true);
    expect(stored.deliveryNextAt).toBe(new Date(Date.parse(NOW) + 60_000).toISOString());
  });
});
