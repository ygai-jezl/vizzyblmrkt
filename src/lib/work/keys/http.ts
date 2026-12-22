import { isRateLimited, organisationIdFor, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import type { LiveAccountLookup } from "@/lib/auth/liveAccount";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { MCP_SESSION_ID, serveMcp, type McpServerTool } from "@/lib/connectors/mcp/server";
import { agentGuideText } from "../agentGuide";
import { isWorkKeysEnabled } from "../flags";
import { inputSchemaOf, keyToolsFor, runKeyTool, withSessionArg, type KeyAccess, type KeyReadTool, type KeyToolCall, type KeyToolDeps, type KeyToolRefusal } from "../keyTools";
import { stoppedLine } from "../sessions/context";
import { isWorkSessionId } from "../sessions/ids";
import { sessionEvent } from "../sessions/service";
import { keepTranscriptPart } from "../sessions/transcript";
import { platformOrigin } from "@/lib/platform/origin";
import { HookEventSchema, WORK_SESSION_LIMITS } from "../sessions/types";
import { workScopeFor } from "../scope";
import { authenticateWorkKey, noteWorkKeyUse } from "./auth";
import { brandMayWriteBack } from "./service";
import { isSessionApp, keyOpens, recordsSessions, WORK_KEY_CALL_LIMITS, type WorkKey, type WorkKeyPermission } from "./types";
import { isSitesMcpEnabled } from "@/lib/sites/flags";
import { issuerOf, requestOrigin, signInChallenge } from "@/lib/oauth/metadata";
import { isSignInServerOn } from "@/lib/oauth/resources";
import type { SignInServer } from "@/lib/oauth/types";
import { KEY_CALL_MESSAGES, type KeyCallRefusal } from "./words";

/**
 * The one gate for both doors a Work key opens (K's Work slice, plan section 5): the Work MCP
 * server (POST /api/mcp/work) and the REST reads (GET /api/v2/work/...). In the order API v2's
 * gate uses (src/lib/connect/v2/http.ts):
 *
 * 1. The switch: WORK_KEYS_ENABLED (which needs WORK_ENABLED), else 404 work_off.
 * 2. The origin: a request with an Origin header that isn't this app's own is refused (403), as
 *    MCP's transport rules ask, against DNS rebinding. Coding apps and scripts send none.
 * 3. The body, capped at 256 KB (413).
 * 4 to 7. The key (src/lib/work/keys/auth.ts): its format and checksum with no read, its record
 *    and hash, its state only after the hash matched, then its person and brand read live.
 * 8. The rate limits, by key then by organisation, after auth, so a bad secret never uses up a
 *    real key's allowance: 30 a minute and 600 an hour a key, 2,000 an hour an organisation.
 *    Then what the key opens: Work's doors need Work ticked (403 no_work). On the MCP door a
 *    sound key without Work gets a quiet answer instead, no tools and the same words
 *    (closedDoorMcp), since one plugin connects both servers with one key. A key made before
 *    slice 4 opens Work only. Steps 2 to 8 are `openKeyCall`, which the Sites server
 *    (src/lib/sites/mcp/server.ts) shares with Sites as the need, so a key's limits count calls
 *    to both servers together.
 * 9. Then Work's scope with the coding agent as its actor, and the tool, which checks the plan
 *    feature on writes and its own limits (src/lib/work/keyTools.ts).
 *
 * An app that signed in (website builder 9, MCP_SIGN_IN_ENABLED) calls the MCP doors with a token
 * instead of a key; the REST reads and the hook take keys only. While a server takes sign in, its
 * 401 says where its public document is (RFC 9728), so an app with no token knows to sign in.
 *
 * Every call writes one log line, work_key_call, with the key id, the organisation, the tool, the
 * status, how it came (`via`: key or sign_in) and the time taken: no task text and no address. Answers are never cached and take no
 * CORS: they are for coding apps and scripts on a person's own computer.
 *
 * The hook's door (POST /api/v2/work/sessions/events, decision 17 v3) goes through the same gate,
 * then the key's own checks: Claude Code, Record coding sessions on, and a key that may write
 * back, with the hook's own limit of 20 events a minute and 600 an hour a key. It takes session
 * events and nothing else, so no task, plan or decision is ever written through REST. Its other
 * door, PUT /api/v2/work/sessions/{id}/transcript/{part}, takes one transcript part the same way,
 * reading its body as a stream and never whole.
 */

export interface WorkKeyHttpDeps extends KeyToolDeps {
  /** Reads an account as Firebase Auth holds it now (tests pass their own). */
  account?: LiveAccountLookup;
  /** Where the work_key_call line goes (tests pass their own). */
  log?: (line: Record<string, unknown>) => void;
}

/** The most a key's request may be: a plan's longest text fits inside it. */
export const WORK_KEY_BODY_MAX = WORK_KEY_CALL_LIMITS.bodyBytes;
export const KEY_CALL_LIMIT: RateLimitConfig = { prefix: "work_key_call", burstLimit: WORK_KEY_CALL_LIMITS.callsMinute, hourlyLimit: WORK_KEY_CALL_LIMITS.callsHour };
export const KEY_CALL_ORG_LIMIT: RateLimitConfig = { prefix: "work_key_call_org", burstLimit: WORK_KEY_CALL_LIMITS.callsOrganisationHour, hourlyLimit: WORK_KEY_CALL_LIMITS.callsOrganisationHour };
/** A REST caller's own session id, to group what it did. */
const REST_SESSION = /^[A-Za-z0-9_.:-]{1,128}$/;

const NO_STORE = { "cache-control": "no-store" };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...NO_STORE, ...headers } });
}

const said = (error: KeyCallRefusal, status: number, headers: Record<string, string> = {}) => json(status, { error, message: KEY_CALL_MESSAGES[error] }, headers);

/**
 * A refused call. `closed` is set only when a sound key reached its limits and was refused because
 * it doesn't open this server: an MCP door then answers quietly with no tools (closedDoorMcp), and
 * carries the body it already read. REST reads and the hook keep the 403.
 */
type Refused = { ok: false; response: Response; keyId: string | null; organisationId: string | null; closed?: { why: "no_work" | "no_sites"; body: string } };
type Opened = { ok: true; call: KeyToolCall; body: string; organisationId: string; via: Via };
type Gate = Opened | Refused;

/** How a call came: with a key, or a token an app got by signing in. */
type Via = "key" | "sign_in";

/** A key's call past steps 2 to 8: the key, its brand, the tenant it acts in, and the body read. */
export type OpenedKeyCall = { ok: true; key: WorkKey; brand: Tenant; ctx: TenantContext; body: string; organisationId: string; via: Via };

const refusedAt = (response: Response, keyId: string | null = null, organisationId: string | null = null, closed?: Refused["closed"]): Refused => ({ ok: false, response, keyId, organisationId, ...(closed ? { closed } : {}) });

/**
 * Whether a key's call may write: read live, once a call, and only when a write or tools/list
 * needs it. A Read only key and a script never write; a key that writes back needs its brand's plan.
 */
export function keyAccessOf(key: WorkKey, brand: Tenant, deps: WorkKeyHttpDeps): () => Promise<KeyAccess> {
  let access: Promise<KeyAccess> | null = null;
  return () =>
    (access ??= (async (): Promise<KeyAccess> => {
      if (key.access !== "read_write" || key.app === "script") return "read_only";
      return (await brandMayWriteBack(brand.id, deps)) ? "write" : "plan_read_only";
    })());
}

/**
 * The 401's challenge. While `server` takes sign in, it names the server's public document (RFC
 * 9728) and its scope, and says the token sent was refused when one was; otherwise today's realm.
 */
export function unauthorizedHeader(req: Request, server: SignInServer | undefined): string {
  const origin = server && isSignInServerOn(server) ? requestOrigin(req) || issuerOf(req) : "";
  if (!server || !origin) return 'Bearer realm="YouGrow Work"';
  return signInChallenge(server, "YouGrow Work", origin, req.headers.get("authorization") ? "invalid_token" : undefined);
}

/**
 * Steps 2 to 8 of the gate, then what the key opens (the switch and the method are the caller's
 * first check). Shared by Work's doors and the Sites server. `signIn` names the MCP server asking:
 * only then is a sign in token taken in place of a key.
 */
export async function openKeyCall(req: Request, deps: WorkKeyHttpDeps, o: { readBody: boolean; need: WorkKeyPermission; signIn?: SignInServer }): Promise<OpenedKeyCall | Refused> {
  const blocked = sameOriginGuard(req);
  if (blocked) return refusedAt(said("bad_origin", 403));
  let body = "";
  if (o.readBody) {
    const text = await readRequestTextCapped(req, WORK_KEY_BODY_MAX);
    if (text === null) return refusedAt(said("too_big", 413));
    body = text;
  }
  let auth: Awaited<ReturnType<typeof authenticateWorkKey>>;
  try {
    auth = await authenticateWorkKey(req.headers.get("authorization"), { controlDb: deps.controlDb, account: deps.account, now: deps.now }, o.signIn ? { signIn: o.signIn } : {});
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[work_keys] auth unavailable", error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return refusedAt(said("unavailable", 503, { "retry-after": "5" }));
  }
  if (!auth.ok) return refusedAt(json(auth.status, { error: auth.error, message: auth.message }, auth.status === 401 ? { "www-authenticate": unauthorizedHeader(req, o.signIn) } : {}));
  const { key, brand, ctx, via } = auth;
  const organisationId = brand.organisationId ?? organisationIdFor(brand.id);
  const limit = deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: deps.controlDb }));
  if (await limit(`key:${key.id}`, KEY_CALL_LIMIT)) return refusedAt(said("rate_limited", 429, { "retry-after": "60" }), key.id, organisationId);
  if (await limit(`org:${organisationId}`, KEY_CALL_ORG_LIMIT)) return refusedAt(said("organisation_limited", 429, { "retry-after": "600" }), key.id, organisationId);
  if (!keyOpens(key, o.need)) {
    const why = o.need === "work" ? "no_work" : "no_sites";
    return refusedAt(said(why, 403), key.id, organisationId, { why, body });
  }
  return { ok: true, key, brand, ctx, body, organisationId, via };
}

/**
 * An MCP door for a sound key that doesn't open it, such as the Work server for an Antigravity key
 * with only Sites ticked. One plugin connects both servers with one key, so the door answers
 * initialize with the refusal as its instructions, lists no tools, and answers any tool call with
 * the same words. It opens no scope and reads no tenant data.
 */
export async function closedDoorMcp(req: Request, body: string, serverInfo: { name: string; title: string; version: string }, why: "no_work" | "no_sites" | "base44_off"): Promise<{ response: Response; rpcMethod: string | null }> {
  const message = KEY_CALL_MESSAGES[why];
  const a = await serveMcp({ method: req.method, header: (n) => req.headers.get(n), body }, { serverInfo, instructions: message, tools: () => [], call: async () => ({ ok: false, message }) });
  return { response: a.body === null ? new Response(null, { status: a.status, headers: a.headers }) : json(a.status, a.body, a.headers), rpcMethod: a.tool ?? a.rpcMethod ?? null };
}

/** The gate, steps 1 to 9, for Work's doors: the key must open Work. Only the MCP door takes sign in. */
async function gate(req: Request, deps: WorkKeyHttpDeps, o: { readBody: boolean; session: string | null; signIn?: boolean }): Promise<Gate> {
  const opened = await openKeyCall(req, deps, { readBody: o.readBody, need: "work", ...(o.signIn ? { signIn: "work" as const } : {}) });
  if (!opened.ok) return opened;
  const { key, brand, ctx, body, organisationId, via } = opened;
  let scoped: Awaited<ReturnType<typeof workScopeFor>>;
  try {
    scoped = await workScopeFor(ctx, deps, { actor: { kind: "coding_agent", keyId: key.id, app: key.app, session: o.session } });
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[work_keys] scope unavailable", keyId: key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return refusedAt(said("unavailable", 503, { "retry-after": "5" }), key.id, organisationId);
  }
  if (!scoped.ok) {
    if (scoped.why === "no_organisation") return refusedAt(said("no_organisation", 409), key.id, organisationId);
    return refusedAt(json(403, { error: "brand_unavailable", message: "The brand this Work key was made in isn't available now, so the key has stopped." }), key.id, organisationId);
  }
  const call: KeyToolCall = { scope: scoped.scope, key, brand, deps, access: keyAccessOf(key, brand, deps) };
  return { ok: true, call, body, organisationId: scoped.scope.organisationId, via };
}

function logCall(deps: WorkKeyHttpDeps, line: { keyId: string | null; organisationId: string | null; tool: string | null; status: number; started: number; via?: Via }): void {
  const out = { severity: "INFO", message: "[work_keys] call", event: "work_key_call", keyId: line.keyId, organisationId: line.organisationId, tool: line.tool, status: line.status, ...(line.via ? { via: line.via } : {}), ms: Date.now() - line.started };
  (deps.log ?? ((l) => console.info(JSON.stringify(l))))(out);
}

/** A tool's refusal as the REST reads answer it. */
function refusalResponse(r: KeyToolRefusal): Response {
  return json(r.status, { error: r.error, message: r.message, ...(r.issues ? { issues: r.issues } : {}), ...(r.allowed ? { allowed: r.allowed } : {}) }, r.retryAfter ? { "retry-after": String(r.retryAfter) } : {});
}

/** A tool's refusal as the words an agent reads in an isError result. */
function refusalText(r: KeyToolRefusal): string {
  const issues = r.issues?.length ? ` ${r.issues.join("; ")}.` : "";
  const allowed = r.allowed ? ` ${Object.entries(r.allowed).map(([k, v]) => `${k}: ${v.join(", ")}`).join(". ")}.` : "";
  return `${r.message}${issues}${allowed}`;
}

/** A thrown error inside a tool: logged without its words, answered plainly. */
function failed(tool: string, err: unknown): KeyToolRefusal {
  console.error(JSON.stringify({ severity: "ERROR", message: "[work_keys] tool failed", tool, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  return { ok: false, status: 500, error: "internal", message: "Work couldn't do that just now. Try again in a minute." };
}

/**
 * An MCP door's GET or DELETE with no Authorization header while the server takes sign in: the 401
 * that tells an app where to sign in, as some apps probe with a GET first. Null otherwise.
 */
export function signInProbe(req: Request, server: SignInServer): Response | null {
  if (req.method === "POST" || req.headers.get("authorization") || !isSignInServerOn(server)) return null;
  return said("signed_out", 401, { "www-authenticate": unauthorizedHeader(req, server) });
}

/**
 * POST /api/mcp/work: the Work MCP server for a person's Work key, Streamable HTTP, stateless,
 * JSON answers only (src/lib/connectors/mcp/server.ts). GET and DELETE answer 405, or 401 with no
 * Authorization header while it takes sign in (signInProbe).
 */
export async function handleWorkMcp(req: Request, deps: WorkKeyHttpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isWorkKeysEnabled()) return said("work_off", 404);
  if (req.method !== "POST") {
    const probe = signInProbe(req, "work");
    if (probe) return probe;
    const a = await serveMcp({ method: req.method, header: () => null, body: "" }, { serverInfo: SERVER_INFO, instructions: "", tools: () => [], call: async () => ({ unknown: true }) });
    return json(a.status, a.body, a.headers);
  }
  const sent = req.headers.get("mcp-session-id");
  const g = await gate(req, deps, { readBody: true, session: sent && MCP_SESSION_ID.test(sent) ? sent : null, signIn: true });
  if (!g.ok) {
    if (g.closed) {
      const c = await closedDoorMcp(req, g.closed.body, SERVER_INFO, g.closed.why);
      logCall(deps, { keyId: g.keyId, organisationId: g.organisationId, tool: c.rpcMethod, status: c.response.status, started });
      return c.response;
    }
    logCall(deps, { keyId: g.keyId, organisationId: g.organisationId, tool: null, status: g.response.status, started });
    return g.response;
  }
  const { call } = g;
  let used: string | null = null;
  const a = await serveMcp(
    { method: req.method, header: (n) => req.headers.get(n), body: g.body },
    {
      serverInfo: SERVER_INFO,
      instructions: agentGuideText(),
      // A failure reading what the key may do (its plan, read live) is logged here and answered
      // as a JSON-RPC error by the server, with the call's log line still written below.
      tools: async () => {
        try {
          return (await keyToolsFor(call)).map(asMcpTool);
        } catch (err) {
          console.error(JSON.stringify({ severity: "ERROR", message: "[work_keys] tools/list failed", keyId: call.key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
          throw err;
        }
      },
      call: async (name, args) => {
        let r: Awaited<ReturnType<typeof runKeyTool>>;
        try {
          r = await runKeyTool(call, name, args);
        } catch (err) {
          r = failed(name, err);
        }
        if (r === null) return { unknown: true };
        used = name;
        return r.ok ? { ok: true, value: r.value } : { ok: false, message: refusalText(r) };
      },
    },
  );
  if (used) await noteWorkKeyUse(call.key, used, deps);
  logCall(deps, { keyId: call.key.id, organisationId: g.organisationId, tool: a.tool ?? a.rpcMethod, status: a.status, started, via: g.via });
  return a.body === null ? new Response(null, { status: a.status, headers: a.headers }) : json(a.status, a.body, a.headers);
}

const SERVER_INFO = { name: "YouGrow Work", title: "YouGrow Work", version: "1.0.0" };

function asMcpTool(t: Awaited<ReturnType<typeof keyToolsFor>>[number]): McpServerTool {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: withSessionArg(inputSchemaOf(t)),
    annotations: { title: t.title, readOnlyHint: t.kind === "read", destructiveHint: false, openWorldHint: false },
  };
}

/**
 * GET /api/v2/work/...: one read tool for a person's own script, with the arguments the route
 * took from its address. The answer is the tool's, as JSON; a refusal is `{error, message}`.
 */
export async function handleWorkRead(req: Request, tool: KeyReadTool, args: Record<string, unknown>, deps: WorkKeyHttpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isWorkKeysEnabled()) return said("work_off", 404);
  const sent = req.headers.get("x-work-session");
  const g = await gate(req, deps, { readBody: false, session: sent && REST_SESSION.test(sent) ? sent : null });
  if (!g.ok) {
    logCall(deps, { keyId: g.keyId, organisationId: g.organisationId, tool, status: g.response.status, started });
    return g.response;
  }
  let r: Awaited<ReturnType<typeof runKeyTool>>;
  try {
    r = await runKeyTool(g.call, tool, args);
  } catch (err) {
    r = failed(tool, err);
  }
  const response = r === null ? json(404, { error: "not_found" }) : r.ok ? json(200, r.value) : refusalResponse(r);
  if (r?.ok) await noteWorkKeyUse(g.call.key, tool, deps);
  logCall(deps, { keyId: g.call.key.id, organisationId: g.organisationId, tool, status: response.status, started });
  return response;
}

/**
 * A REST read's arguments from its query: text as given, `true` or `1` as a yes, numbers as
 * numbers, and a list from every value it is sent with, each split on commas (`include=a&include=b`,
 * as OpenAPI sends an array, or `include=a,b`).
 */
export function queryArgs(url: string, o: { text?: readonly string[]; flags?: readonly string[]; numbers?: readonly string[]; lists?: readonly string[] }): Record<string, unknown> {
  const params = new URL(url).searchParams;
  const out: Record<string, unknown> = {};
  for (const k of o.lists ?? []) {
    const v = [...params]
      .filter(([name]) => name === k)
      .flatMap(([, x]) => x.split(","))
      .map((x) => x.trim())
      .filter(Boolean);
    if (v.length) out[k] = v;
  }
  for (const k of o.text ?? []) {
    const v = params.get(k);
    if (v !== null && v !== "") out[k] = v;
  }
  for (const k of o.flags ?? []) {
    const v = params.get(k);
    if (v === "1" || v === "true") out[k] = true;
  }
  for (const k of o.numbers ?? []) {
    const v = params.get(k);
    if (v !== null && v !== "") out[k] = /^\d{1,7}$/.test(v) ? Number(v) : v;
  }
  return out;
}

/** The hook's events: 20 a minute and 600 an hour a key, apart from the key's other calls. */
export const KEY_HOOK_LIMIT: RateLimitConfig = { prefix: "work_key_hook", burstLimit: WORK_SESSION_LIMITS.hookMinute, hourlyLimit: WORK_SESSION_LIMITS.hookHour };

/**
 * A refusal for the hook: its code and words, and when Work isn't recording because of the key,
 * the one line the hook shows at start (`context`), so the agent can tell its person.
 */
function hookSaid(error: KeyCallRefusal, status: number, headers: Record<string, string> = {}): Response {
  const context = stoppedLine(error);
  return json(status, { error, message: KEY_CALL_MESSAGES[error], ...(context ? { context } : {}) }, headers);
}

/** The gate's own refusal, with the stopped line for the hook when the key is why. */
async function withStoppedLine(response: Response): Promise<Response> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  const context = typeof body?.error === "string" ? stoppedLine(body.error) : null;
  if (!body || !context) return response;
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => (headers[k] = v));
  return new Response(JSON.stringify({ ...body, context }), { status: response.status, headers });
}

/**
 * POST /api/v2/work/sessions/events: one of the hook's events (start, stop, compact or end) for a
 * person's Claude Code chat, or from website builder slice 4 their Antigravity conversation (its hook
 * sends start, stop and end; only while SITES_MCP_ENABLED is on), through their Work key (plan section 6b). It answers the session, its
 * task, the lines the model reads first, the facts PreCompact prints, and where the transcript
 * stands; or a refusal with the line the hook shows when Work isn't recording.
 */
export async function handleWorkSessionEvent(req: Request, deps: WorkKeyHttpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isWorkKeysEnabled()) return hookSaid("work_off", 404);
  const g = await gate(req, deps, { readBody: true, session: null });
  if (!g.ok) {
    logCall(deps, { keyId: g.keyId, organisationId: g.organisationId, tool: "work_hook", status: g.response.status, started });
    return withStoppedLine(g.response);
  }
  const { call } = g;
  const answer = async (): Promise<Response> => {
    const limit = deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: deps.controlDb }));
    if (await limit(`key:${call.key.id}`, KEY_HOOK_LIMIT)) return hookSaid("hook_limited", 429, { "retry-after": "60" });
    if (!isSessionApp(call.key.app)) return hookSaid("sessions_app", 403);
    // Antigravity's chats follow the Sites tools' switch (website builder slice 4): its keys exist only while it is on.
    if (call.key.app === "antigravity" && !isSitesMcpEnabled()) return hookSaid("sites_off", 403);
    const access = await call.access();
    if (access !== "write") return hookSaid(access, 403);
    if (!recordsSessions(call.key)) return hookSaid("sessions_off", 403);
    let body: unknown;
    try {
      body = JSON.parse(g.body);
    } catch {
      body = undefined;
    }
    const parsed = HookEventSchema.safeParse(body);
    if (!parsed.success) return json(400, { error: "invalid_input", message: "That isn't an event Work's hook sends.", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.map(String).join(".") || "event"}: ${i.message}`) });
    const bytes = new TextEncoder().encode(g.body).length;
    if (bytes > (parsed.data.event === "compact" ? WORK_SESSION_LIMITS.eventBytesWithSummary : WORK_SESSION_LIMITS.eventBytes)) return hookSaid("event_too_big", 413);
    const r = await sessionEvent(call, parsed.data);
    if (!r.ok) return hookSaid(r.error, r.status);
    await noteWorkKeyUse(call.key, "work_hook", deps);
    return json(r.status, r.value);
  };
  let response: Response;
  try {
    response = await answer();
  } catch (err) {
    const f = failed("work_hook", err);
    response = json(f.status, { error: f.error, message: f.message });
  }
  logCall(deps, { keyId: call.key.id, organisationId: g.organisationId, tool: "work_hook", status: response.status, started });
  return response;
}

/** A request's body as it comes, a chunk at a time: never read whole. */
async function* bodyChunks(req: Request): AsyncGenerator<Uint8Array> {
  if (!req.body) return;
  const reader = req.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

const WHOLE_NUMBER = /^\d{1,15}$/;

/**
 * PUT /api/v2/work/sessions/{id}/transcript/{part}: one gzipped part of a session's transcript from
 * the hook (decision S10), at most 4 MiB, with X-Work-Offset (how far into Claude Code's file it
 * reaches) and X-Work-Scan (the hook's scan version). Through the gate with the body unread, then
 * the hook's own checks, then src/lib/work/sessions/transcript.ts, which streams it through both
 * scans into the region's bucket. Answers 201, 200 when the part was kept already, or a refusal.
 */
export async function handleWorkTranscriptPart(req: Request, id: string, part: string, deps: WorkKeyHttpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isWorkKeysEnabled()) return hookSaid("work_off", 404);
  if (req.method !== "PUT") return json(405, { error: "method_not_allowed" }, { allow: "PUT" });
  const g = await gate(req, deps, { readBody: false, session: null });
  if (!g.ok) {
    logCall(deps, { keyId: g.keyId, organisationId: g.organisationId, tool: "work_transcript", status: g.response.status, started });
    return withStoppedLine(g.response);
  }
  const { call } = g;
  const answer = async (): Promise<Response> => {
    if (!isSessionApp(call.key.app)) return hookSaid("sessions_app", 403);
    // Antigravity's transcript format isn't documented, so its chats are recorded without one.
    if (call.key.app !== "claude_code") return hookSaid("transcripts_app", 403);
    const access = await call.access();
    if (access !== "write") return hookSaid(access, 403);
    if (!recordsSessions(call.key)) return hookSaid("sessions_off", 403);
    if (!isWorkSessionId(id)) return hookSaid("session_unknown", 404);
    const offset = req.headers.get("x-work-offset") ?? "";
    const scan = req.headers.get("x-work-scan") ?? "";
    const length = req.headers.get("content-length");
    if (!/^\d{1,5}$/.test(part) || Number(part) < 1 || !WHOLE_NUMBER.test(offset) || !/^\d{1,4}$/.test(scan)) {
      return json(400, { error: "invalid_input", message: "A part is named by its number, with X-Work-Offset and X-Work-Scan as whole numbers." });
    }
    const r = await keepTranscriptPart(
      { scope: call.scope, key: call.key, brand: call.brand, deps },
      id,
      {
        n: Number(part),
        offset: Number(offset),
        scan: Number(scan),
        body: bodyChunks(req),
        declared: length && WHOLE_NUMBER.test(length) ? Number(length) : null,
        origin: platformOrigin() || new URL(req.url).origin,
      },
    );
    if (!r.ok) {
      const { ok: _ok, status, retryAfter, ...body } = r;
      return json(status, body, retryAfter ? { "retry-after": String(retryAfter) } : {});
    }
    await noteWorkKeyUse(call.key, "work_hook", deps);
    return json(r.status, r.value);
  };
  let response: Response;
  try {
    response = await answer();
  } catch (err) {
    const f = failed("work_transcript", err);
    response = json(f.status, { error: f.error, message: f.message });
  }
  logCall(deps, { keyId: call.key.id, organisationId: g.organisationId, tool: "work_transcript", status: response.status, started });
  return response;
}
