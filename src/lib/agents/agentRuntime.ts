import { GoogleAuth } from "google-auth-library";
import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import type { ChatMode } from "@/components/admin/chat/chatModes";
import type { ModelTokens } from "@/lib/types/usageMeter";
import type { CreditActionId } from "@/lib/plans/credits";
import { chatExpireMs, chatTtl, expiryMatches, isSessionName, timeMs, type SessionTimes } from "./chatExpiry";
import { vizzyChatExpiryDays } from "./flags";

/**
 * Server-side client for the deployed root agent on the Gemini Enterprise Agent
 * Platform / Agent Runtime (a reasoningEngine). Encapsulates ADC token minting,
 * endpoint construction, the `[ctx:{…}]` context envelope, Memory Bank scoping,
 * and the Vertex-SSE → normalized-event re-framer. Used only from server routes
 * (src/app/api/admin/agent/*) — never the browser.
 *
 * Vertex `:streamQuery` rejects unknown root-level request fields, so tenant/user
 * context and the reasoning mode ride as a prefix on the message text and are
 * stripped agent-side by the before_model_callbacks (see agents/root_agent).
 */

const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";

let _auth: GoogleAuth | null = null;
function authClient(): GoogleAuth {
  if (!_auth) _auth = new GoogleAuth({ scopes: [CLOUD_PLATFORM_SCOPE] });
  return _auth;
}

/** Region the reasoningEngine is DEPLOYED in (not the model's GOOGLE_CLOUD_LOCATION). */
export function agentLocation(): string {
  return process.env.ROOT_AGENT_LOCATION ?? "us-central1";
}

/**
 * The data region (src/lib/tenant/region.ts) the agent's location sits in, and so Memory Bank's:
 * us-central1 is "us", europe-west4 "eu", asia-southeast1 "asia". Null for any other location, so
 * no brand counts as being in the agent's region by mistake. Pure (reads the setting).
 */
export function agentRegion(location: string = agentLocation()): Region | null {
  const l = location.trim().toLowerCase();
  if (l.startsWith("us-")) return "us";
  if (l.startsWith("europe-")) return "eu";
  if (l.startsWith("asia-")) return "asia";
  return null;
}

/** True once the agent has been deployed and its resource id wired into env. */
export function isAgentRuntimeConfigured(): boolean {
  return Boolean(process.env.ROOT_AGENT_RESOURCE_ID && process.env.GOOGLE_CLOUD_PROJECT);
}

/** Mint a Google access token via ADC (App Hosting runtime SA in prod). */
export async function getAccessToken(): Promise<string> {
  const token = await authClient().getAccessToken();
  if (!token) throw new Error("agent_runtime_no_access_token");
  return token;
}

export function reasoningEngineUrl(
  method: "streamQuery" | "query",
  sse = false,
): string {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const resourceId = process.env.ROOT_AGENT_RESOURCE_ID;
  if (!project || !resourceId) throw new Error("agent_runtime_not_configured");
  const location = agentLocation();
  // v1beta1, NOT v1: reasoningEngines :query/:streamQuery only serve on the
  // v1beta1 endpoint for `adk deploy agent_engine` agents — the v1 path returns
  // an HTML 404 at the gateway (this is what the Agent Platform SDK uses too).
  const base =
    `https://${location}-aiplatform.googleapis.com/v1beta1/projects/${project}` +
    `/locations/${location}/reasoningEngines/${resourceId}:${method}`;
  return sse ? `${base}?alt=sse` : base;
}

/**
 * Build the `[ctx:{…}] [mode:…] ` prefix the agent's callbacks consume + strip.
 *
 * `extras` can carry a signed canvas capability token (`ctxToken`), the active
 * `campaignId` (Campaign Ops authors that launch's journey) and the lifecycle
 * page's `connectionId` / `journeyId` (Lifecycle Ops edits that journey). Keep
 * them brace-free: older engines parsed the envelope with a non-greedy regex
 * that a nested `}]` cut short (context_envelope.py now reads it as JSON).
 * The Python callback writes every key into session state generically, so no
 * agent-side change is needed to surface them.
 */
export function contextEnvelope(
  ctx: TenantContext,
  traceId: string,
  mode?: ChatMode,
  extras?: {
    ctxToken?: string | null;
    campaignId?: string | null;
    locale?: string | null;
    /** The lifecycle page the operator is on (Vizzy edits THIS journey / product). */
    connectionId?: string | null;
    journeyId?: string | null;
    /** The admin page in view (breadcrumb text), so Vizzy knows what "this" means. */
    page?: string | null;
    /** The content programme / plan in view (nav v2 phase 4). */
    workspaceId?: string | null;
    planId?: string | null;
    /**
     * The product user whose page is in view (LIFECYCLE_PERSON_BRIEF), by OUR id for them:
     * never a name, an address or the product's id. "" = no person in view any more.
     */
    personId?: string | null;
    /**
     * The deck in view on Content › Raise kit (VIZZY_RAISE_ENABLED), by its `rd_` id.
     * "" = no deck in view any more.
     */
    raiseDocId?: string | null;
    /**
     * What investors said for this brand (RAISE_REASONS_ENABLED and its Raise kit grant): "1", or ""
     * so a chat that had it loses it. Raise Ops adds that section and its field tools only on "1".
     */
    raiseReasons?: string | null;
    /**
     * Investors that fit for this brand (RAISE_SHORTLIST_ENABLED and its Raise kit grant): "1", or ""
     * so a chat that had it loses it. Raise Ops shortlists the board's firms only on "1".
     */
    raiseShortlist?: string | null;
    /**
     * Ask the room's questions for this brand (ROOM_QUESTIONS_ENABLED, its Raise kit and room_chat): "1",
     * or "" so a chat that had it loses it. Raise Ops reads them and drafts FAQ answers only on "1".
     */
    raiseRoomQuestions?: string | null;
    /**
     * Vizzy and the data room for this brand (RAISE_ROOM_VIZZY_ENABLED and its Raise kit grant): "1", or ""
     * so a chat that had it loses it. Raise Ops reads the room and suggests changes only on "1".
     */
    raiseRoom?: string | null;
    /**
     * Application drafts for this brand (RAISE_APPLICATIONS_ENABLED and its Raise kit grant): "1", or ""
     * so a chat that had it loses it. Raise Ops reads applications and answers their questions only on "1".
     */
    raiseApplications?: string | null;
    /**
     * The cap table in application drafts for this brand (RAISE_CAP_TABLE_ENABLED, with application
     * drafts sent "1"): "1", or "" so a chat that had it loses it. Raise Ops is told it may use a
     * figure from an application's own cap table list in that application's answers only on "1".
     */
    raiseCapTable?: string | null;
    /**
     * Decks in the brand's language (RAISE_DECK_LANGUAGES_ENABLED, with Vizzy's deck tools on): "1",
     * or "" so a chat that had it loses it. Raise Ops is told a deck is in its own language only on "1".
     */
    raiseDeckLanguages?: string | null;
    /**
     * Pitch scripts (RAISE_SCRIPTS_ENABLED, with Vizzy's deck tools on): "1", or "" so a chat that had
     * it loses it. Raise Ops writes a deck's pitch script only on "1".
     */
    raiseScripts?: string | null;
    /**
     * Finding investors through a tool the brand connected (ADR-0051), for an admin: "1" while one is
     * connected, or "" so a chat that had it loses it. Raise Ops searches with it only on "1".
     */
    raiseFind?: string | null;
    /**
     * The firms added from a tool's search that have nobody on the board (RAISE_FOUND_FIRMS_ENABLED), for
     * an admin, with a tool connected or not: "1", or "" so a chat that had it loses it. Raise Ops
     * names them only on "1".
     */
    raiseFirms?: string | null;
    /**
     * Which of the brand's own investors fit what it is raising (RAISE_BRIEF_ENABLED), for an admin, with
     * a tool connected or not: "1", or "" so a chat that had it loses it. Raise Ops reads them only on "1".
     */
    raiseLists?: string | null;
    /**
     * Idea pages for this brand (VIZZY_SITES_ENABLED and its site_build grant): "1", or "" without the
     * grant so a chat that had it loses it. Nothing while the switch is off, as "" would tell Vizzy the
     * plan leaves pages out: a chat that had "1" keeps the tools, and the route answers unavailable.
     * Campaign Ops plans, writes and changes pages only on "1".
     */
    sitePages?: string | null;
    /**
     * The brand profile's rev (ONBOARDING_ENABLED): digits only, so it stays brace-free. Vizzy
     * reads the profile again when it changes (callbacks/business_profile.py); "" = no profile.
     */
    profileRev?: string | null;
    /**
     * Which of the brand's skills are on (BRAND_SKILLS_ENABLED), as a short hash: Vizzy reads their
     * names again when it changes (callbacks/brand_skills.py). "" = none on, "x" = couldn't be read.
     */
    skillsRev?: string | null;
  },
): string {
  const payload: Record<string, unknown> = {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    region: ctx.region,
    traceId,
  };
  if (extras?.ctxToken) payload.ctxToken = extras.ctxToken;
  // Both kept when empty: the agent keeps every key it's sent, so "" is how a chat that
  // moved off a launch or journey page clears the one it named before.
  if (typeof extras?.campaignId === "string") payload.campaignId = extras.campaignId;
  if (extras?.connectionId) payload.connectionId = extras.connectionId;
  if (typeof extras?.journeyId === "string") payload.journeyId = extras.journeyId;
  if (extras?.page) payload.page = extras.page;
  if (extras?.workspaceId) payload.workspaceId = extras.workspaceId;
  if (extras?.planId) payload.planId = extras.planId;
  // Kept when empty, like the journey: "" clears the person an earlier page named.
  if (typeof extras?.personId === "string") payload.personId = extras.personId;
  // Kept when empty too ("" clears the deck an earlier page named); only an id the envelope can carry.
  if (typeof extras?.raiseDocId === "string" && /^[A-Za-z0-9_-]{0,64}$/.test(extras.raiseDocId)) payload.raiseDocId = extras.raiseDocId;
  // "1" or "" only: "" clears it agent-side.
  if (typeof extras?.raiseReasons === "string" && /^1?$/.test(extras.raiseReasons)) payload.raiseReasons = extras.raiseReasons;
  if (typeof extras?.raiseShortlist === "string" && /^1?$/.test(extras.raiseShortlist)) payload.raiseShortlist = extras.raiseShortlist;
  if (typeof extras?.raiseRoomQuestions === "string" && /^1?$/.test(extras.raiseRoomQuestions)) payload.raiseRoomQuestions = extras.raiseRoomQuestions;
  if (typeof extras?.raiseRoom === "string" && /^1?$/.test(extras.raiseRoom)) payload.raiseRoom = extras.raiseRoom;
  if (typeof extras?.raiseApplications === "string" && /^1?$/.test(extras.raiseApplications)) payload.raiseApplications = extras.raiseApplications;
  if (typeof extras?.raiseCapTable === "string" && /^1?$/.test(extras.raiseCapTable)) payload.raiseCapTable = extras.raiseCapTable;
  if (typeof extras?.raiseDeckLanguages === "string" && /^1?$/.test(extras.raiseDeckLanguages)) payload.raiseDeckLanguages = extras.raiseDeckLanguages;
  if (typeof extras?.raiseScripts === "string" && /^1?$/.test(extras.raiseScripts)) payload.raiseScripts = extras.raiseScripts;
  if (typeof extras?.raiseFind === "string" && /^1?$/.test(extras.raiseFind)) payload.raiseFind = extras.raiseFind;
  if (typeof extras?.raiseFirms === "string" && /^1?$/.test(extras.raiseFirms)) payload.raiseFirms = extras.raiseFirms;
  if (typeof extras?.raiseLists === "string" && /^1?$/.test(extras.raiseLists)) payload.raiseLists = extras.raiseLists;
  if (typeof extras?.sitePages === "string" && /^1?$/.test(extras.sitePages)) payload.sitePages = extras.sitePages;
  // Kept when empty too ("" = no profile any more); anything but digits is never sent.
  if (typeof extras?.profileRev === "string" && /^\d{0,12}$/.test(extras.profileRev)) payload.profileRev = extras.profileRev;
  if (typeof extras?.skillsRev === "string" && /^(?:[0-9a-f]{12}|x)?$/.test(extras.skillsRev)) payload.skillsRev = extras.skillsRev;
  // Operator content language for the root agent. Omitted for English so the
  // common-case envelope is unchanged; the Python side no-ops on "en" anyway.
  if (extras?.locale && extras.locale !== "en") payload.locale = extras.locale;
  const modePrefix = mode ? `[mode:${mode}] ` : "";
  return `[ctx:${JSON.stringify(payload)}] ${modePrefix}`;
}

/** Memory Bank scope key — composite prevents cross-tenant memory bleed. */
export function compositeUserId(ctx: TenantContext): string {
  return `${ctx.tenantId}_${ctx.userId}`;
}

/** Invoke a non-streaming class_method (session/memory ops) via `:query`. */
export async function callClassMethod<T = unknown>(
  method: string,
  input: Record<string, unknown>,
): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(reasoningEngineUrl("query"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ class_method: method, input }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`agent_runtime_${method}_${res.status}: ${detail}`.trim());
  }
  return (await res.json()) as T;
}

// ── Session helpers ──────────────────────────────────────────────────────────

/** Defensively pull a session id out of varying Agent Runtime response shapes. */
function extractSessionId(payload: unknown): string | null {
  const obj = payload as Record<string, unknown> | null;
  const output = (obj?.output ?? obj) as Record<string, unknown> | undefined;
  const id = output?.id ?? output?.sessionId ?? output?.session_id;
  return typeof id === "string" ? id : null;
}

/** The expiry the engine's create answer shows, if any (ADK 2.2.0's answer has none). */
function extractExpireTime(payload: unknown): unknown {
  const obj = payload as Record<string, unknown> | null;
  const output = (obj?.output ?? obj) as Record<string, unknown> | undefined;
  return output?.expireTime ?? output?.expire_time;
}

/**
 * An error's code for a log line: the part before any detail (callClassMethod puts the engine's
 * answer after a colon), so a log line never carries an id or a word.
 */
export function agentErrorCode(err: unknown): string {
  const code = (err instanceof Error ? err.message : "").split(":")[0]?.trim() ?? "";
  return /^[A-Za-z0-9_]{1,80}$/.test(code) ? code : "error";
}

/** Statuses that mean a rate limit or a moment of unavailability, never an answer to what was asked. */
const TRANSIENT_STATUSES = new Set(["429", "502", "503", "504"]);

/**
 * Whether a class method's failure was a rate limit or a moment of unavailability rather than an
 * answer to what was asked: a 429, 502, 503 or 504, Google's RESOURCE_EXHAUSTED, UNAVAILABLE or
 * DEADLINE_EXCEEDED in the answer, or no answer from the engine at all (the network or the token).
 */
export function isTransientAgentError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  const status = message.match(/^agent_runtime_[a-z_]+?_(\d{3})(?::|$)/)?.[1];
  if (!status) return true;
  return TRANSIENT_STATUSES.has(status) || /\b(RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED)\b/.test(message);
}

/**
 * Start a chat with Vizzy, as an Agent Engine session, and return its id. With
 * VIZZY_CHAT_EXPIRY_ENABLED on, the chat is made to be deleted VIZZY_CHAT_DAYS days after it starts
 * (ADR-0035) and this throws rather than return a chat without its expiry; off, it is made as
 * before, with Google's default of 365 days.
 */
export async function createAgentSession(userId: string): Promise<string | null> {
  const days = vizzyChatExpiryDays();
  if (days !== null) return createExpiringSession(userId, days);
  const out = await callClassMethod("async_create_session", { user_id: userId });
  return extractSessionId(out);
}

export async function listAgentSessions(userId: string): Promise<unknown> {
  return callClassMethod("async_list_sessions", { user_id: userId });
}

export async function getAgentSession(
  userId: string,
  sessionId: string,
): Promise<unknown> {
  return callClassMethod("async_get_session", {
    user_id: userId,
    session_id: sessionId,
  });
}

// ── Chat expiry (VIZZY_CHAT_EXPIRY_ENABLED, ADR-0035) ────────────────────────────

/**
 * Fetch and a token for the sessions REST API: the runtime account's in the app, and the
 * operator's Application Default Credentials in scripts/vizzy-chat-expiry.ts.
 */
export interface SessionIo {
  fetch: typeof fetch;
  token: () => Promise<string>;
  /**
   * The waits before each retry of a 429 or 503 answer (the script's: SESSIONS_RETRY_DELAYS_MS).
   * None: no retry, as in the app, where a chat shouldn't wait seconds to start.
   */
  retryDelaysMs?: readonly number[];
  /** How to wait (tests pass their own). */
  sleep?: (ms: number) => Promise<void>;
}

const runtimeIo = (): SessionIo => ({ fetch: globalThis.fetch, token: getAccessToken });

/** The script's waits before asking again after a rate limit or a moment of unavailability: 1, 2 and 4 seconds. */
export const SESSIONS_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

/** The most pages of sessions read from one engine (100 a page), so a broken page token can't run for ever. */
export const MAX_SESSION_PAGES = 10_000;

/** Answers worth asking again after a wait: a rate limit, or the service unavailable for a moment. */
const RETRY_STATUSES = new Set([429, 503]);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The deployed engine's resource name: `projects/…/locations/…/reasoningEngines/…`. */
export function agentEngineName(): string {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const resourceId = process.env.ROOT_AGENT_RESOURCE_ID;
  if (!project || !resourceId) throw new Error("agent_runtime_not_configured");
  return `projects/${project}/locations/${agentLocation()}/reasoningEngines/${resourceId}`;
}

/** Let go of an answer whose body isn't read, so its connection is freed now rather than at garbage collection. */
async function drop(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => {});
}

/** The v1beta1 REST root a session's or an engine's own location serves it from. */
function sessionsApi(name: string): string {
  return `https://${name.split("/")[3]}-aiplatform.googleapis.com/v1beta1`;
}

/** One sessions REST call with the io's token, asked again after each of its waits on a 429 or 503. */
async function sessionsFetch(io: SessionIo, url: string, init: { method?: string; body?: string } = {}): Promise<Response> {
  const delays = io.retryDelaysMs ?? [];
  for (let attempt = 0; ; attempt++) {
    const res = await io.fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${await io.token()}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    });
    if (!RETRY_STATUSES.has(res.status) || attempt >= delays.length) return res;
    await drop(res);
    await (io.sleep ?? wait)(delays[attempt]!);
  }
}

/**
 * Set one session's expiry (`PATCH …/sessions/{id}?updateMask=expireTime`), by its resource name.
 * Needs aiplatform.sessions.update. Throws `chat_expiry_<status>` when Google refuses it, and
 * `chat_expiry_bad_session` for a name that isn't one, before any call.
 */
export async function setAgentSessionExpiry(name: string, expireTime: string, io: SessionIo = runtimeIo()): Promise<void> {
  if (!isSessionName(name)) throw new Error("chat_expiry_bad_session");
  const res = await sessionsFetch(io, `${sessionsApi(name)}/${name}?updateMask=expireTime`, {
    method: "PATCH",
    body: JSON.stringify({ expireTime }),
  });
  // The answer's body (the session) is never read.
  await drop(res);
  if (!res.ok) throw new Error(`chat_expiry_${res.status}`);
}

/**
 * Whether a chat the browser names is still open (VIZZY_CHAT_EXPIRY_ENABLED). The engine's runner
 * makes a missing session again by itself (ADK's AdkApp builds it with auto_create_session), with
 * Google's 365 day default, so a chat that has been deleted must be caught before a turn runs in
 * it. `GET …/sessions/{id}` reads the session alone, never its events. Needs aiplatform.sessions.get.
 * false: gone (404), not this person's, or past its expiry. Throws `chat_session_get_<status>` when
 * Google answers anything else, so the caller can go on as before.
 */
export async function agentSessionOpen(userId: string, sessionId: string, io: SessionIo = runtimeIo()): Promise<boolean> {
  const name = `${agentEngineName()}/sessions/${sessionId}`;
  if (!isSessionName(name)) return false;
  const res = await sessionsFetch(io, `${sessionsApi(name)}/${name}`);
  if (res.status === 404) {
    await drop(res);
    return false;
  }
  if (!res.ok) {
    await drop(res);
    throw new Error(`chat_session_get_${res.status}`);
  }
  const session = (await res.json()) as { userId?: string; expireTime?: string };
  if (session.userId !== userId) return false;
  const expires = timeMs(session.expireTime);
  return expires === null || expires > Date.now();
}

/** A session as the engine's list shows it, with the fields read here. */
type ListedSession = SessionTimes & { userId?: string };

/**
 * Every session on an engine (`GET …/sessions`, 100 a page, following nextPageToken), and what
 * `keep` takes from each. Needs aiplatform.sessions.list, which the runtime account doesn't have.
 * `fields` asks Google for those alone, so nothing else of a session is sent. Throws
 * `chat_sessions_list_<status>` when Google refuses a page (after the io's retries),
 * `chat_sessions_list_loop` when a page token comes back twice, and `chat_sessions_list_too_many`
 * past `maxPages` pages.
 */
async function everySession<T>(engine: string, io: SessionIo, keep: (s: ListedSession) => T[], opts: { maxPages?: number; fields?: string } = {}): Promise<T[]> {
  if (!isSessionName(`${engine}/sessions/0`)) throw new Error("chat_sessions_bad_engine");
  const out: T[] = [];
  const seen = new Set<string>();
  let pageToken = "";
  for (let pages = 0; ; pages++) {
    if (pages >= (opts.maxPages ?? MAX_SESSION_PAGES)) throw new Error("chat_sessions_list_too_many");
    const query = new URLSearchParams({ pageSize: "100", ...(opts.fields ? { fields: opts.fields } : {}), ...(pageToken ? { pageToken } : {}) });
    const res = await sessionsFetch(io, `${sessionsApi(engine)}/${engine}/sessions?${query}`);
    if (!res.ok) {
      await drop(res);
      throw new Error(`chat_sessions_list_${res.status}`);
    }
    const page = (await res.json()) as { sessions?: ListedSession[]; nextPageToken?: string };
    for (const s of page.sessions ?? []) out.push(...keep(s));
    const next = typeof page.nextPageToken === "string" ? page.nextPageToken : "";
    if (!next) return out;
    if (seen.has(next)) throw new Error("chat_sessions_list_loop");
    seen.add(next);
    pageToken = next;
  }
}

/** Every session's name and its two times, for scripts/vizzy-chat-expiry.ts: never its user or its state. */
export async function listAgentSessionTimes(engine: string, io: SessionIo = runtimeIo(), maxPages: number = MAX_SESSION_PAGES): Promise<SessionTimes[]> {
  return everySession(engine, io, (s) => [{ name: s.name, createTime: s.createTime, expireTime: s.expireTime }], { maxPages });
}

/**
 * A brand's chats with Vizzy, by their names, for Delete a brand (src/lib/brands/delete.ts): every
 * session whose user is somebody in it, `<brand>_<user id>` (compositeUserId). A user id has no
 * underscore, so a brand whose id starts with this one's never counts. Runs as the operator, since
 * the runtime account can't list sessions, and asks Google for names and users only.
 */
export async function listBrandChats(tenantId: string, io: SessionIo = runtimeIo()): Promise<string[]> {
  if (!tenantId) throw new Error("chat_sessions_bad_brand");
  const its = `${tenantId}_`;
  return everySession(
    agentEngineName(),
    io,
    ({ name, userId }) => (typeof name === "string" && typeof userId === "string" && userId.startsWith(its) && userId.length > its.length && !userId.slice(its.length).includes("_") ? [name] : []),
    { fields: "sessions(name,userId),nextPageToken" },
  );
}

/** Delete one chat by its name (`DELETE …/sessions/{id}`, with every message in it). One that is gone already is fine. */
export async function deleteAgentSession(name: string, io: SessionIo = runtimeIo()): Promise<void> {
  if (!isSessionName(name)) throw new Error("chat_session_bad_name");
  const res = await sessionsFetch(io, `${sessionsApi(name)}/${name}`, { method: "DELETE" });
  await drop(res);
  if (!res.ok && res.status !== 404) throw new Error(`chat_session_delete_${res.status}`);
}

/**
 * VIZZY_CHAT_EXPIRY_ENABLED. The create asks for a `ttl` of `days`: ADK's AdkApp passes it on to
 * the session service. The engine's declared schema names only user_id, session_id and state, so
 * when it refuses the ttl, the chat is made plainly instead. A rate limit or an engine that isn't
 * answering (isTransientAgentError) is no refusal: the create fails straight away. Either way, unless the create's answer
 * shows the right expiry (ADK 2.2.0's never does), the expiry is set straight after, through the
 * sessions REST API (needs aiplatform.sessions.update for the runtime account). It counts from a
 * moment before the create, so the chat never outlives its days, except a one day chat: Google
 * wants an expiry at least 24 hours after the session was made, so that one goes 24 hours and 5
 * minutes after the create came back.
 *
 * - The ttl was taken but the PATCH failed: the chat is used, since the engine took its expiry,
 *   and `agent_session_expiry_unconfirmed` is logged. scripts/vizzy-chat-expiry.ts finds any it
 *   missed.
 * - The chat was made plainly and the PATCH failed: it would keep Google's 365 days, so it is
 *   deleted again (best effort) and this throws `agent_session_expiry_unset`.
 * Codes only in the log, never an id or a word.
 */
async function createExpiringSession(userId: string, days: number): Promise<string> {
  let startedAt = Date.now();
  let withTtl = true;
  let out: unknown;
  try {
    out = await callClassMethod("async_create_session", { user_id: userId, ttl: chatTtl(days) });
  } catch (err) {
    // A rate limit or an engine that isn't answering refused nothing: asking again plainly would
    // only add load. The caller shows its retry message.
    if (isTransientAgentError(err)) throw err;
    console.warn("[agent-session] create with ttl refused:", agentErrorCode(err));
    withTtl = false;
    startedAt = Date.now();
    out = await callClassMethod("async_create_session", { user_id: userId });
  }
  const id = extractSessionId(out);
  if (!id) throw new Error("agent_session_no_id");
  // Counted from a moment before the create, with Google's 24 hour minimum counted from after it.
  const wantMs = chatExpireMs(startedAt, days, Date.now());
  if (expiryMatches(extractExpireTime(out), wantMs)) return id;
  try {
    await setAgentSessionExpiry(`${agentEngineName()}/sessions/${id}`, new Date(wantMs).toISOString());
    return id;
  } catch (err) {
    if (withTtl) {
      console.warn("[agent-session] agent_session_expiry_unconfirmed:", agentErrorCode(err));
      return id;
    }
    console.error("[agent-session] agent_session_expiry_unset:", agentErrorCode(err));
    await callClassMethod("async_delete_session", { user_id: userId, session_id: id }).catch((e: unknown) =>
      console.warn("[agent-session] delete after expiry unset failed:", agentErrorCode(e)),
    );
    throw new Error("agent_session_expiry_unset");
  }
}

// ── Vertex SSE re-framing ──────────────────────────────────────────────────────

/**
 * Normalized event the browser consumes. MUST stay in sync with the client's
 * StreamEvent union in src/components/admin/chat/streamTypes.ts.
 */
export type NormalizedAgentEvent =
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | { type: "tool_start"; toolName: string; args?: Record<string, unknown> }
  | { type: "tool_result"; toolName: string; result?: Record<string, unknown> };

type VertexPart = {
  text?: string;
  thought?: boolean;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  function_call?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name?: string; response?: Record<string, unknown> };
  function_response?: { name?: string; response?: Record<string, unknown> };
};
/**
 * One ADK event from the engine's stream. Every field may be missing or, from a stream we don't
 * control, of another shape, so readers outside the ones here guard each read
 * (src/lib/agents/vizzyTrace.ts).
 */
export type VertexEvent = {
  content?: { role?: string; parts?: VertexPart[] };
  partial?: boolean;
  /** One model call's tokens (Agent Engine sends ADK events as snake_case JSON). */
  usage_metadata?: EventUsage;
  usageMetadata?: EventUsage;
  model_version?: string;
  modelVersion?: string;
  /** The agent that wrote the event (ADK): the root agent, or one of its helpers. */
  author?: string;
  /** Vizzy's version stamp rides here under `vizzy` (VIZZY_STAMP_ENABLED; src/lib/types/vizzyTrace.ts). */
  custom_metadata?: Record<string, unknown>;
  customMetadata?: Record<string, unknown>;
  /** What ADK puts here when a model call ended with no content: a finish or block reason, such as SAFETY. */
  error_code?: string;
  errorCode?: string;
  /** The model's finish reason, such as STOP or MAX_TOKENS. */
  finish_reason?: string;
  finishReason?: string;
  /** An error record in place of an event. Its words are never read. */
  error?: unknown;
};

/** A stream event's token counts, under either spelling. */
type EventUsage = {
  total_token_count?: number;
  totalTokenCount?: number;
  prompt_token_count?: number;
  promptTokenCount?: number;
  candidates_token_count?: number;
  candidatesTokenCount?: number;
  thoughts_token_count?: number;
  thoughtsTokenCount?: number;
  cached_content_token_count?: number;
  cachedContentTokenCount?: number;
  tool_use_prompt_token_count?: number;
  toolUsePromptTokenCount?: number;
};

const count = (...values: unknown[]) => {
  const n = values.find((v) => typeof v === "number");
  return typeof n === "number" && n > 0 ? Math.floor(n) : 0;
};

/**
 * Add one stream event's model tokens to a turn's totals, by model and kind (USAGE_METER_ENABLED),
 * the same kinds gemini.ts counts (src/lib/types/usageMeter.ts): input holds the prompt and tool
 * results fed back, cached is inside input. Only events that aren't partial count: a streamed
 * partial carries the same usage as the final copy.
 */
export function addChatUsage(evt: VertexEvent, totals: Map<string, ModelTokens>): void {
  if (evt.partial === true) return;
  const meta = evt.usage_metadata ?? evt.usageMetadata;
  const total = count(meta?.total_token_count, meta?.totalTokenCount);
  if (!total) return;
  const model = (evt.model_version ?? evt.modelVersion ?? "vizzy").slice(0, 80);
  const was = totals.get(model) ?? { total: 0, input: 0, output: 0, thinking: 0, cached: 0 };
  totals.set(model, {
    total: was.total + total,
    input: was.input + count(meta?.prompt_token_count, meta?.promptTokenCount) + count(meta?.tool_use_prompt_token_count, meta?.toolUsePromptTokenCount),
    output: was.output + count(meta?.candidates_token_count, meta?.candidatesTokenCount),
    thinking: was.thinking + count(meta?.thoughts_token_count, meta?.thoughtsTokenCount),
    cached: was.cached + count(meta?.cached_content_token_count, meta?.cachedContentTokenCount),
  });
}

/**
 * The tools with which Vizzy's helpers (its sub-agents, each named `<area>_ops_agent`) build
 * something for a person to accept: a journey or its graph, an invite wave, a content plan or
 * pieces rewritten in it, a deck or its revision, a plan for one person, an idea's page or a
 * carousel drafted whole (a change to a block or a slide is its own action, counted where it saves). Their other tools read,
 * look up or propose fields, which are not builds.
 */
export const SUB_AGENT_BUILD_TOOLS: ReadonlySet<string> = new Set([
  "build_email_journey",
  "draft_invite_wave",
  "draft_content_plan",
  "rewrite_content_nodes",
  "draft_lifecycle_journey",
  "save_lifecycle_graph",
  "save_person_plan",
  "draft_raise_doc",
  "revise_raise_doc",
  "write_idea_page",
  "draft_carousel",
]);

/**
 * Whether the event shows one of Vizzy's helpers finishing a build (AI credits, "Vizzy builds
 * something"): a helper's reply from one of its building tools that says success. Who wrote a
 * turn is not enough on its own: a helper keeps answering the turns after it was handed one, and
 * reads, questions and refusals (needs_*, unavailable, error) build nothing.
 */
export function subAgentBuilt(evt: VertexEvent): boolean {
  if (typeof evt.author !== "string" || !/_ops_agent$/.test(evt.author)) return false;
  return (evt.content?.parts ?? []).some((part) => {
    const fr = part.functionResponse ?? part.function_response;
    return Boolean(fr?.name && SUB_AGENT_BUILD_TOOLS.has(fr.name) && fr.response?.status === "success");
  });
}

/**
 * The paid actions a finished chat turn counts (AI credits): one message, by its mode, and a
 * build when a helper finished building something in it.
 */
export function chatTurnActions(mode: "thinking" | "fast", built: boolean): Partial<Record<CreditActionId, number>> {
  return { [mode === "thinking" ? "vizzy_thinking" : "vizzy_message"]: 1, ...(built ? { vizzy_build: 1 } : {}) };
}

/**
 * Map one Vertex stream event to zero+ normalized events.
 *
 * Text dedup is best-effort: Agent Runtime may stream partial text deltas and
 * then a consolidated non-partial copy of the same turn. We forward deltas and
 * skip the trailing consolidated duplicate (tracked via `sawPartialText`, reset
 * by the caller on each tool boundary). Verify/adjust against a live stream on
 * first deploy — see plan §Phase 2.
 */
export function mapVertexEvent(
  evt: VertexEvent,
  state: { sawPartialText: boolean },
): NormalizedAgentEvent[] {
  const out: NormalizedAgentEvent[] = [];
  const role = evt.content?.role;
  const parts = evt.content?.parts ?? [];
  const isPartial = evt.partial === true;

  for (const part of parts) {
    if (part.thought === true && part.text) {
      out.push({ type: "thought", text: part.text });
      continue;
    }
    if (part.text && role === "model") {
      if (!isPartial && state.sawPartialText) {
        // consolidated duplicate of already-streamed deltas — skip
      } else {
        out.push({ type: "text", text: part.text });
        if (isPartial) state.sawPartialText = true;
      }
    }
    const fc = part.functionCall ?? part.function_call;
    if (fc) {
      out.push({ type: "tool_start", toolName: fc.name ?? "tool", args: fc.args ?? {} });
      state.sawPartialText = false; // new turn after a tool call
    }
    const fr = part.functionResponse ?? part.function_response;
    if (fr) {
      out.push({ type: "tool_result", toolName: fr.name ?? "tool", result: fr.response ?? {} });
    }
  }
  return out;
}

/** Parse a raw upstream chunk (SSE `data:` lines OR NDJSON) into JSON events. */
export function parseUpstreamRecords(records: string[]): VertexEvent[] {
  const events: VertexEvent[] = [];
  for (const raw of records) {
    let line = raw.trim();
    if (!line || line === "[DONE]") continue;
    if (line.startsWith("data:")) line = line.slice(5).trim();
    else if (line.startsWith("event:") || line.startsWith(":")) continue;
    if (!line || line === "[DONE]") continue;
    try {
      events.push(JSON.parse(line) as VertexEvent);
    } catch {
      // partial/non-JSON line — skip
    }
  }
  return events;
}
