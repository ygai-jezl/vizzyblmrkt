import { NextResponse } from "next/server";
import { aiUsage, countActions } from "@/lib/plans/meter";
import type { CreditActionId } from "@/lib/plans/credits";
import type { ModelTokens } from "@/lib/types/usageMeter";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import {
  isAgentRuntimeConfigured,
  getAccessToken,
  reasoningEngineUrl,
  contextEnvelope,
  compositeUserId,
  createAgentSession,
  mapVertexEvent,
  parseUpstreamRecords,
  addChatUsage,
  subAgentBuilt,
  chatTurnActions,
  agentErrorCode,
  agentSessionOpen,
} from "@/lib/agents/agentRuntime";
import { CHAT_ENDED_MESSAGE } from "@/lib/agents/chatExpiry";
import { isVizzyChatExpiryEnabled, isVizzyTraceEnabled } from "@/lib/agents/flags";
import { countVizzyTurn, newTurnTrace, traceEvent, upstreamOutcome } from "@/lib/agents/vizzyTrace";
import { envelopeInputs, keepTurnInputs } from "@/lib/agents/inputs";
import type { TurnOutcome } from "@/lib/types/vizzyTrace";
import { mintCanvasContextOrNull } from "@/lib/canvas/auth";
import { getTenantById } from "@/lib/tenant/registry";
import { normalizeLocale } from "@/lib/i18n/locale";
import { isPersonInContextEnabled } from "@/lib/audience/peopleFlags";
import { isOnboardingEnabled } from "@/lib/onboarding/flags";
import { profileRevFor } from "@/lib/onboarding/profileRev";
import { keepSkillUses, noteSkillsLoaded } from "@/lib/brandSkills/uses";
import { skillsRevFor } from "@/lib/brandSkills/vizzy";
import { deckLanguagesForVizzy, isVizzyRaiseEnabled, scriptsForVizzy } from "@/lib/raise/docs/flags";
import { raiseReasonsForVizzy } from "@/lib/raise/said/vizzy";
import { raiseShortlistForVizzy } from "@/lib/raise/shortlist/vizzy";
import { findForVizzy } from "@/lib/raise/find/vizzy";
import { roomQuestionsForVizzy } from "@/lib/raise/room/chat/vizzy";
import { roomForVizzy } from "@/lib/raise/room/vizzy";
import { applicationsForVizzy, capTableForVizzy } from "@/lib/raise/applications/api";
import { sitePagesForVizzy } from "@/lib/sites/vizzy/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Dashboard root-agent chat proxy. Authenticates via the same-origin admin
 * session, then streams from the deployed Agent Runtime reasoningEngine
 * (`:streamQuery?alt=sse`), injecting tenant/user context as a `[ctx:{…}]`
 * message prefix (Vertex rejects unknown root fields). The raw Vertex SSE is
 * re-framed into the normalized event vocabulary the client hook consumes
 * (`thought | text | tool_start | tool_result | done | error`).
 *
 * Before the agent is deployed (no ROOT_AGENT_RESOURCE_ID), it streams a clear
 * "not configured" message so the dashboard stays usable.
 */
const Body = z.object({
  message: z.string().min(1).max(8000),
  // nullish (not optional): the client hook starts sessionId as `null` and sends
  // it on the first turn — `optional()` would 400 on null.
  sessionId: z.string().nullish(),
  mode: z.enum(["thinking", "fast"]).default("thinking"),
  // The launch the operator is working in, if any. Lets the Campaign Ops
  // sub-agent author a journey draft for the right campaign.
  campaignId: z.string().max(200).nullish(),
  // The lifecycle journey page the operator is chatting from, if any — lets the
  // Lifecycle Ops sub-agent edit THAT journey. Brace-free ids only (they ride in
  // the [ctx:{…}] envelope). An empty journeyId (the Ask Vizzy panel off a journey
  // page, journey styles on) tells Vizzy there's no journey in view any more.
  connectionId: z.string().max(64).regex(/^[A-Za-z0-9_-]+$/).nullish(),
  journeyId: z.string().max(64).regex(/^[A-Za-z0-9_-]*$/).nullish(),
  // The content programme / plan in view (nav v2 phase 4) — for Vizzy's content tools.
  workspaceId: z.string().max(64).regex(/^[A-Za-z0-9_-]+$/).nullish(),
  planId: z.string().max(64).regex(/^[A-Za-z0-9_-]+$/).nullish(),
  // The person whose page is in view, by our id for them (LIFECYCLE_PERSON_BRIEF, or
  // AUDIENCE_VIZZY_FIELDS_ENABLED). An empty one tells Vizzy there's no person in view any more.
  personId: z.string().max(128).regex(/^[A-Za-z0-9_-]*$/).nullish(),
  // The deck in view on Content › Raise kit (VIZZY_RAISE_ENABLED). An empty one tells Vizzy
  // there's no deck in view any more.
  raiseDocId: z.string().max(64).regex(/^[A-Za-z0-9_-]*$/).nullish(),
  // The admin page in view, as its breadcrumb. Brace- and bracket-free because it
  // rides inside the `[ctx:{...}]` envelope, which older engines parsed with a non-greedy regex
  // that a `}]` cut short (context_envelope.py now reads it as JSON).
  page: z.string().max(160).regex(/^[^{}[\]\\"]*$/).nullish(),
});

const encoder = new TextEncoder();
const sse = (event: unknown) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;

  const ctx = await getAdminContext();
  if (!ctx || !ctx.userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { message, sessionId, mode, campaignId, connectionId, journeyId, workspaceId, planId, page } = parsed.data;
  // Only while Vizzy may read a person's situation or their fields: otherwise the id never leaves the app.
  const personId = isPersonInContextEnabled() ? parsed.data.personId : undefined;
  // Only while Vizzy can work on decks: otherwise the envelope is as before.
  const raiseDocId = isVizzyRaiseEnabled() ? parsed.data.raiseDocId : undefined;

  if (!isAgentRuntimeConfigured()) {
    return new Response(unconfiguredStream(), { headers: SSE_HEADERS });
  }

  const traceId = randomUUID();
  const startedAt = Date.now();
  // The brand's skills (BRAND_SKILLS_ENABLED): which are on, read beside the reads below. Never throws.
  const reading = skillsRevFor(ctx);
  const userId = compositeUserId(ctx);
  // Mint a short-lived signed capability token so the Campaign Ops sub-agent can
  // call back to save a journey draft scoped to THIS verified tenant. Null when
  // the signing key isn't configured — chat still works, agent authoring is off.
  const ctxToken = mintCanvasContextOrNull(ctx);
  // Operator content language for Vizzy = the brand's default locale (global
  // tenant registry read; decoupled from `region`). Null/"en" ⇒ no directive.
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const locale = normalizeLocale(tenant?.defaultLocale) ?? "en";
  // What the brand told Vizzy (ONBOARDING_ENABLED): only the profile's rev and the person's view
  // (admin or not) ride in the envelope, from the same read; Vizzy fetches the profile when either
  // changes. Off, the envelope is as before.
  const profileRev = isOnboardingEnabled() ? profileRevFor(tenant?.businessProfile, ctx.role) : undefined;
  // What investors said (RAISE_REASONS_ENABLED): Raise Ops reads pasted replies only on "1".
  const raiseReasons = await raiseReasonsForVizzy(ctx);
  // Investors that fit (RAISE_SHORTLIST_ENABLED): Raise Ops shortlists the board's firms only on "1".
  const raiseShortlist = await raiseShortlistForVizzy(ctx);
  // Ask the room's questions (ROOM_QUESTIONS_ENABLED): Raise Ops reads them and drafts FAQ answers only on "1".
  const raiseRoomQuestions = await roomQuestionsForVizzy(ctx);
  // Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED): Raise Ops reads the room and suggests changes only on "1".
  const raiseRoom = await roomForVizzy(ctx);
  // Application drafts (RAISE_APPLICATIONS_ENABLED): Raise Ops reads applications and answers their questions only on "1".
  const raiseApplications = await applicationsForVizzy(ctx);
  // The cap table in application drafts (RAISE_CAP_TABLE_ENABLED): Raise Ops may use an application's own cap table list in its answers only on "1".
  const raiseCapTable = capTableForVizzy(raiseApplications);
  // Decks in the brand's language (RAISE_DECK_LANGUAGES_ENABLED): Raise Ops writes a deck in its own language only on "1".
  const raiseDeckLanguages = deckLanguagesForVizzy();
  // Pitch scripts (RAISE_SCRIPTS_ENABLED): Raise Ops writes a deck's 1 or 3 minute script only on "1".
  const raiseScripts = scriptsForVizzy();
  // Finding investors through a connected tool (CONNECTOR_INVESTORS_ENABLED): Raise Ops searches with it only on "1".
  // The firms added that way with nobody on the board (RAISE_FOUND_FIRMS_ENABLED): it names them only on "1".
  // The brand's own investors that fit what it is raising (RAISE_BRIEF_ENABLED): it reads them only on "1".
  const { raiseFind, raiseFirms, raiseLists } = await findForVizzy(ctx);
  // Idea pages (VIZZY_SITES_ENABLED): Campaign Ops plans, writes and changes pages only on "1".
  const sitePages = await sitePagesForVizzy(ctx);
  const skillsRev = await reading;
  const text =
    contextEnvelope(ctx, traceId, mode, { ctxToken, campaignId, locale, connectionId, journeyId, workspaceId, planId, page, personId, raiseDocId, profileRev, raiseReasons, raiseShortlist, raiseRoomQuestions, raiseRoom, raiseApplications, raiseCapTable, raiseDeckLanguages, raiseScripts, raiseFind, raiseFirms, raiseLists, sitePages, skillsRev }) +
    message;

  // STAMP_INPUTS_ENABLED, with VIZZY_TRACE_ENABLED to read the stamps: what the envelope carries, by
  // id only, is this turn's envelope part, sent in it as packEnv so Vizzy's stamps can say what went
  // into each answer (src/lib/agents/inputs.ts). Null with either off, and the message goes as it was.
  const turnInputs = envelopeInputs(text, mode);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: unknown) => {
        try {
          controller.enqueue(sse(event));
        } catch {
          // controller closed (client disconnected)
        }
      };

      let resolvedSession = sessionId ?? null;
      const chatExpiry = isVizzyChatExpiryEnabled();
      // Vizzy's own model calls this turn, by model: counted for the brand however the turn ends.
      const tokens = new Map<string, ModelTokens>();
      // The brand's skills Vizzy loaded this turn, by id, with the version it read.
      const skills = new Map<string, number>();
      // The agent's stream had started: a turn that breaks after this may have used tokens it never reported.
      let streaming = false;
      let broke = false;
      // AI credits: a turn that ran to its end counts one message by its mode, and a build when
      // one of Vizzy's helpers finished building something in it. A turn that failed or broke counts none.
      let finished = false;
      let built = false;
      // VIZZY_TRACE_ENABLED: the turn counted for the brand by the version of Vizzy that answered
      // it, with how it ended. Reading an event never breaks the turn: a throw is only counted.
      const tracing = isVizzyTraceEnabled();
      const trace = newTurnTrace();
      let outcome: TurnOutcome = "start";
      const traceSafe = (evt: unknown) => {
        if (!tracing) return;
        try {
          traceEvent(evt, trace);
        } catch {
          trace.u.trace_error += 1;
        }
      };
      try {
        // VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): a chat the browser still holds may have been deleted,
        // and the engine would make it again by itself with Google's 365 day default and nothing
        // of the old chat. Say it has ended instead. A check that couldn't tell goes on as before.
        if (resolvedSession && chatExpiry) {
          const open = await agentSessionOpen(userId, resolvedSession).catch((err: unknown) => {
            console.warn("[agent-chat] chat check failed:", agentErrorCode(err));
            return null;
          });
          if (open === false) {
            outcome = "ended";
            emit({ type: "error", message: CHAT_ENDED_MESSAGE });
            emit({ type: "done" });
            return;
          }
        }

        // A stable session id is needed for multi-turn continuity. Mint one if
        // the client didn't supply it; degrade to runtime auto-create on failure.
        if (!resolvedSession) {
          try {
            resolvedSession = await createAgentSession(userId);
          } catch (err) {
            if (chatExpiry) console.warn("[agent-chat] session create failed:", agentErrorCode(err));
            else console.warn("[agent-chat] session create failed, auto-creating:", err);
          }
          // VIZZY_CHAT_EXPIRY_ENABLED (ADR-0035): never a turn without a chat of our own, since one
          // the engine made by itself would keep Google's 365 day default. The browser shows its
          // own retry message for an error with no words, and nothing is counted.
          if (!resolvedSession && chatExpiry) {
            outcome = "no_session";
            emit({ type: "error" });
            emit({ type: "done" });
            return;
          }
        }

        const token = await getAccessToken();
        const input: Record<string, unknown> = { user_id: userId, message: turnInputs?.message ?? text };
        if (resolvedSession) input.session_id = resolvedSession;

        const upstream = await fetch(reasoningEngineUrl("streamQuery", true), {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ class_method: "async_stream_query", input }),
        });

        if (!upstream.ok || !upstream.body) {
          outcome = upstreamOutcome(upstream.status);
          const detail = await upstream.text().catch(() => "");
          emit({ type: "error", message: `Agent error (${upstream.status}).` });
          console.error("[agent-chat] upstream not ok:", upstream.status, detail);
          emit({ type: "done", sessionId: resolvedSession ?? undefined });
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        const dedup = { sawPartialText: false };
        streaming = true;
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const evt of parseUpstreamRecords(lines)) {
            traceSafe(evt);
            addChatUsage(evt, tokens);
            noteSkillsLoaded(evt, skills);
            built ||= subAgentBuilt(evt);
            for (const normalized of mapVertexEvent(evt, dedup)) emit(normalized);
          }
        }
        // flush any trailing buffered record
        if (buffer.trim()) {
          for (const evt of parseUpstreamRecords([buffer])) {
            traceSafe(evt);
            addChatUsage(evt, tokens);
            noteSkillsLoaded(evt, skills);
            built ||= subAgentBuilt(evt);
            for (const normalized of mapVertexEvent(evt, dedup)) emit(normalized);
          }
        }
        finished = true;
        if (skills.size && skillsRev !== undefined) {
          const total = [...tokens.values()].reduce((n, t) => n + t.total, 0);
          const used = await keepSkillUses(ctx, skills, { ms: Date.now() - startedAt, tokens: total });
          if (used.length) emit({ type: "skills", skills: used });
        }
        outcome = trace.engineErrors > 0 ? "engine" : "done";

        emit({ type: "done", sessionId: resolvedSession ?? undefined });
      } catch (err) {
        broke = streaming;
        outcome = streaming ? "broke" : "start";
        console.error("[agent-chat] stream error:", err);
        emit({ type: "error", message: "Sorry, I hit an error. Please try again." });
        emit({ type: "done", sessionId: resolvedSession ?? undefined });
      } finally {
        // What the turn used is counted even when its stream broke halfway. Neither count ever
        // throws, and one failing never stops the other. The turn's inputs are kept first, so their
        // counts ride the same write to the week.
        await Promise.allSettled([
          recordChatTokens(ctx, tokens, broke, finished ? chatTurnActions(mode, built) : null),
          tracing ? keepTurnInputs(ctx, turnInputs?.env ?? null, trace).then(() => countVizzyTurn(ctx, trace, outcome, mode)) : Promise.resolve(),
        ]);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

/**
 * A turn's tokens, by model, told to the brand's meter once the turn ends. A turn whose stream
 * broke also counts one lost call, since the model call in flight never reported its tokens. A
 * finished turn's paid actions (AI credits) ride the first of those writes, so a turn is one write.
 */
async function recordChatTokens(
  ctx: Parameters<typeof aiUsage>[0],
  tokens: Map<string, ModelTokens>,
  broke: boolean,
  actions: Partial<Record<CreditActionId, number>> | null,
): Promise<void> {
  const usage = aiUsage(ctx, "vizzy_chat");
  // One turn is one use of the chat, however many models answered in it (and a lost call with them).
  let first = true;
  const next = () => {
    const opts = first ? (actions ? { actions } : {}) : { sameCall: true };
    first = false;
    return opts;
  };
  try {
    for (const [model, n] of tokens) await usage.recordModel(n, model, next());
    if (broke) await usage.recordModel(0, [...tokens.keys()].pop() ?? "vizzy", { lost: true, ...next() });
    // A finished turn that reported no tokens still counts its actions.
    if (first && actions) await countActions(ctx, actions);
  } catch (err) {
    console.warn("[agent-chat] usage not recorded:", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

/** Pre-deploy fallback: explain that the agent isn't wired up yet. */
function unconfiguredStream(): ReadableStream<Uint8Array> {
  const lines = [
    "The root agent isn't deployed yet.",
    "",
    "Deploy `agents/root_agent` to Agent Runtime, then set **ROOT_AGENT_RESOURCE_ID** (and **ROOT_AGENT_LOCATION**) in the App Hosting config. The dashboard chat will connect automatically.",
  ].join("\n");
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of lines.match(/\S+\s*/g) ?? [lines]) {
        controller.enqueue(sse({ type: "text", text: part }));
      }
      controller.enqueue(sse({ type: "done" }));
      controller.close();
    },
  });
}
