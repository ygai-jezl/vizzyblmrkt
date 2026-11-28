import { isRateLimited, organisationIdFor, type RateLimitConfig } from "@/lib/tenant";
import type { LiveAccountLookup } from "@/lib/auth/liveAccount";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { readRequestTextCapped } from "@/lib/http/readBody";
import { MCP_SESSION_ID, serveMcp, type McpServerTool } from "@/lib/connectors/mcp/server";
import { agentGuideText } from "../agentGuide";
import { isWorkKeysEnabled } from "../flags";
import { inputSchemaOf, keyToolsFor, runKeyTool, type KeyAccess, type KeyReadTool, type KeyToolCall, type KeyToolDeps, type KeyToolRefusal } from "../keyTools";
import { workScopeFor } from "../scope";
import { authenticateWorkKey, noteWorkKeyUse } from "./auth";
import { brandMayWriteBack } from "./service";
import { WORK_KEY_CALL_LIMITS } from "./types";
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
 * 9. Then Work's scope with the coding agent as its actor, and the tool, which checks the plan
 *    feature on writes and its own limits (src/lib/work/keyTools.ts).
 *
 * Every call writes one log line, work_key_call, with the key id, the organisation, the tool, the
 * status and the time taken: no task text and no address. Answers are never cached and take no
 * CORS: they are for coding apps and scripts on a person's own computer.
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

type Opened = { ok: true; call: KeyToolCall; body: string; organisationId: string };
type Gate = Opened | { ok: false; response: Response; keyId: string | null; organisationId: string | null };

const refusedAt = (response: Response, keyId: string | null = null, organisationId: string | null = null): Gate => ({ ok: false, response, keyId, organisationId });

/** The gate, steps 1 to 9 (the switch and the method are the caller's first check). */
async function gate(req: Request, deps: WorkKeyHttpDeps, o: { readBody: boolean; session: string | null }): Promise<Gate> {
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
    auth = await authenticateWorkKey(req.headers.get("authorization"), { controlDb: deps.controlDb, account: deps.account, now: deps.now });
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[work_keys] auth unavailable", error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return refusedAt(said("unavailable", 503, { "retry-after": "5" }));
  }
  if (!auth.ok) return refusedAt(json(auth.status, { error: auth.error, message: auth.message }, auth.status === 401 ? { "www-authenticate": 'Bearer realm="YouGrow Work"' } : {}));
  const { key, brand, ctx } = auth;
  const organisationId = brand.organisationId ?? organisationIdFor(brand.id);
  const limit = deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: deps.controlDb }));
  if (await limit(`key:${key.id}`, KEY_CALL_LIMIT)) return refusedAt(said("rate_limited", 429, { "retry-after": "60" }), key.id, organisationId);
  if (await limit(`org:${organisationId}`, KEY_CALL_ORG_LIMIT)) return refusedAt(said("organisation_limited", 429, { "retry-after": "600" }), key.id, organisationId);
  const scoped = await workScopeFor(ctx, deps, { actor: { kind: "coding_agent", keyId: key.id, app: key.app, session: o.session } });
  if (!scoped.ok) {
    if (scoped.why === "no_organisation") return refusedAt(said("no_organisation", 409), key.id, organisationId);
    return refusedAt(json(403, { error: "brand_unavailable", message: "The brand this Work key was made in isn't available now, so the key has stopped." }), key.id, organisationId);
  }
  let access: Promise<KeyAccess> | null = null;
  const call: KeyToolCall = {
    scope: scoped.scope,
    key,
    brand,
    deps,
    // Read live, once a call, and only when a write or tools/list needs it.
    access: () =>
      (access ??= (async (): Promise<KeyAccess> => {
        if (key.access !== "read_write" || key.app === "script") return "read_only";
        return (await brandMayWriteBack(brand.id, deps)) ? "write" : "plan_read_only";
      })()),
  };
  return { ok: true, call, body, organisationId: scoped.scope.organisationId };
}

function logCall(deps: WorkKeyHttpDeps, line: { keyId: string | null; organisationId: string | null; tool: string | null; status: number; started: number }): void {
  const out = { severity: "INFO", message: "[work_keys] call", event: "work_key_call", keyId: line.keyId, organisationId: line.organisationId, tool: line.tool, status: line.status, ms: Date.now() - line.started };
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
 * POST /api/mcp/work: the Work MCP server for a person's Work key, Streamable HTTP, stateless,
 * JSON answers only (src/lib/connectors/mcp/server.ts). GET and DELETE answer 405.
 */
export async function handleWorkMcp(req: Request, deps: WorkKeyHttpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isWorkKeysEnabled()) return said("work_off", 404);
  if (req.method !== "POST") {
    const a = await serveMcp({ method: req.method, header: () => null, body: "" }, { serverInfo: SERVER_INFO, instructions: "", tools: () => [], call: async () => ({ unknown: true }) });
    return json(a.status, a.body, a.headers);
  }
  const sent = req.headers.get("mcp-session-id");
  const g = await gate(req, deps, { readBody: true, session: sent && MCP_SESSION_ID.test(sent) ? sent : null });
  if (!g.ok) {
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
      tools: async () => (await keyToolsFor(call)).map(asMcpTool),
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
  logCall(deps, { keyId: call.key.id, organisationId: g.organisationId, tool: a.tool ?? a.rpcMethod, status: a.status, started });
  return a.body === null ? new Response(null, { status: a.status, headers: a.headers }) : json(a.status, a.body, a.headers);
}

const SERVER_INFO = { name: "YouGrow Work", title: "YouGrow Work", version: "1.0.0" };

function asMcpTool(t: Awaited<ReturnType<typeof keyToolsFor>>[number]): McpServerTool {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: inputSchemaOf(t),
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

/** A REST read's arguments from its query: text as given, `true` or `1` as a yes, numbers as numbers. */
export function queryArgs(url: string, o: { text?: readonly string[]; flags?: readonly string[]; numbers?: readonly string[] }): Record<string, unknown> {
  const params = new URL(url).searchParams;
  const out: Record<string, unknown> = {};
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
