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
  /** The pull requests open now. */
  open: Array<Record<string, unknown>>;
  /** Which merges each pull request's commits held, by number: their ids are their merges' own. */
  held: Record<number, number[]>;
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
  if (/^\/repos\/Lumen-Example\/notes-app\/pulls$/.test(p)) return json(url.searchParams.get("state") === "open" ? gh.open : (gh.pages[Number(url.searchParams.get("page")) - 1] ?? []));
  const own = /\/pulls\/(\d+)\/commits$/.exec(p);
  // One commit of its own, then the merges its branch held.
  if (own) return json([5000 + Number(own[1]), ...(gh.held[Number(own[1])] ?? [])].map((n) => ({ sha: sha(n), commit: { message: "Secret message", author: { email: "sam-example@example.com" } }, author: { login: "sam-example" } })));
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
    open: [],
    held: { 14: [13], 12: [11, 10] },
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
  it("gives when each pull request opened and merged, which merges a promotion held and the checks seen on one branch's merges alone, and nothing else", async () => {
    const r = await read();
    expect(r).toEqual({
      ok: true,
      from: null,
      pulls: [
        [14, "promote/dev-2", "main", "2026-11-24T12:00:00.000Z", [13]],
        [13, "feat/c", "dev", "2026-11-24T10:00:00.000Z", null],
        [12, "promote/dev-1", "main", "2026-11-22T12:00:00.000Z", [11, 10]],
        [11, "feat/b", "dev", "2026-11-22T10:00:00.000Z", null],
        [10, "feat/a", "dev", "2026-11-21T10:00:00.000Z", null],
      ].map(([number, headRef, base, mergedAt, prs]) => ({ number, headRef, base, createdAt: "2026-11-20T08:00:00.000Z", mergedAt, held: prs })),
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

  it("nor for what ran while a pull request from the branch itself was open", async () => {
    // Dev's own pull request into main was open from after the 2nd merge to after the 4th: GitHub ran main's checks on each.
    const open = (n: number, created: string, over: Record<string, unknown>) => merged(n, "dev", "main", "2026-11-24T12:00:00Z", { created_at: created, head: { ref: "dev", sha: sha(13), repo: { id: 101 } }, ...over });
    const work = (n: number) => merged(n, `feat/${n}`, "dev", `2026-11-2${n - 9}T10:00:00Z`);
    const ran = (n: number, ...names: string[]): [string, { runs: Array<[string, string]> }] => [sha(n), { runs: ["Unit tests", ...names].map((name) => [name, "success"]) }];
    const promotion = open(21, "2026-11-22T12:00:00Z", {});
    gh.pages = [[promotion, work(13), work(12), work(11), work(10)]];
    gh.ran = new Map([ran(21, "Release build"), ...[13, 12, 11].map((n) => ran(n, "Try dev", "Promotion checks")), ran(10, "Try dev")]);
    const asked = () => [13, 12, 11, 10].filter((n) => gh.calls.some((c) => c.includes(`/commits/${sha(n)}/`)));
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: ["Try dev"] }, { branch: "main", names: ["Release build"] }] });
    expect(asked()).toEqual([10]);

    // One closed without merging was open too, until it was closed: no merge is left that dev alone ran checks on.
    gh.pages = [[promotion, work(13), work(12), work(11), work(10), open(20, "2026-11-21T09:00:00Z", { merged_at: null, merge_commit_sha: null, updated_at: "2026-11-21T11:00:00Z" })]];
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: [] }, { branch: "main", names: ["Release build"] }] });

    // One is open now, since after the 3rd merge, which was dev's newest then: only the first 2 are dev's own.
    gh.pages = [[merged(21, "promote/dev-1", "main", "2026-11-22T12:00:00Z"), work(13), work(12), work(11), work(10)]];
    gh.open = [open(30, "2026-11-23T11:00:00Z", { merged_at: null, merge_commit_sha: null })];
    gh.ran = new Map([ran(21, "Release build"), ran(13, "Try dev", "Promotion checks"), ran(12, "Try dev", "Promotion checks"), ran(11, "Try dev"), ran(10, "Try dev")]);
    gh.calls = [];
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: ["Try dev"] }, { branch: "main", names: ["Release build"] }] });
    expect(asked()).toEqual([11, 10]);

    // Or a copy of dev is: GitHub ran main's checks on the merge that is its newest commit.
    gh.open = [merged(30, "promote/dev-2", "main", "2026-11-24T12:00:00Z", { merged_at: null, head: { ref: "promote/dev-2", sha: sha(12), repo: { id: 101 } } })];
    gh.calls = [];
    expect(await read()).toMatchObject({ ok: true, checks: [{ branch: "dev", names: ["Try dev"] }, { branch: "main", names: ["Release build"] }] });
    expect(asked()).toEqual([13, 11, 10]);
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
    // One page, the commits of 2 promotions, the open ones, then 3 merges into dev and 2 into main, each with its checks and statuses.
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toHaveLength(1 + 2 + 1 + 5 * 2);
  });

  it("reads no commits and no checks where everything merges into one branch", async () => {
    gh.pages = [[merged(11, "release/1.4", "main", "2026-11-22T10:00:00Z"), merged(10, "feat/a", "main", "2026-11-21T10:00:00Z")]];
    expect(await read()).toMatchObject({ ok: true, from: null, checks: [] });
    expect(gh.calls.filter((c) => c.includes("/repos/"))).toHaveLength(1);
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
  /** 34 pull requests into dev, each carried on by its own promotion an hour later. The newest is number 34, and its promotion 134. */
  const many = () => {
    const time = (n: number, minute: number) => new Date(Date.parse("2026-11-20T00:00:00Z") + n * 3 * 3_600_000 + minute * 60_000).toISOString();
    const ns = Array.from({ length: 34 }, (_, i) => 34 - i);
    gh.pages = [ns.flatMap((n) => [merged(100 + n, `promote/dev-${n}`, "main", time(n, 60)), merged(n, `feat/${n}`, "dev", time(n, 0))])];
    gh.held = Object.fromEntries(ns.map((n) => [100 + n, [n]]));
    return (n: number) => time(n, 60);
  };
  const heldBy = (r: Awaited<ReturnType<typeof read>>) => (r.ok ? r.pulls.filter((p) => p.held).map((p) => p.number) : null);
  const listed = (what: RegExp) => gh.calls.filter((c) => what.test(c));

  it("reads the commits of 30 pull requests at most, the newest promotions first, and says how far back it can tell", async () => {
    const mergedAt = many();
    const r = await read();
    expect(listed(/pulls\/\d+\/commits/)).toHaveLength(SHIP_GITHUB.promotions);
    expect(heldBy(r)).toEqual(Array.from({ length: 30 }, (_, i) => 134 - i));
    // The newest it didn't read may have carried anything merged before it.
    expect(r).toMatchObject({ ok: true, from: mergedAt(4) });
    expect(r.ok && r.checks).not.toBeNull();
    // A piece of work, however new, is read only where there is room, and says nothing of how far back.
    gh.pages[0]!.unshift(merged(200, "feat/search", "main", "2026-11-25T10:00:00Z"));
    expect(heldBy(await read())).toEqual(heldBy(r));
    expect(await read()).toMatchObject({ from: mergedAt(4) });
    // One that may be a promotion by a word in its name takes its turn with them.
    gh.pages[0]!.unshift(merged(201, "claude/main-nav", "main", "2026-11-25T11:00:00Z"));
    expect(heldBy(await read())).toEqual([201, ...Array.from({ length: 29 }, (_, i) => 134 - i)]);
    expect(await read()).toMatchObject({ from: mergedAt(5) });
  });

  it("reads a piece of work merged past dev too, where there is room: it may have brought dev's work with it", async () => {
    // A hotfix cut from dev.
    gh.pages[0]!.unshift(merged(15, "hotfix/login", "main", "2026-11-24T13:00:00Z"));
    gh.held[15] = [13];
    expect(heldBy(await read())).toEqual([15, 14, 12]);
  });

  it("passes over one promotion GitHub didn't answer for, and tells nothing from before it", async () => {
    gh.fail = { match: /pulls\/12\/commits/, status: 500 };
    const r = await read();
    expect(r).toMatchObject({ ok: true, from: "2026-11-22T12:00:00.000Z" });
    expect(heldBy(r)).toEqual([14]);
    expect(r.ok && r.checks).not.toBeNull();
    // One whose name says it is a piece of work carried nothing on, as far as anyone can tell. One an agent named may have.
    gh.pages[0]!.push(merged(16, "hotfix/login", "main", "2026-11-23T12:00:00Z"));
    gh.fail = { match: /pulls\/16\/commits/, status: 500 };
    expect(await read()).toMatchObject({ ok: true, from: null });
    gh.pages[0]!.push(merged(17, "claude/promote-dev-to-main-01HxQ2", "main", "2026-11-23T13:00:00Z"));
    gh.fail = { match: /pulls\/17\/commits/, status: 500 };
    expect(await read()).toMatchObject({ ok: true, from: "2026-11-23T13:00:00.000Z" });
  });

  it("tells nothing from before the listing starts or the newest promotion it didn't read, whichever is later", async () => {
    const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T10:00:00Z`;
    const full = [24, 22, 20].map((d, page) => Array.from({ length: 100 }, (_, i) => merged(1000 - page * 100 - i, `feat/x-${page}-${i}`, "dev", day(d))));
    gh.fail = { match: /pulls\/2000\/commits/, status: 500 };
    for (const [at, from] of [[21, 21], [12, 20]] as const) {
      gh.pages = full.map((p, i) => (i === 0 ? [merged(2000, "dev", "main", day(at), { updated_at: day(24) }), ...p.slice(1)] : p));
      expect(await read(), String(at)).toMatchObject({ ok: true, from: `2026-11-${from}T10:00:00.000Z` });
    }
  });

  it("asks for no more once GitHub says slow down, its hour runs low or the time is up", async () => {
    const mergedAt = many();
    gh.fail = { match: /pulls\/133\/commits/, status: 429 };
    const slow = await read();
    expect(slow).toMatchObject({ ok: true, from: mergedAt(33), checks: null });
    // The ones asked for beside it still count.
    expect(listed(/pulls\/\d+\/commits/).length).toBeLessThanOrEqual(1 + SHIP_GITHUB.atOnce);
    expect(listed(/state=open|check-runs/)).toEqual([]);

    gh.fail = null;
    gh.calls = [];
    gh.left = [4900, 4900, 900];
    expect(await read()).toMatchObject({ ok: true, checks: null });
    expect(listed(/pulls\/\d+\/commits/).length).toBeLessThanOrEqual(1 + SHIP_GITHUB.atOnce);
    expect(listed(/state=open|check-runs/)).toEqual([]);

    gh.left = [4900];
    gh.calls = [];
    let clock = NOW;
    const late = await read({ deadlineMs: NOW + 5_000 }, { clock: () => clock, fetch: (async (u, init) => ((clock += /commits\?/.test(String(u)) ? 1_000 : 0), fakeFetch(u, init))) as typeof fetch });
    expect(late).toMatchObject({ ok: true, checks: null });
    expect(listed(/pulls\/\d+\/commits/)).toHaveLength(5);
    expect(heldBy(late)).toHaveLength(5);
    expect(late.ok && late.from).toBe(mergedAt(29));
  });

  it("leaves the checks as they were when the open pull requests weren't read: one may have run its own on any merge", async () => {
    gh.fail = { match: /state=open/, status: 500 };
    expect(await read()).toMatchObject({ ok: true, from: null, checks: null });
    expect(listed(/check-runs/)).toEqual([]);
  });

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
    // Under it only with the open ones, or after the first commit's checks.
    for (const before of [3, 4]) {
      gh.calls = [];
      gh.left = [...Array<number>(before).fill(4900), 900];
      expect(await read()).toMatchObject({ ok: true, from: null, checks: null });
      expect(gh.calls.filter((c) => c.includes("/repos/")).length, String(before)).toBeLessThanOrEqual(before + SHIP_GITHUB.atOnce);
    }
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

  it("is a failed read, never a missing connection, when a brand didn't answer and the run can wait", async () => {
    const strict = () => readShipGithub(newAccessRun(stores, true), input(), { app: APP, fetch: fakeFetch, clock: () => NOW });
    control.getFails = (collection, id) => collection === "tenants" && id === LUMEN;
    expect(await strict()).toEqual({ ok: false, why: "error" });
    expect(await read()).toEqual({ ok: false, why: "no_app" });
    // One this build can't parse is passed over either way.
    control.getFails = undefined;
    brand(LUMEN, connected);
    control.seed("tenants", LUMEN, { ...control.raw("tenants", LUMEN)!, rootDomain: 42 });
    expect(await strict()).toEqual({ ok: false, why: "no_app" });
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
