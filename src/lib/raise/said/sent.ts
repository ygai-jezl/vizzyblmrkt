import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import type { EventActor } from "@/lib/ontology/events";
import { forTenant, getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { lookOf } from "@/lib/raise/docs/looks";
import { markVersionSent, readRaiseDoc } from "@/lib/raise/docs/store";
import { RAISE_DOC_ID } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { clearFollowUpsAfterWrite, personValues } from "@/lib/raise/pipeline/followups";
import { todayFor } from "@/lib/raise/pipeline/due";
import { deckSentValue } from "./deckSent";
import { isRaiseIntroKeepEnabled, isRaiseLookResultsEnabled, isRaiseMessageHistoryEnabled } from "./flags";
import { closeDeckDraft } from "@/lib/agentRecord/deckDrafts";
import { keepSent, SentWordsShape } from "./kept";
import { keepMessage } from "./messages";
import type { SentMessageView } from "./messageView";
import { touchedOn } from "./touched";

/**
 * I sent it (RAISE_REASONS_ENABLED, decision 5): the admin sent the intro themselves, so in one write
 * through the field writer Stage moves forward (Research or none to Contacted, Plan to Applied on the
 * funding kit; a later stage is never moved back), Last touch is today in the brand's time zone, and
 * Deck sent names the deck version and its look. The version is the deck's newest when the request
 * names none (the Intro panel never does, so a deck Vizzy tuned after the page loaded is recorded as
 * it is now). That version is marked sent on the deck first, so it is never trimmed (decision 8).
 * Needs Deck sent on the list (Set up for raising adds it). Nothing is sent from here.
 *
 * With no deck named (a first LinkedIn note often goes before any deck), Stage and Last touch
 * change the same way and Deck sent is left as it was. With RAISE_INTRO_KEEP_ENABLED the words sent
 * are kept on the person's record beside the words their draft was offered (./kept.ts); a write
 * that fails there answers `kept: false` and never undoes the rest. With
 * RAISE_MESSAGE_HISTORY_ENABLED every I sent it keeps one message in the person's own store
 * (./messages.ts), with or without words: how it went, the deck, and the words sent beside the words
 * offered; it answers `kept` and the message as `intro`, newest first on the panel.
 *
 * With RAISE_LOOK_RESULTS_ENABLED it also keeps the person's first send (`raiseFirstSent`), written
 * once and never changed, so Which looks land counts them under the deck that opened the door while
 * Deck sent shows the latest. It never fails the request.
 */

export type ApiResult = { status: number; body: unknown };

export const SENT_LIMIT: RateLimitConfig = { prefix: "raise_sent", burstLimit: 20, hourlyLimit: 300 };

const SentBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    /** Left out: no deck went with it, so Deck sent stays as it was. */
    docId: z.string().regex(RAISE_DOC_ID).optional(),
    /** Left out: the deck's newest version. */
    n: z.number().int().min(1).optional(),
    /** The words sent, kept with RAISE_INTRO_KEEP_ENABLED. */
    ...SentWordsShape,
  })
  .strict()
  .refine((b) => b.n === undefined || b.docId !== undefined, { message: "a version needs its deck" });

/** Where each not-started stage moves: Research to Contacted (raising), Plan to Applied (funding). None moves to Contacted, or Applied on a funding-only list. */
const FORWARD: Readonly<Record<string, readonly string[]>> = { research: ["contacted"], plan: ["applied"], none: ["contacted", "applied"] };

export interface SentDeps {
  db?: FirestoreLike;
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

export async function sentRequest(ctx: TenantContext, raw: unknown, deps: SentDeps = {}): Promise<ApiResult> {
  const body = SentBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, SENT_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { personId, docId } = body.data;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  const lastTouch = rf.byPreset["raise.last_touch"];
  const deckSent = rf.byPreset["raise.deck_sent"];
  if (!rf.stage || !lastTouch || !deckSent || lastTouch.type !== "date" || deckSent.type !== "text") return { status: 409, body: { error: "setup_needed" } };
  const values = await personValues(ctx, personId, deps.db);
  if (!values) return { status: 404, body: { error: "not_found" } };
  let deck: { docId: string; n: number; value: string } | null = null;
  if (docId) {
    const doc = await readRaiseDoc(ctx, docId, deps);
    if (!doc) return { status: 404, body: { error: "deck_not_found" } };
    const n = body.data.n ?? doc.version;
    const version = doc.versions.find((v) => v.n === n);
    if (!version) return { status: 404, body: { error: "version_not_kept" } };
    const marked = await markVersionSent(ctx, docId, n, deps);
    if (!marked.ok) return { status: marked.status, body: { error: marked.error } };
    // Agent record: sending Vizzy's version, or a later one, keeps it (never throws).
    await closeDeckDraft(ctx, docId, { kind: "sent", n, version }, { db: deps.db });
    deck = { docId, n, value: deckSentValue({ title: version.title, n, lookLabel: lookOf(version.look).label, docId }) };
  }

  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const stageField = rf.stage.field.key;
  const current = typeof values[stageField] === "string" ? (values[stageField] as string) : null;
  const at = current ? rf.stage.options.find((o) => o.optionId === current) : null;
  const role = current ? (at?.role ?? "active") : "open";
  const targets = FORWARD[current ? (at?.preset ?? "") : "none"] ?? [];
  const forward = targets.map((preset) => rf.stage!.options.find((o) => !o.archived && o.preset === preset)).find(Boolean);
  const moveStage = role === "open" && !!forward && forward.optionId !== current;
  const changes: Record<string, unknown> = {
    [lastTouch.key]: todayFor(tenant?.timeZone, now),
    ...(deck ? { [deckSent.key]: deck.value } : {}),
    ...(moveStage ? { [stageField]: forward!.optionId } : {}),
  };
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const r = await setFieldValues(ctx, { object: "person", recordId: personId, changes, by, source: "editor", nowIso: now.toISOString(), ...(moveStage ? { expect: { [stageField]: current } } : {}) }, { db: deps.db });
  if (!r.ok) {
    if (r.error === "not_found") return { status: 404, body: { error: "not_found" } };
    if (r.error === "stale") return { status: 409, body: { error: "stale" } };
    return { status: 400, body: { error: "invalid_value" } };
  }
  // A new Last touch clears their quiet follow-ups, as on the board (follow-ups on; never throws).
  if (r.changed.length) await clearFollowUpsAfterWrite(ctx, personId, r.changed, by, { db: deps.db, now });
  // Which looks land: the first send, once (a later send never changes it).
  if (deck && isRaiseLookResultsEnabled()) {
    const first = { docId: deck.docId, n: deck.n, at: now.toISOString() };
    await forTenant(ctx, deps.db)
      .contacts.claim(personId, (c) => (c.raiseFirstSent ? null : { raiseFirstSent: first }))
      .catch((err) => console.warn(`[raise] first send for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error"));
  }
  // Keeping intros: the words sent, beside the words offered (never throws).
  const w = body.data;
  const history = isRaiseMessageHistoryEnabled();
  // Messages to a person: one message for every I sent it, words or not (never throws).
  // What their record showed before this send: a touch, a deck or a stage past the first means a
  // message may have gone before, so the oldest kept is not called their first.
  const touchedBefore = touchedOn(rf, values);
  const routeIn = rf.byPreset["raise.route_in"];
  const kept = history
    ? await keepMessage(
        ctx,
        personId,
        { channel: w.channel ?? null, subject: w.subject ?? "", body: w.body ?? "", privacyLine: w.privacyLine ?? null, draftId: w.draftId ?? null, docId: deck?.docId ?? null, n: deck?.n ?? null, routeIn: !!routeIn && typeof values[routeIn.key] === "string" && !!(values[routeIn.key] as string).trim(), touchedBefore },
        { db: deps.db, nowIso: now.toISOString() },
      )
    : null;
  const message = kept?.message ?? null;
  const intro =
    !history && w.body !== undefined && w.channel
      ? await keepSent(ctx, personId, { channel: w.channel, subject: w.subject ?? "", body: w.body, privacyLine: w.privacyLine ?? null, draftId: w.draftId ?? null, docId: deck?.docId ?? null, n: deck?.n ?? null }, { db: deps.db, nowIso: now.toISOString() })
      : null;
  const shown: SentMessageView | null = message
    ? { id: message.id, channel: message.channel, subject: message.subject, body: message.body, privacyLine: message.privacyLine, drafted: message.drafted, edited: message.edited, at: message.at, first: !!kept?.first, ...(message.toIntroducer === undefined ? {} : { toIntroducer: message.toIntroducer }) }
    : null;
  return {
    status: 200,
    body: {
      ok: true,
      stage: moveStage ? forward!.label : null,
      lastTouch: changes[lastTouch.key],
      deckSent: deck ? deck.value : null,
      ...(history ? { kept: !!message, intro: shown, complete: kept?.complete ?? null, since: kept?.since ?? null } : isRaiseIntroKeepEnabled() && w.body?.trim() ? { kept: !!intro, intro } : {}),
    },
  };
}
