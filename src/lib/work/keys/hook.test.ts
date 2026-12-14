import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkSession, revokeWorkKey, type RateLimitConfig, type WorkSessionStores } from "@/lib/tenant";
import { addTask } from "../service";
import type { WorkResult } from "../result";
import { STOPPED_LINES } from "../sessions/context";
import { LUMEN_US, NINA, ORG, SAM } from "../testing/fixtures";
import { storedKey } from "../testing/keys";
import { agentId } from "../testing/sessions";
import { makeWorld, PEOPLE, T0, type World } from "../testing/world";
import type { WorkTask } from "../types";
import { __resetWorkKeyCaches } from "./auth";
import { handleWorkRead, handleWorkSessionEvent, KEY_HOOK_LIMIT, type WorkKeyHttpDeps } from "./http";
import { KEY_CALL_MESSAGES } from "./words";

// The hook's door (POST /api/v2/work/sessions/events, K's Work slice, plan section 6b), through the
// key's gate, on a made up world (src/lib/work/testing/world.ts). Keys are made by the code, never
// written out whole in a file.

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let w: World;
let t: WorkTask;
let over: Set<string>;
let lines: Array<Record<string, unknown>>;
let deps: WorkKeyHttpDeps;

const HOST = "app.lumen.test";

function value<T>(r: WorkResult<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.error}`);
  return r.value;
}
const post = (header: string | null, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://${HOST}/api/v2/work/sessions/events`, {
    method: "POST",
    headers: { "content-type": "application/json", host: HOST, ...(header ? { authorization: header } : {}), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const json = async (r: Response) => (await r.json()) as Body;
const start = (over_: Record<string, unknown> = {}) => ({ v: 1, event: "start", agentSessionId: agentId(1), source: "startup", ...over_ });

beforeEach(async () => {
  __resetWorkKeyCaches();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld(new Date().toISOString());
  w.control.seed("tenant_users", `${SAM}_${LUMEN_US}`, { userId: SAM, tenantId: LUMEN_US, role: "member", joinedAt: T0 });
  t = value(await addTask(await w.scope(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps)).task.task;
  over = new Set();
  lines = [];
  deps = {
    ...w.deps,
    account: vi.fn(async () => ({ disabled: false, tenantId: null, role: null })),
    limit: async (_subject: string, c: RateLimitConfig) => over.has(c.prefix),
    log: (l) => lines.push(l),
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the hook's door", () => {
  it("starts a session and answers its id, its task, the lines the model reads first and the transcript's state", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    const r = await handleWorkSessionEvent(post(header, start({ branch: `feat/work-${t.ref}-export`, repo: { provider: "github", name: "Lumen-Example/notes-app" }, folder: "notes-app" })), deps);
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const b = await json(r);
    expect(b).toMatchObject({ task: { ref: t.ref, title: "Export notes as Markdown" }, transcript: { on: false } });
    expect(b.context).toContain(`This chat is recorded in Work as session ${b.session} for Work task ${t.ref}`);
    expect(b.facts).toContain(`This chat is Work session ${b.session}`);
    expect(await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores)).toMatchObject({ keyId: key.id, userId: NINA, repo: { name: "Lumen-Example/notes-app" }, folder: "notes-app" });
    expect(lines.at(-1)).toMatchObject({ event: "work_key_call", keyId: key.id, tool: "work_hook", status: 201 });
    // The rest of a chat's events.
    for (const e of [
      { v: 1, event: "stop", agentSessionId: agentId(1), turns: 4 },
      { v: 1, event: "compact", agentSessionId: agentId(1), summary: "What happened so far." },
      { v: 1, event: "end", agentSessionId: agentId(1), reason: "logout" },
    ]) {
      const x = await handleWorkSessionEvent(post(header, e), deps);
      expect(x.status, e.event).toBeLessThan(300);
      expect((await json(x)).context).toBe("");
    }
    expect(await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores)).toMatchObject({ state: "paused", turns: 4, compactions: 1 });
  });

  it("says why it isn't recording, in the line the hook shows, for a revoked key, a Read only key and Record coding sessions off", async () => {
    const gone = await storedKey(w.control, NINA, LUMEN_US);
    await revokeWorkKey(gone.key.id, { by: NINA, why: "lost", at: T0 }, w.control);
    __resetWorkKeyCaches();
    const revoked = await handleWorkSessionEvent(post(gone.header, start()), deps);
    expect(revoked.status).toBe(401);
    expect(await json(revoked)).toMatchObject({ error: "key_revoked", context: STOPPED_LINES.key_revoked });

    const reader = await storedKey(w.control, NINA, LUMEN_US, { access: "read" });
    expect(await json(await handleWorkSessionEvent(post(reader.header, start()), deps))).toMatchObject({ error: "read_only", context: STOPPED_LINES.read_only });

    const off = await storedKey(w.control, NINA, LUMEN_US, { sessions: false });
    const r = await handleWorkSessionEvent(post(off.header, start()), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "sessions_off", message: KEY_CALL_MESSAGES.sessions_off, context: STOPPED_LINES.sessions_off });

    const cursor = await storedKey(w.control, NINA, LUMEN_US, { app: "cursor" });
    expect(await json(await handleWorkSessionEvent(post(cursor.header, start()), deps))).toMatchObject({ error: "sessions_app", context: STOPPED_LINES.sessions_app });
  });

  it("is off with the switch, keeps to its own limit, and refuses what isn't an event", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect(await json(await handleWorkSessionEvent(post(header, start()), deps))).toMatchObject({ error: "work_off", context: STOPPED_LINES.work_off });
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    over.add(KEY_HOOK_LIMIT.prefix);
    const limited = await handleWorkSessionEvent(post(header, start()), deps);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    over.clear();
    expect((await handleWorkSessionEvent(post(header, { v: 1, event: "upload", agentSessionId: agentId(1) }), deps)).status).toBe(400);
    expect((await handleWorkSessionEvent(post(header, "not json"), deps)).status).toBe(400);
    expect((await handleWorkSessionEvent(post(header, { v: 1, event: "stop", agentSessionId: agentId(9) }), deps)).status).toBe(404);
    // A start's body is at most 64 KB; only a compaction summary takes more.
    const big = await handleWorkSessionEvent(post(header, { ...start(), title: "Long", padding: "x".repeat(70_000) }), deps);
    expect(big.status).toBe(413);
    expect(await json(big)).toMatchObject({ error: "event_too_big" });
    // From a web page on another site, never.
    expect((await handleWorkSessionEvent(post(header, start(), { origin: "https://elsewhere.example" }), deps)).status).toBe(403);
  });

  it("takes the chat's name with a stop (hook 0.6.1), kept while WORK_SESSION_TITLES_ENABLED is on, and refuses one that isn't a line", async () => {
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const b = await json(await handleWorkSessionEvent(post(header, start()), deps));
    const r = await handleWorkSessionEvent(post(header, { v: 1, event: "stop", agentSessionId: agentId(1), turns: 2, title: "Export notes as Markdown" }), deps);
    expect(r.status).toBe(200);
    expect(await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores)).toMatchObject({ turns: 2, title: "Export notes as Markdown" });
    for (const title of ["", "Two\nlines", "x".repeat(121)]) {
      expect((await handleWorkSessionEvent(post(header, { v: 1, event: "stop", agentSessionId: agentId(1), title }), deps)).status, JSON.stringify(title)).toBe(400);
    }
    expect((await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores))!.title).toBe("Export notes as Markdown");
  });

  it("takes what the chat is doing now (hook 0.6.1) within the key's hook limit, and refuses a status it doesn't know", async () => {
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const b = await json(await handleWorkSessionEvent(post(header, start()), deps));
    const r = await handleWorkSessionEvent(post(header, { v: 1, event: "status", agentSessionId: agentId(1), status: "needs_you", why: "question" }), deps);
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ session: b.session, context: "" });
    expect((await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores))!.activity).toMatchObject({ status: "needs_you", why: "question" });
    for (const bad of [{ status: "sleeping" }, { status: "working", why: "bored" }, { why: "idle" }]) {
      expect((await handleWorkSessionEvent(post(header, { v: 1, event: "status", agentSessionId: agentId(1), ...bad }), deps)).status, JSON.stringify(bad)).toBe(400);
    }
    // Words sent beside a status are never kept.
    expect((await handleWorkSessionEvent(post(header, { v: 1, event: "status", agentSessionId: agentId(1), status: "waiting", message: "Claude needs your permission" }), deps)).status).toBe(200);
    expect(JSON.stringify(await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores))).not.toContain("permission");
    over.add(KEY_HOOK_LIMIT.prefix);
    const limited = await handleWorkSessionEvent(post(header, { v: 1, event: "status", agentSessionId: agentId(1), status: "working" }), deps);
    expect(limited.status).toBe(429);
  });
});

describe("Antigravity conversations (website builder slice 4)", () => {
  const ag = { app: "antigravity" as const, permissions: ["work" as const, "sites" as const] };

  it("starts an Antigravity session while the Sites tools are on: its app from the key, local, and no transcript", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US, { ...ag, transcripts: true });
    // A cloud id in the event is Claude Code's alone: it is left out for an Antigravity key.
    const r = await handleWorkSessionEvent(post(header, start({ branch: `feat/work-${t.ref}-export`, where: "cloud", cloudId: "session_abc123" })), deps);
    expect(r.status).toBe(201);
    const b = await json(r);
    expect(b.transcript).toMatchObject({ on: false });
    expect(b.context).toContain(`This chat is recorded in Work as session ${b.session} for Work task ${t.ref}`);
    expect(await getWorkSession(ORG, b.session, "us", w.deps as WorkSessionStores)).toMatchObject({ keyId: key.id, app: "antigravity", where: "local", cloudId: null });
    const stop = await handleWorkSessionEvent(post(header, { v: 1, event: "stop", agentSessionId: agentId(1), status: "waiting" }), deps);
    expect(stop.status).toBe(200);
  });

  it("refuses an Antigravity key's events while the Sites tools are off, with its own line", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    const { header } = await storedKey(w.control, NINA, LUMEN_US, ag);
    const r = await handleWorkSessionEvent(post(header, start()), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "sites_off", context: STOPPED_LINES.sites_off });
  });

  it("still refuses a script's key and Record coding sessions off, and a key without Work never reaches sessions", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    for (const over of [{ app: "script" as const, access: "read" as const }, { app: "script" as const }]) {
      const script = await storedKey(w.control, NINA, LUMEN_US, over);
      expect(await json(await handleWorkSessionEvent(post(script.header, start()), deps))).toMatchObject({ error: "sessions_app", context: STOPPED_LINES.sessions_app });
    }
    const off = await storedKey(w.control, NINA, LUMEN_US, { ...ag, sessions: false });
    expect(await json(await handleWorkSessionEvent(post(off.header, start()), deps))).toMatchObject({ error: "sessions_off" });
    const sitesOnly = await storedKey(w.control, NINA, LUMEN_US, { app: "antigravity", permissions: ["sites"] });
    const r = await handleWorkSessionEvent(post(sitesOnly.header, start()), deps);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ error: "no_work" });
  });
});

describe("the session read", () => {
  it("reads get_session by its id for a script", async () => {
    const { header } = await storedKey(w.control, NINA, LUMEN_US);
    const id = (await json(await handleWorkSessionEvent(post(header, start()), deps))).session as string;
    const r = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/sessions/${id}`, { headers: { host: HOST, authorization: header } }), "get_session", { id }, deps);
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ id, app: "Claude Code", state: "Active" });
    // A REST caller names its own session with X-Work-Session.
    const whoami = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/me`, { headers: { host: HOST, authorization: header, "x-work-session": id } }), "whoami", {}, deps);
    expect((await json(whoami)).sessions.session).toBe(`This call is session ${id}.`);
  });
});
