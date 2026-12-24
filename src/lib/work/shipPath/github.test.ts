import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetDeliveryCaches, DELIVERY_TOKEN_PERMISSIONS } from "@/lib/integrations/githubApp";
import type { WorkStores } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { newAccessRun } from "../delivery/access";
import { readShipGithub, SHIP_GITHUB, type ShipGithubDeps, type ShipGithubInput } from "./github";

/**
 * How you ship's read of a repo against fake databases and a fake GitHub. Made up throughout:
 * Lumen's notes app, with a dev branch carried on to main. No real people, repos or installations.
 */

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP = { appId: "12345", privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
const NOW = Date.parse("2026-11-25T12:10:00.000Z");
const T0 = "2026-11-01T00:00:00.000Z";
const ORG = "org_ten_lumen";
const LUMEN = "ten_lumen";
const SITE = "ten_lumen_site";
const REPO = { provider: "github" as const, repo: "Lumen-Example/notes-app" };
const READS = { metadata: "read", contents: "read", pull_requests: "read", checks: "read", statuses: "read" };
const sha = (n: number) => n.toString(16).padStart(40, "0");

let control: FakeFirestore;
let stores: WorkStores;
let gh: {
  appPerms: Record<string, string>;
  perms: Record<string, string>;
  pages: Array<Array<Record<string, unknown>>>;
  /** What each commit ran: check runs with how each ended, then status contexts. */
  ran: Map<string, { runs?: Array<[string, string]>; contexts?: string[] }>;
  /** Requests left, by call: the last one stands for every call after. */
  left: number[];
  /** A path that answers a status instead. */
  fail: { match: RegExp; status: number } | null;
  calls: string[];
};

const fakeFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  const p = url.pathname;
  const reads = gh.calls.filter((c) => c.includes("/repos/")).length;
  gh.calls.push(`${init?.method ?? "GET"} ${p}${url.search}`);
  const left = p.startsWith("/repos/") ? (gh.left[Math.min(reads, gh.left.length - 1)] ?? 4900) : 4900;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NOW / 1000 + 3600) } });
  if (gh.fail?.match.test(`${p}${url.search}`)) return json({ message: "no" }, gh.fail.status);
  if (p === "/app") return json({ id: 12345, permissions: gh.appPerms });
  if (/^\/app\/installations\/\d+$/.test(p)) return json({ account: { login: "lumen-example", type: "Organization" }, permissions: gh.perms });
  if (/^\/app\/installations\/\d+\/access_tokens$/.test(p)) return json({ token: "ghs_ship", expires_at: new Date(NOW + 3_600_000).toISOString() }, 201);
  if (/^\/repos\/Lumen-Example\/notes-app\/pulls$/.test(p)) return json(gh.pages[Number(url.searchParams.get("page")) - 1] ?? []);
  const m = /\/commits\/([0-9a-f]{40})\/(check-runs|status)$/.exec(p);
  if (m) {
    const c = gh.ran.get(m[1]!) ?? {};
    if (m[2] === "check-runs") return json({ total_count: c.runs?.length ?? 0, check_runs: (c.runs ?? []).map(([name, conclusion]) => ({ name, status: "completed", conclusion, output: { text: "Secret log" } })) });
    return json({ total_count: c.contexts?.length ?? 0, statuses: (c.contexts ?? []).map((context) => ({ context, state: "success", target_url: "https://ci.example.com/secret" })) });
  }
  return json({ message: "unexpected" }, 500);
}) as typeof fetch;

/** A merged pull request as GitHub lists it, with fields this read must never keep. */
const merged = (n: number, head: string, base: string, at: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: n,
  title: `Secret title ${n}`,
  body: "Secret plans",
  user: { login: "sam-example" },
  created_at: "2026-11-20T08:00:00Z",
  merged_at: at,
  merge_commit_sha: sha(n),
  updated_at: at,
  head: { ref: head, repo: { id: 101 } },
  base: { ref: base, repo: { id: 101 } },
  ...over,
});

function brand(id: string, github: Record<string, unknown> | null) {
  control.seed("tenants", id, {
    tenantName: id,
    rootDomain: `${id}.example`,
    ownerId: "uid_nina",
    status: "active",
    region: "us",
    allowedOrigins: [],
    createdAt: T0,
    updatedAt: T0,
    timeZone: "Europe/London",
    organisationId: ORG,
    orgPlan: "self_hosted",
    ...(github ? { gitConnections: { github: { provider: "github", connectedAt: T0, ...github } } } : {}),
  });
}
const connected = { kind: "app", installationId: 9, seenRepos: { repos: [{ id: 101, fullPath: "lumen-example/notes-app" }], takenAt: T0 } };
const of = (brandId: string) => ({ organisationId: ORG, brandId, addedFrom: brandId });
const input = (over: Partial<ShipGithubInput> = {}): ShipGithubInput => ({ repo: REPO, readAs: [of(LUMEN)], since: "2026-11-10T00:00:00.000Z", deadlineMs: NOW + 60_000, ...over });
const read = (over: Partial<ShipGithubInput> = {}, deps: Partial<ShipGithubDeps> = {}) => readShipGithub(newAccessRun(stores), input(over), { app: APP, fetch: fakeFetch, clock: () => NOW, ...deps });

beforeEach(() => {
  __resetDeliveryCaches();
  control = new FakeFirestore();
  stores = { controlDb: control } as WorkStores;
  control.seed("organisations", ORG, { name: "Lumen", plan: "self_hosted", planSince: T0, brandIds: [LUMEN, SITE], ownerIds: ["uid_nina"], createdBy: "uid_nina", createdAt: T0, updatedAt: T0 });
  brand(LUMEN, connected);
  brand(SITE, null);
  const checks: Array<[string, string]> = [["Unit tests", "success"], ["Lint", "failure"]];
  gh = {
    appPerms: { ...READS },
    perms: { ...READS },
    pages: [
      [
        merged(14, "promote/dev-2", "main", "2026-11-24T12:00:00Z"),
        merged(13, "feat/c", "dev", "2026-11-24T10:00:00Z"),
        merged(12, "promote/dev-1", "main", "2026-11-22T12:00:00Z"),
        merged(11, "feat/b", "dev", "2026-11-22T10:00:00Z"),
        merged(10, "feat/a", "dev", "2026-11-21T10:00:00Z"),
      ],
    ],
    ran: new Map<string, { runs?: Array<[string, string]>; contexts?: string[] }>([
      [sha(14), { runs: [...checks, ["Release build", "success"]], contexts: ["deploy/production"] }],
      // A name on one of a branch's merges alone is an odd day, never what the branch runs.
      [sha(12), { runs: [...checks, ["Release build", "success"], ["Try the new runner", "success"]], contexts: ["deploy/production"] }],
      // The release job is in the workflow for dev too, and GitHub skips it there.
      ...[13, 11, 10].map((n): [string, { runs: Array<[string, string]> }] => [sha(n), { runs: [...checks, ["Release build", "skipped"]] }]),
    ]),
    left: [4900],
    fail: null,
    calls: [],
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("reading how a repo ships", () => {
  it("gives when each pull request opened and merged, and the checks one branch alone runs, and nothing else", async () => {
    const r = await read();
    expect(r).toEqual({
      ok: true,
      from: null,
      pulls: [
        [14, "promote/dev-2", "main", "2026-11-24T12:00:00.000Z"],
        [13, "feat/c", "dev", "2026-11-24T10:00:00.000Z"],
        [12, "promote/dev-1", "main", "2026-11-22T12:00:00.000Z"],
        [11, "feat/b", "dev", "2026-11-22T10:00:00.000Z"],
        [10, "feat/a", "dev", "2026-11-21T10:00:00.000Z"],
      ].map(([number, headRef, base, mergedAt]) => ({ number, headRef, headInRepo: true, base, createdAt: "2026-11-20T08:00:00.000Z", mergedAt })),
      checks: [
        { branch: "dev", names: [] },
        { branch: "main", names: ["Release build", "deploy/production"] },
      ],
    });
    expect(JSON.stringify(r)).not.toMatch(/Secret|sam-example/);
  });

  it("never takes a promotion's own checks for the ones its source branch runs", async () => {
    // dev's newest merge is the head of the promotion that carries it, so GitHub ran main's checks on it too.
    const promoted = (n: number, head: number) => merged(n, `promote/dev-${n}`, "main", `2026-11-24T${n}:00:00Z`, { head: { ref: `promote/dev-${n}`, sha: sha(head), repo: { id: 101 } } });
    const work = (n: number) => merged(n, `feat/${n}`, "dev", `2026-11-2${n - 9}T10:00:00Z`);
    const ran = (n: number, ...names: string[]): [string, { runs: Array<[string, string]> }] => [sha(n), { runs: ["Unit tests", ...names].map((name) => [name, "success"]) }];
    gh.pages = [[promoted(21, 13), promoted(20, 12), work(13), work(12), work(11), work(10)]];
    gh.ran = new Map([ran(21, "Release build"), ran(20, "Release build"), ran(13, "Try dev", "Promotion checks"), ran(12, "Try dev", "Promotion checks"), ran(11, "Try dev"), ran(10, "Try dev")]);
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: ["Try dev"] }, { branch: "main", names: ["Release build"] }] });
    expect(gh.calls.filter((c) => c.includes(`/commits/${sha(13)}/`) || c.includes(`/commits/${sha(12)}/`))).toEqual([]);

    // With every merge into dev promoted by itself, what they ran only says what isn't main's alone.
    gh.pages = [[promoted(21, 13), promoted(20, 12), work(13), work(12)]];
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: [] }, { branch: "main", names: ["Release build"] }] });
  });

  it("leaves the checks as they were when a branch has no merge commit to read", async () => {
    gh.pages = [[merged(14, "promote/dev-2", "main", "2026-11-24T12:00:00Z", { merge_commit_sha: null }), merged(13, "feat/c", "dev", "2026-11-24T10:00:00Z")]];
    expect(await read()).toMatchObject({ ok: true, checks: null });
  });

  it("asks with the delivery token for the one repo, and never for code", async () => {
    const bodies: unknown[] = [];
    const spy = (async (u: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      return fakeFetch(u, init);
    }) as typeof fetch;
    await read({}, { fetch: spy });
    expect(bodies).toEqual([{ repository_ids: [101], permissions: DELIVERY_TOKEN_PERMISSIONS }]);
    expect(gh.calls.some((c) => /contents|\/git\//.test(c))).toBe(false);
    // One page, then 3 merges into dev and 2 into main, each with its checks and statuses.
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toHaveLength(1 + 5 * 2);
  });

  it("reads no checks where everything merges into one branch", async () => {
    gh.pages = [[merged(10, "feat/a", "main", "2026-11-21T10:00:00Z")]];
    expect(await read()).toMatchObject({ ok: true, checks: [] });
    expect(gh.calls.filter((c) => c.includes("/commits/"))).toEqual([]);
  });

  it("lists 3 pages at most, and says when the listing starts", async () => {
    const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T10:00:00Z`;
    gh.pages = [24, 22, 20, 18].map((d, page) => Array.from({ length: 100 }, (_, i) => merged(1000 - page * 100 - i, `feat/x-${page}-${i}`, "main", day(d))));
    const r = await read();
    expect(gh.calls.filter((c) => c.includes("/pulls?"))).toHaveLength(SHIP_GITHUB.pages);
    expect(r).toMatchObject({ ok: true, from: "2026-11-20T10:00:00.000Z" });
    expect(r.ok && r.pulls).toHaveLength(300);
  });

  it("reads it through the first of the tasks' brands whose connection has the repo", async () => {
    expect(await read({ readAs: [of(SITE), of(LUMEN)] })).toMatchObject({ ok: true });
    // A whole business task's walk covers every brand of its organisation.
    expect(await read({ readAs: [{ organisationId: ORG, brandId: null, addedFrom: SITE }] })).toMatchObject({ ok: true });
  });
});

describe("a read cut short", () => {
  it("keeps what the first page said when GitHub asks to slow down after it, and leaves the checks as they were", async () => {
    gh.fail = { match: /check-runs/, status: 429 };
    const r = await read();
    expect(r).toMatchObject({ ok: true, checks: null });
    expect(r.ok && r.pulls).toHaveLength(5);
  });

  it("stops at the first answer under the reserve, so the delivery line keeps its share", async () => {
    gh.left = [900];
    expect(await read()).toMatchObject({ ok: true, checks: null });
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toHaveLength(1);
    gh.calls = [];
    // Under it only after the first commit's checks.
    gh.left = [4900, 900];
    expect(await read()).toMatchObject({ ok: true, checks: null });
    expect(gh.calls.filter((c) => c.includes("/repos/")).length).toBeLessThanOrEqual(1 + SHIP_GITHUB.atOnce);
  });

  it("is a failed read when the first page wasn't read, and says why", async () => {
    for (const [status, why] of [[429, "slow_down"], [404, "not_found"], [500, "error"]] as const) {
      gh.fail = { match: /\/pulls\?/, status };
      expect(await read(), String(status)).toEqual({ ok: false, why });
    }
    gh.fail = null;
    gh.calls = [];
    expect(await read({ deadlineMs: NOW })).toEqual({ ok: false, why: "deadline" });
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toEqual([]);
  });

  it("never throws: a fault is a failed read, with no name in what it logs", async () => {
    const broken = newAccessRun({ controlDb: control } as WorkStores);
    broken.tenants.set(LUMEN, Promise.reject(new Error(`no ${REPO.repo}`)));
    expect(await readShipGithub(broken, input(), { app: APP, fetch: fakeFetch, clock: () => NOW })).toEqual({ ok: false, why: "error" });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("notes-app");
  });
});

describe("a repo Work can't read", () => {
  it("says which part is missing, and asks GitHub for nothing it can't have", async () => {
    expect(await read({ repo: { provider: "gitlab", repo: "lumen-example/notes-app" } })).toEqual({ ok: false, why: "gitlab" });
    expect(await read({ readAs: [of(SITE)] })).toEqual({ ok: false, why: "no_app" });
    expect(await read({ repo: { ...REPO, repo: "lumen-example/other" } })).toEqual({ ok: false, why: "not_installed" });
    expect(await read({}, { app: null })).toEqual({ ok: false, why: "app_missing" });
    expect(gh.calls).toEqual([]);
    gh.perms = { metadata: "read", contents: "read" };
    expect(await read()).toEqual({ ok: false, why: "permission" });
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toEqual([]);
  });
});
