import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_EU, LUMEN_US } from "@/lib/work/testing/fixtures";
import { WORK_MESSAGES } from "@/lib/work/words";

// Check now (WORK_DELIVERY_ENABLED, ADR-0038): the switch (404 while off, before the session is
// read), then Work's gate (origin, WORK_ENABLED, sign in, who the person is in Work), then a ref.
// Lumen [made up] has Lumen Notes (United States), whose GitHub App installation lists
// acme/yougrow, and Lumen Europe; Nina owns it, Sam is a member of Lumen Notes. GitHub is a fake.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }) }) }));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { POST } = await import("./route");
const { addTask } = await import("@/lib/work/service");
const { __resetRateLimitState } = await import("@/lib/tenant/rateLimit");
const { __resetDeliveryCaches } = await import("@/lib/integrations/githubApp");
const { WORK_TASKS } = await import("@/lib/tenant");

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;
const HEAD = "b".repeat(40);
const ALL_READS = { metadata: "read", contents: "read", pull_requests: "read", checks: "read", statuses: "read" };
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

let w: World;
let calls: string[];
const as = (ctx: unknown) => session.getAdminContext.mockResolvedValue(ctx);
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function req(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/admin/work/delivery`, {
    method: "POST",
    headers: { "content-type": "application/json", host: HOST, origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const github = vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const path = new URL(String(input)).pathname;
  calls.push(`${init?.method ?? "GET"} ${path}`);
  if (path === "/app") return reply({ permissions: ALL_READS });
  if (path === "/app/installations/7") return reply({ account: { login: "lumen-example", type: "Organization" }, permissions: ALL_READS });
  if (path === "/app/installations/7/access_tokens") return reply({ token: "tok", expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201);
  if (path === "/repos/acme/yougrow/pulls/118") return reply({ state: "open", draft: false, merged: false, title: "Shared notebooks", body: "Work task: 1", head: { sha: HEAD }, base: { ref: "main", repo: { private: false } } });
  if (path.endsWith("/check-runs")) return reply({ total_count: 0, check_runs: [] });
  if (path.endsWith("/check-suites")) return reply({ total_count: 0, check_suites: [] });
  if (path.endsWith("/status")) return reply({ state: "pending", total_count: 0, statuses: [] });
  return reply({ message: "unexpected" }, 500);
});

/** As in production, the United States regional database is (default), the control plane's. */
const deps = () => ({ ...w.deps, regionDb: (r: "us" | "eu" | "asia") => (r === "us" ? w.control : w.dbOf(r)) });

async function addTaskAs(body: Parameters<typeof addTask>[1], who = PEOPLE.nina) {
  const r = await addTask(await w.scope(who), body, deps());
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value.task.task;
}
const addPrTask = () => addTaskAs({ title: "Shared notebooks", typedLinks: [{ kind: "pull_request", provider: "github", repo: "acme/yougrow", number: 118 }] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
  vi.stubEnv("LOOPS_SOURCE_REPO", "acme/yougrow");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("GITHUB_APP_ID", "12345");
  vi.stubEnv("GITHUB_APP_SLUG", "yougrow-example");
  vi.stubEnv("GITHUB_APP_CLIENT_ID", "client-example");
  vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "secret-example");
  vi.stubEnv("GITHUB_APP_PRIVATE_KEY", privateKey.export({ format: "pem", type: "pkcs8" }).toString());
  vi.stubGlobal("fetch", github);
  vi.spyOn(console, "info").mockImplementation(() => {});
  __resetRateLimitState();
  __resetDeliveryCaches();
  calls = [];
  w = makeWorld(new Date().toISOString());
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  const lumen = w.control.raw("tenants", LUMEN_US)!;
  w.control.seed("tenants", LUMEN_US, {
    ...lumen,
    gitConnections: { github: { provider: "github", kind: "app", installationId: 7, connectedAt: new Date().toISOString(), seenRepos: { repos: [{ id: 101, fullPath: "acme/yougrow" }], takenAt: new Date().toISOString() } } },
  });
  as(PEOPLE.nina);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Check now with the switch off", () => {
  it.each([
    ["WORK_DELIVERY_ENABLED off", { WORK_DELIVERY_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("answers 404 before the session is read, signed out or not (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    as(null);
    const r = await POST(req({ ref: 1 }));
    expect(r.status).toBe(404);
    expect(await json(r)).toEqual({ error: "not_found" });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe("Check now's gate and body", () => {
  it("refuses another site's request, then a signed out one", async () => {
    expect((await POST(req({ ref: 1 }, { origin: "https://evil.test" }))).status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    as(null);
    expect((await POST(req({ ref: 1 }))).status).toBe(401);
  });

  it("takes a ref only, never an organisation, a brand or a region", async () => {
    for (const body of [{}, { ref: 0 }, { ref: "1" }, { ref: 1, organisationId: "org_other" }, { ref: 1, region: "eu" }, "not json", { ref: 1, pad: "x".repeat(2_000) }]) {
      const r = await POST(req(body));
      expect(r.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});

describe("Check now", () => {
  it("reads the task on GitHub now and answers with its narrow line", async () => {
    const t = await addPrTask();
    const r = await POST(req({ ref: t.ref }));
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body).toMatchObject({ ref: t.ref, delivery: { step: "in_review", prs: [{ number: 118, state: "open", title: "Shared notebooks", stamped: true }] } });
    expect(JSON.stringify(body)).not.toMatch(/etag|headSha|readAt|deliveryNextAt|bbbbbbbb/);
    expect(calls).toContain("GET /repos/acme/yougrow/pulls/118");
    expect(w.control.raw(WORK_TASKS, t.id)).toMatchObject({ delivery: { step: "in_review" } });
  });

  it("never checks a task the person can't see", async () => {
    const t = await addTaskAs({ title: "Cookie notice in German", brandId: LUMEN_EU });
    as(PEOPLE.sam);
    const r = await POST(req({ ref: t.ref }));
    expect(r.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("allows once a minute per task, with its words", async () => {
    const t = await addPrTask();
    expect((await POST(req({ ref: t.ref }))).status).toBe(200);
    const again = await POST(req({ ref: t.ref }));
    expect(again.status).toBe(429);
    expect(await json(again)).toEqual({ error: "delivery_too_soon", message: WORK_MESSAGES.delivery_too_soon });
  });

  it("allows 30 an hour per organisation", async () => {
    const refs: number[] = [];
    for (let i = 0; i < 31; i += 1) refs.push((await addTaskAs({ title: `Task ${i}` })).ref);
    for (const ref of refs.slice(0, 30)) expect((await POST(req({ ref }))).status).toBe(200);
    const busy = await POST(req({ ref: refs[30] }));
    expect(busy.status).toBe(429);
    expect(await json(busy)).toEqual({ error: "delivery_org_busy", message: WORK_MESSAGES.delivery_org_busy });
  });

  it("refuses with no GitHub call while GitHub has asked YouGrow to slow down", async () => {
    const t = await addPrTask();
    const now = new Date().toISOString();
    const until = new Date(Date.now() + 20 * 60_000).toISOString();
    w.control.seed(WORK_TASKS, t.id, {
      ...w.control.raw(WORK_TASKS, t.id)!,
      delivery: {
        prs: [{ key: "pr:github:acme/yougrow#118", read: { ok: false, why: "slow_down", since: now, until }, title: null, state: null, base: null, headSha: null, mergeCommit: null, mergedAt: null, checks: null, pushes: { checked: 0, failing: 0 }, stamped: null, here: null, etag: {}, readAt: now }],
        switches: [],
        onForUsersAt: null,
        onForUsersObserved: false,
        offForUsersAt: null,
        forSomeBrands: false,
        step: null,
      },
    });
    const r = await POST(req({ ref: t.ref }));
    expect(r.status).toBe(429);
    expect(await json(r)).toEqual({ error: "delivery_slow_down", message: WORK_MESSAGES.delivery_slow_down });
    expect(calls).toEqual([]);
  });
});
