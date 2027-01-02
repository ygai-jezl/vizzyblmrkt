import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact } from "@/lib/types/contact";
import type { StoredEvent } from "@/lib/types/ontologyEvent";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { EventActor } from "@/lib/ontology/events";
import type { FieldValue, RecordField } from "@/lib/types/recordField";
import { getContactEmailHistory, type ContactEmailHistoryEntry } from "@/lib/crm/emailHistory";
import { ENVIRONMENT_LABEL, environmentOf, productNameOf } from "@/lib/connect/environments";
import { decodeTimelineCursor, InvalidCursorError, listPersonEvents, TIMELINE_PAGE } from "@/lib/ontology/timeline";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { isContactPersonId } from "@/lib/ontology/person";
import { memberLabel, teamMemberNames, type UserLookup } from "@/lib/team/names";
import { readFieldList } from "./fieldList";
import { valueText } from "./fields";
import { consentWayLabel } from "./newPerson";
import { itemFromEvent } from "@/lib/ontology/consent";
import { consentChangeWords } from "@/lib/consent/view";
import { parseMoveFieldId } from "./personMoves";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord, type IdeaWord } from "@/lib/nav/terms";
import { voiceChatDone } from "@/lib/waitlist/voiceChat";
import { doneInsight } from "@/lib/voiceInsights/view";
import { RAISE_FOLLOWUP_ACTION } from "@/lib/raise/pipeline/followups";
import { QUIET_AFTER_DAYS } from "@/lib/raise/pipeline/due";
import { isInvestorQuietLearningEnabled } from "@/lib/raise/pipeline/flags";
import { TIMELINE_WORDS } from "@/lib/raise/pipeline/words";
import { atFirmFound } from "@/lib/raise/find/words";
import { PASTE_TIMELINE, timelineDetail } from "@/lib/crm/paste/words";
import { readListsSetting } from "@/lib/lists/definitions";
import { LIST_TIMELINE } from "@/lib/lists/words";
import { LIST_STAGE_FIELD } from "@/lib/ontology/events";
import type { ListDefinition } from "@/lib/types/list";
import { isRaiseIntroKeepEnabled, isRaiseMessageHistoryEnabled } from "@/lib/raise/said/flags";
import { keptOf } from "@/lib/raise/said/kept";
import { readMessages } from "@/lib/raise/said/messages";
import { withPrivacy } from "@/lib/raise/said/links";
import { INTRO_WORDS } from "@/lib/raise/said/words";

/**
 * One person's timeline (AUDIENCE_TIMELINE_ENABLED), newest first, a page at a time: what their
 * event history holds (being added, consent, field changes, their stage, product, launch and
 * quiet moves, Vizzy's suggestions, the investor board's follow-ups) beside their sign-ups, the emails their launches sent,
 * their voice chats and the intros sent to them (RAISE_INTRO_KEEP_ENABLED; every message recorded with I sent it, as the first message or a follow-up, with RAISE_MESSAGE_HISTORY_ENABLED), which stay in their own stores. Each product's own story (what they did in
 * it, its journeys and emails) stays on that product's part of the page, so it isn't repeated.
 *
 * Paging follows the event history: a page is its next events, plus whatever else falls between
 * this page's oldest event and the last page's. The cursor is opaque: base64url of the event
 * history's cursor and that time. Only this person's rows are read: the events by their personId,
 * the rest from their own record.
 */

export interface TimelineEntry {
  /** Unique within the timeline. */
  id: string;
  at: string;
  kind: "created" | "consent" | "field" | "stage" | "product" | "launch" | "quiet" | "agent" | "signup" | "email" | "voice_chat" | "intro";
  text: string;
  detail: string | null;
  /** A voice chat's sign-up, for Read the conversation (admins only). */
  signupId?: string;
  /** A consent entry that withdrew an agreement or stopped email: drawn apart from an agreement. */
  stopped?: true;
}

export interface TimelineViewPage {
  entries: TimelineEntry[];
  /** Pass back for older entries; null when there are none. */
  next: string | null;
}

/** What a value that came with them from an earlier record says on the timeline. */
export const FIELD_MOVED_DETAIL = "Came with them from their earlier record";

/** The most of each other source one timeline reads. */
const BESIDE_MAX = 200;

/** An intro's words on the timeline: the start, with the whole message under Sent on the Intro panel. */
const INTRO_DETAIL_MAX = 280;

/**
 * Entries at the same moment, in this order down the page: being added before agreeing, a
 * suggestion's step before the change it made, and so on. Ties after that go by id.
 */
export const TIMELINE_KIND_ORDER: readonly TimelineEntry["kind"][] = [
  "created",
  "consent",
  "agent",
  // An intro sent before the Stage and Last touch its I sent it changed.
  "intro",
  "field",
  "stage",
  "product",
  "quiet",
  "launch",
  "signup",
  "voice_chat",
  "email",
];
const kindRank = (k: TimelineEntry["kind"]) => TIMELINE_KIND_ORDER.indexOf(k);

/** Newest first; at the same moment, TIMELINE_KIND_ORDER, then id. */
export function compareTimelineEntries(a: TimelineEntry, b: TimelineEntry): number {
  return b.at.localeCompare(a.at) || kindRank(a.kind) - kindRank(b.kind) || b.id.localeCompare(a.id);
}

const STAGE: Record<string, string> = { new: "New", onboarding: "Onboarding", stuck: "Stuck", activated: "Activated", member: "Using the product" };
const LAUNCH_STATUS: Record<string, string> = { verified_active: "Confirmed their email", unverified: "Not confirmed yet", offboarded: "Offboarded" };

function encode(c: { e: string; b: string | null }): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

function decode(s: string): { e: string; b: string | null } {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]{1,800}$/.test(s)) throw new InvalidCursorError();
  try {
    const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as { e?: unknown; b?: unknown };
    if (typeof v.e !== "string" || (v.b !== null && (typeof v.b !== "string" || !Number.isFinite(Date.parse(v.b))))) throw new Error();
    return { e: v.e, b: v.b };
  } catch {
    throw new InvalidCursorError();
  }
}

/** A calendar day (a date field) in words, whatever the server's time zone. */
function calendarDay(v: string): string {
  const ms = Date.parse(`${v}T12:00:00.000Z`);
  return Number.isFinite(ms) ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : v;
}

interface Names {
  /** A launch's name in the words in use (isIdeaWordsEnabled()), for one that's gone. */
  word: IdeaWord;
  launches: Map<string, string>;
  products: Map<string, string>;
  fields: Map<string, RecordField>;
  people: Record<string, string>;
  /** The agent actions this page's suggestions belong to, as they stand now; null when gone. */
  actions: Map<string, AgentAction | null>;
  /** The brand's lists, by id, when this page has a list row (piece E). */
  lists: Map<string, ListDefinition>;
  now: string;
}

function fieldValueText(field: RecordField | undefined, v: unknown, people: Record<string, string>): string {
  if (!field) return Array.isArray(v) ? v.join(", ") : String(v);
  if (field.type === "team_member") return memberLabel(String(v), people);
  if (field.type === "date") return calendarDay(String(v));
  return valueText(field, v as FieldValue);
}

/** Who did it, in words. */
function byWhom(e: StoredEvent, people: Record<string, string>): string | null {
  if (e.actor.type === "member") return memberLabel(e.actor.id, people);
  if (e.actor.type === "agent") return "Vizzy";
  return null;
}

function actorName(a: EventActor | null, people: Record<string, string>): string | null {
  return a?.type === "member" && a.id ? memberLabel(a.id, people) : null;
}

/**
 * What came of a suggestion, for its "Vizzy suggested" entry: the waiting note only while nobody
 * has decided it, else what happened. Null when the suggestion is gone (erased).
 */
function suggestionOutcome(a: AgentAction | null | undefined, names: Names): string | null {
  if (!a) return null;
  if (a.state === "proposed" || a.state === "approved") return a.expiresAt > names.now ? "Nothing changes until someone confirms" : "Expired before anyone decided";
  if (a.state === "acted") {
    const by = actorName(a.actedBy ?? a.decidedBy, names.people);
    return by ? `Confirmed by ${by}` : "Confirmed";
  }
  if (a.state === "undone") {
    const by = actorName(a.undoneBy, names.people);
    return by ? `Confirmed, then undone by ${by}` : "Confirmed, then undone";
  }
  switch (a.declined?.reason) {
    case "dismissed": {
      const by = actorName(a.decidedBy, names.people);
      return by ? `Dismissed by ${by}` : "Dismissed";
    }
    case "expired":
      return "Expired before anyone decided";
    case "stale":
      return "Set aside, as a field changed since";
    case "superseded":
      return "Replaced by a newer suggestion";
    default:
      return "Set aside";
  }
}

/** What came of a New person draft: nobody is added until an admin confirms it. */
function draftOutcome(a: AgentAction | null | undefined, names: Names): string | null {
  if (!a) return null;
  if (a.state === "proposed" || a.state === "approved") return a.expiresAt > names.now ? "Nobody is added until an admin confirms" : "Expired before anyone decided";
  if (a.state === "acted") {
    const by = actorName(a.actedBy ?? a.decidedBy, names.people);
    return by ? `Added by ${by}` : "Added";
  }
  if (a.declined?.reason === "superseded") return "Replaced by a newer draft";
  if (a.declined?.reason === "expired") return "Expired before anyone decided";
  return "Not used";
}

/**
 * What came of a follow-up from the investor or funding board: YouGrow raised it, not Vizzy, so it
 * reads as waiting, followed up, dismissed, set aside or gone. Null when it is gone (erased).
 */
function followUpOutcome(a: AgentAction | null | undefined, names: Names): string | null {
  if (!a) return null;
  if (a.state === "proposed" || a.state === "approved") return a.expiresAt > names.now ? TIMELINE_WORDS.waiting : TIMELINE_WORDS.expired;
  if (a.state === "acted") return TIMELINE_WORDS.followedUp(actorName(a.actedBy ?? a.decidedBy, names.people));
  switch (a.declined?.reason) {
    case "dismissed":
      return TIMELINE_WORDS.dismissed(actorName(a.decidedBy, names.people));
    case "expired":
      return TIMELINE_WORDS.expired;
    default:
      return isInvestorQuietLearningEnabled() && followUpWasQuiet(a) ? TIMELINE_WORDS.clearedOrLonger : TIMELINE_WORDS.cleared;
  }
}

/** A follow-up's due reason, from its dedupe key, which outlives its cleared details. */
function followUpWasQuiet(a: AgentAction | null | undefined): boolean | null {
  const due = a?.dedupeKey.split("|")[1];
  return due === "quiet" ? true : due === "next_step" ? false : null;
}

/**
 * That someone had gone quiet, with the days it came up after. Those go with its details once it is
 * decided, so while a brand may pick its own (INVESTOR_QUIET_LEARNING_ENABLED) a decided one says none.
 */
function wentQuietText(a: AgentAction | null | undefined): string {
  const days = a?.proposal?.quietAfterDays;
  if (typeof days === "number") return TIMELINE_WORDS.proposedQuiet(days);
  return isInvestorQuietLearningEnabled() ? TIMELINE_WORDS.proposedQuietWhile : TIMELINE_WORDS.proposedQuiet(QUIET_AFTER_DAYS);
}

/**
 * A list row (piece E): joining, leaving, a move between stages, or a change to a list's own value.
 * Null for a row the timeline leaves out (a value's clearing on the record a person moved from).
 */
function fromListEvent(e: StoredEvent, names: Names, by: string | null): TimelineEntry | null {
  // Shown as a field entry: a list's stage and values are the record's own facts, as its fields are.
  const base = { id: e.id, at: e.at, kind: "field" as const };
  const list = names.lists.get(e.refs?.listId ?? "");
  const listName = list?.label ?? LIST_TIMELINE.aList;
  const stageName = (id: unknown) => list?.stage.options.find((s) => s.id === id)?.label ?? LIST_TIMELINE.aStage;
  const p = e.properties as { stage?: unknown; how?: unknown; before?: unknown; after?: unknown; source?: unknown };
  const byLine = by ? `By ${by}` : null;
  if (e.kind === "record.list_added") {
    // An Undo of a removal is an add with how "undo": it reads as brought back, not a second join.
    if (p.how === "undo") return { ...base, text: LIST_TIMELINE.broughtBack(listName, stageName(p.stage)), detail: byLine };
    const how = typeof p.how === "string" ? LIST_TIMELINE.how[p.how] : null;
    return { ...base, text: LIST_TIMELINE.added(listName, stageName(p.stage)), detail: [how, byLine].filter(Boolean).join(" · ") || null };
  }
  if (e.kind === "record.list_removed") return { ...base, text: LIST_TIMELINE.removed(listName), detail: byLine };
  if (e.fieldId === LIST_STAGE_FIELD) {
    return { ...base, text: LIST_TIMELINE.moved(stageName(p.after), listName), detail: e.agentActionId ? (by && by !== "Vizzy" ? `${by} confirmed Vizzy's suggestion` : "Vizzy's suggestion") : byLine };
  }
  if (p.source === "sync" && p.after == null) return null;
  const field = list?.fields.find((f) => f.key === e.fieldId);
  const label = field?.label ?? LIST_TIMELINE.aField;
  const text = p.before == null ? LIST_TIMELINE.valueSet(label, listName) : p.after == null ? LIST_TIMELINE.valueCleared(label, listName) : LIST_TIMELINE.valueChanged(label, listName);
  return { ...base, text, detail: p.after != null && field ? `${fieldValueText(field, p.after, names.people)}${byLine ? ` · ${byLine}` : ""}` : byLine };
}

/** One stored event as an entry, or null for one the timeline leaves out. */
function fromEvent(e: StoredEvent, names: Names, launchesJoined: ReadonlySet<string>): TimelineEntry | null {
  const base = { id: e.id, at: e.at };
  const by = byWhom(e, names.people);
  if (e.refs?.listId && (e.kind === "record.list_added" || e.kind === "record.list_removed" || e.kind === "record.field_changed")) return fromListEvent(e, names, by);
  switch (e.kind) {
    case "record.created": {
      const via = String(e.properties.via ?? "");
      const source = typeof e.properties.source === "string" ? e.properties.source : null;
      // From a list an admin pasted on People (RAISE_PASTE_ENABLED): who added it and where it is from.
      if (via === "paste") {
        return { ...base, kind: "created", text: PASTE_TIMELINE.text, detail: timelineDetail(by, source) };
      }
      return {
        ...base,
        kind: "created",
        text: "Added by hand",
        // Added at a firm a tool found or a list named (RAISE_FOUND_FIRMS_ENABLED, RAISE_BRIEF_ENABLED): where the firm came from.
        detail: by ? `By ${by}${via === "palette" ? ", from ⌘K" : via === "vizzy" ? ", from Vizzy's draft" : ""}${source ? atFirmFound(source) : ""}` : null,
      };
    }
    case "consent.recorded": {
      // Piece F's rows (CONSENT_RECORD_ENABLED): every place and stop, unsubscribes and spam reports included.
      if (e.properties.scope || e.properties.stop) {
        const item = itemFromEvent(e.id, e.at, e.properties, e.refs);
        if (!item) return null;
        const w = consentChangeWords(item, { brand: "", ideas: names.launches, products: names.products, unnamedIdea: names.word.A }, false);
        const recorder = item.recordedBy ? memberLabel(item.recordedBy, names.people) : null;
        // By hand: how they agreed in the team's words, the note and who recorded it, as B's rows read.
        const how = item.source === "hand" ? (item.how === "withdrawn" ? null : consentWayLabel(item.how)) : w.detail.charAt(0).toUpperCase() + w.detail.slice(1);
        const detail = [how, item.note, recorder ? `Recorded by ${recorder}` : null].filter(Boolean).join(". ");
        const stopped = "stop" in item || item.state === "withdrawn";
        return { ...base, kind: "consent", text: w.text, detail, ...(stopped ? { stopped: true as const } : {}) };
      }
      const p = e.properties as { how?: string; note?: string | null; recordedBy?: string; state?: string };
      if (p.state !== "granted")
        return {
          ...base,
          kind: "consent",
          stopped: true,
          text: "Withdrew from marketing emails",
          detail: `${p.note ? `${p.note}. ` : ""}Recorded by ${memberLabel(p.recordedBy, names.people)}`,
        };
      return {
        ...base,
        kind: "consent",
        text: "Agreed to marketing emails",
        detail: `${consentWayLabel(p.how ?? "")}${p.note ? `: ${p.note}` : ""}. Recorded by ${memberLabel(p.recordedBy, names.people)}`,
      };
    }
    case "record.field_changed": {
      const fieldId = e.fieldId ?? "";
      const move = parseMoveFieldId(fieldId);
      const { before, after } = e.properties as { before: unknown; after: unknown };
      if (move) {
        const product = names.products.get(move.on) ?? "a product";
        const launch = names.launches.get(move.on) ?? names.word.a;
        switch (move.kind) {
          case "stage":
            // A first stage comes with starting to use the product, and a last with leaving it: those entries say it.
            if (before == null || after == null) return null;
            return { ...base, kind: "stage", text: `Moved from ${STAGE[String(before)] ?? before} to ${STAGE[String(after)] ?? after} in ${product}`, detail: "From your product" };
          case "product":
            return { ...base, kind: "product", text: after === true ? `Started using ${product}` : `No longer in ${product}`, detail: "From your product" };
          case "quiet":
            return { ...base, kind: "quiet", text: after === true ? `Went quiet in ${product}` : `Active again in ${product}`, detail: "From your product" };
          case "launch":
            // Joining a launch shows as their sign-up.
            if (after === true && launchesJoined.has(move.on)) return null;
            return { ...base, kind: "launch", text: after === true ? `Joined ${launch}` : `Left ${launch}`, detail: null };
        }
      }
      if (fieldId.startsWith("sys.")) return null;
      const field = names.fields.get(fieldId);
      const label = field?.label ?? "A field no longer in use";
      const source = (e.properties as { source?: unknown }).source;
      if (source === "sync") {
        // A value that came with them from the record they moved from. Its clearing on that record
        // is bookkeeping, and a merge brings it here too, so it isn't shown.
        if (e.blankedAt || before != null || after == null) return null;
        return { ...base, kind: "field", text: `${label} set to ${fieldValueText(field, after, names.people)}`, detail: FIELD_MOVED_DETAIL };
      }
      const undo = source === "undo";
      const fromFollowUp = !!e.agentActionId && names.actions.get(e.agentActionId)?.action === RAISE_FOLLOWUP_ACTION;
      const detail = fromFollowUp
        ? TIMELINE_WORDS.fromFollowUp(by)
        : undo
        ? by
          ? `${by} undid Vizzy's suggestion`
          : "Vizzy's suggestion undone"
        : e.agentActionId
          ? by && by !== "Vizzy"
            ? `${by} confirmed Vizzy's suggestion`
            : "Vizzy's suggestion"
          : by
            ? `By ${by}`
            : null;
      if (e.blankedAt) return { ...base, kind: "field", text: `${label} changed`, detail: "Its values went when the field was erased" };
      if (before == null && after == null) return null;
      const text =
        before == null
          ? `${label} set to ${fieldValueText(field, after, names.people)}`
          : after == null
            ? `${label} cleared`
            : `${label} changed from ${fieldValueText(field, before, names.people)} to ${fieldValueText(field, after, names.people)}`;
      return { ...base, kind: "field", text, detail };
    }
    case "agent.proposed":
      // A follow-up from the investor or funding board: YouGrow's rule raised it, not Vizzy.
      if (e.properties.action === RAISE_FOLLOWUP_ACTION) {
        const a = names.actions.get(e.agentActionId ?? "");
        const quiet = followUpWasQuiet(a);
        return {
          ...base,
          kind: "agent",
          text: quiet === false ? TIMELINE_WORDS.proposedNextStep : wentQuietText(a),
          detail: followUpOutcome(a, names),
        };
      }
      // A New person draft: filled in for them before they were added.
      // Each says what came of it once someone decided, read from the action as it stands now.
      if (e.properties.action === "new_person.draft")
        return { ...base, kind: "agent", text: "Vizzy filled in New person for them", detail: draftOutcome(names.actions.get(e.agentActionId ?? ""), names) };
      return { ...base, kind: "agent", text: "Vizzy suggested a change", detail: suggestionOutcome(names.actions.get(e.agentActionId ?? ""), names) };
    case "agent.declined":
      // The suggestion's own entry says what came of it, read from the action as it stands now
      // ("Dismissed by Maya Patel", "Expired before anyone decided", "Cleared, as their stage or
      // dates changed"), so one suggestion is one entry, as a confirm is (agent.approved and
      // agent.acted aren't shown). Only an action that's gone (erased) leaves this step to say it.
      if (names.actions.get(e.agentActionId ?? "")) return null;
      if (e.properties.action === RAISE_FOLLOWUP_ACTION) return { ...base, kind: "agent", text: TIMELINE_WORDS.declined, detail: null };
      return { ...base, kind: "agent", text: "A suggestion from Vizzy was set aside", detail: null };
    case "agent.undone":
      return { ...base, kind: "agent", text: "A change was undone", detail: by ? `By ${by}` : null };
    default:
      // agent.approved and agent.acted: the field change they made says it.
      return null;
  }
}

/** An email a launch sent them. While launches are called ideas it is a waitlist email: "an idea email" reads oddly. */
function emailEntry(m: ContactEmailHistoryEntry, word: IdeaWord): TimelineEntry | null {
  const at = m.clickedAt ?? m.openedAt ?? m.sentAt;
  if (!at) return null;
  const ideas = word.one === "idea";
  const subject = m.subject ? `"${m.subject}"` : ideas ? "a waitlist email" : "a launch email";
  const unnamed = ideas ? "A waitlist email" : "A launch email";
  const text = m.clicked ? `Clicked a link in ${subject}` : m.opened ? `Opened ${subject}` : m.bounced ? `${m.subject ? subject : unnamed} bounced` : `Sent ${subject}`;
  return { id: `email:${m.journeyId}:${m.nodeId}:${m.signupId}:${m.variantId}`, at, kind: "email", text, detail: ideas ? "Waitlist email" : "Launch email" };
}

/**
 * Their sign-ups, launch emails and voice chats: the entries that live outside the event history.
 * `insights`: a voice chat's entry carries AI's summary as its detail (an admin with
 * VOICE_INSIGHTS_ENABLED, ADR-0032); otherwise it has none, so a member's browser never gets it.
 */
async function besideEntries(ctx: TenantContext, contact: Contact, names: Names, db?: FirestoreLike, insights = false, introWords = false): Promise<TimelineEntry[]> {
  const repo = forTenant(ctx, db);
  const links = (contact.campaigns ?? []).filter((l) => l.status !== "deleted").slice(0, BESIDE_MAX);
  const [emails, signups] = await Promise.all([
    getContactEmailHistory(ctx, contact, db).catch(() => [] as ContactEmailHistoryEntry[]),
    Promise.all(links.map((l) => repo.signups.getById(l.signupId).catch(() => null))),
  ]);
  const out: TimelineEntry[] = [];
  for (const l of links) {
    const launch = names.launches.get(l.campaignId);
    out.push({
      id: `signup:${l.signupId}`,
      at: l.joinedAt,
      kind: "signup",
      // One that's gone has no name to put in the sentence.
      text: launch && launch !== names.word.a ? `Joined the ${launch} waitlist` : "Joined a waitlist",
      detail: [l.joinedVia === "site" ? "From your site" : null, LAUNCH_STATUS[l.status] ?? null].filter(Boolean).join(". ") || null,
    });
  }
  for (const s of signups) {
    const chat = s?.aiConversation;
    if (!s || !chat || !voiceChatDone(chat) || !chat.capturedAt) continue;
    const summary = insights ? (doneInsight(chat)?.summary ?? "") : "";
    out.push({ id: `voice:${s.id}`, at: chat.capturedAt, kind: "voice_chat", text: `Voice chat on the ${names.launches.get(s.campaignId) ?? names.word.one} sign-up page`, detail: summary || null, signupId: s.id });
  }
  for (const m of emails.slice(0, BESIDE_MAX)) {
    const e = emailEntry(m, names.word);
    if (e) out.push(e);
  }
  // Intros the team sent them, kept on their record by I sent it (RAISE_INTRO_KEEP_ENABLED). Their
  // words are for admins, as on the Intro panel; the rest of the team sees that one went. With
  // RAISE_MESSAGE_HISTORY_ENABLED, every message from their own store, the oldest as their first.
  const wordsOf = (s: { subject: string; body: string; privacyLine: string | null }) => {
    const words = introWords ? `${s.subject ? `${s.subject}. ` : ""}${withPrivacy(s.body, s.privacyLine)}`.replace(/\s+/g, " ").trim() : "";
    return words.length > INTRO_DETAIL_MAX ? `${words.slice(0, INTRO_DETAIL_MAX - 1).trimEnd()}…` : words || null;
  };
  if (isRaiseMessageHistoryEnabled()) {
    // The first and the follow-ups only when their history is whole; otherwise each is a message sent.
    const { messages, complete } = await readMessages(ctx, contact.id, { db, contact }).catch(() => ({ messages: [], complete: false }));
    for (const [i, m] of messages.slice(0, BESIDE_MAX).entries()) {
      const kind = !complete ? "sent" : i === messages.length - 1 ? "first" : "followUp";
      out.push({ id: `message:${m.id}`, at: m.at, kind: "intro", text: INTRO_WORDS.messageTimeline(kind, m.channel), detail: m.body.trim() ? wordsOf(m) : null });
    }
  } else if (isRaiseIntroKeepEnabled()) {
    for (const [i, s] of keptOf(contact).sent.entries()) {
      out.push({ id: `intro:${i}:${s.at}`, at: s.at, kind: "intro", text: INTRO_WORDS.sentTimeline(s.channel), detail: wordsOf(s) });
    }
  }
  // One form of time, so they order with the event history's.
  return out.flatMap((e) => {
    const ms = Date.parse(e.at);
    return Number.isFinite(ms) ? [{ ...e, at: new Date(ms).toISOString() }] : [];
  });
}

/**
 * The agent actions behind this page's suggestions and set asides, and behind its field changes
 * that one decided (so a follow-up's change reads as one), as they stand now (null when gone).
 */
async function suggestionActions(ctx: TenantContext, events: readonly StoredEvent[], db: FirestoreLike | undefined): Promise<Map<string, AgentAction | null>> {
  const read = new Set(["agent.proposed", "agent.declined", "record.field_changed"]);
  const ids = [...new Set(events.flatMap((e) => (read.has(e.kind) && e.agentActionId ? [e.agentActionId] : [])))];
  const rows = await Promise.all(ids.map(async (id) => [id, await getAgentAction(ctx, id as AgentActionId, { db }).catch(() => null)] as const));
  return new Map(rows);
}

/** Names for what this page's entries mention: launches, products, fields, team members and suggestions. */
async function namesFor(ctx: TenantContext, contact: Contact, events: readonly StoredEvent[], db: FirestoreLike | undefined, lookup: UserLookup | undefined, nowMs: number): Promise<Names> {
  const repo = forTenant(ctx, db);
  const actions = await suggestionActions(ctx, events, db);
  const launchIds = new Set((contact.campaigns ?? []).map((c) => c.campaignId));
  const productIds = new Set((contact.products ?? []).map((p) => p.connectionId));
  const people = new Set<string>();
  let userFields = false;
  for (const e of events) {
    const move = e.fieldId ? parseMoveFieldId(e.fieldId) : null;
    if (move?.kind === "launch") launchIds.add(move.on);
    else if (move) productIds.add(move.on);
    else if (e.kind === "record.field_changed" && e.fieldId && !e.fieldId.startsWith("sys.") && !e.refs?.listId) userFields = true;
    if (e.actor.type === "member" && e.actor.id) people.add(e.actor.id);
    const recordedBy = (e.properties as { recordedBy?: unknown }).recordedBy;
    if (typeof recordedBy === "string") people.add(recordedBy);
    // A consent row's place (piece F): an idea or a product to name.
    const scope = (e.properties as { scope?: unknown }).scope;
    if (e.kind === "consent.recorded" && typeof scope === "string") {
      if (scope.startsWith("idea:")) launchIds.add(scope.slice(5));
      else if (scope.startsWith("product:")) productIds.add(scope.slice(8));
    }
  }
  // Who decided each suggestion.
  for (const a of actions.values()) for (const who of [a?.actedBy, a?.decidedBy, a?.undoneBy]) if (who?.type === "member" && who.id) people.add(who.id);
  const listRows = events.some((e) => !!e.refs?.listId);
  const [fieldList, lists] = await Promise.all([
    userFields ? readFieldList(ctx, "person", db).catch(() => null) : Promise.resolve(null),
    // The brand's lists, once, when a row names one (piece E), whatever LISTS_ENABLED says.
    listRows ? readListsSetting(ctx, db).catch(() => null) : Promise.resolve(null),
  ]);
  const fields = new Map((fieldList?.items ?? []).map((f) => [f.key, f]));
  // Team member values name people too, a list's own fields' included.
  const listFields = new Map((lists?.items ?? []).flatMap((l) => (l.fields ?? []).map((f) => [f.key, f] as const)));
  for (const e of events) {
    const f = e.fieldId ? (e.refs?.listId ? listFields.get(e.fieldId) : fields.get(e.fieldId)) : undefined;
    if (f?.type !== "team_member") continue;
    for (const v of [(e.properties as { before?: unknown }).before, (e.properties as { after?: unknown }).after]) if (typeof v === "string") people.add(v);
  }
  const [campaigns, connections, names] = await Promise.all([
    Promise.all([...launchIds].slice(0, 100).map(async (id) => [id, await repo.campaigns.getById(id).catch(() => null)] as const)),
    Promise.all([...productIds].slice(0, 50).map(async (id) => [id, await repo.productConnections.getById(id).catch(() => null)] as const)),
    teamMemberNames(ctx, [...people], { db, lookup }),
  ]);
  const word = ideaWord(isIdeaWordsEnabled());
  return {
    word,
    launches: new Map(campaigns.map(([id, c]) => [id, c?.waitlistName || word.a])),
    products: new Map(
      connections.map(([id, c]) => {
        const env = c ? environmentOf(c) : null;
        return [id, c ? `${productNameOf(c)}${env ? ` · ${ENVIRONMENT_LABEL[env]}` : ""}` : "a product"];
      }),
    ),
    fields,
    people: names,
    actions,
    lists: new Map((lists?.items ?? []).map((l) => [l.key, l])),
    now: new Date(nowMs).toISOString(),
  };
}

/**
 * One page of a person's timeline, or null when there's no such person in this brand. Throws
 * InvalidCursorError for a cursor this file didn't make.
 */
export async function loadPersonTimeline(
  ctx: TenantContext,
  personId: string,
  /**
   * `insights`: AI's summaries of their voice chats, for an admin with VOICE_INSIGHTS_ENABLED (ADR-0032).
   * `introWords`: the words of each intro sent, for an admin (RAISE_INTRO_KEEP_ENABLED).
   */
  opts: { cursor?: string | null; limit?: number; db?: FirestoreLike; lookup?: UserLookup; nowMs?: number; insights?: boolean; introWords?: boolean } = {},
): Promise<TimelineViewPage | null> {
  if (!isContactPersonId(personId)) return null;
  const after = opts.cursor ? decode(opts.cursor) : null;
  const contact = await forTenant(ctx, opts.db).contacts.getById(personId);
  if (!contact) return null;
  const page = await listPersonEvents(ctx, personId, { cursor: after?.e ?? null, limit: opts.limit ?? TIMELINE_PAGE.default, db: opts.db });
  // This page reaches back to where the event read stopped while there are older ones, else to the
  // start: the cursor's own time, which counts rows that didn't parse, so a page of unreadable rows
  // still bounds what else it shows.
  const lower = page.next ? (decodeTimelineCursor(page.next)?.at ?? page.events.at(-1)?.at ?? null) : null;
  const upper = after?.b ?? null;
  const names = await namesFor(ctx, contact, page.events, opts.db, opts.lookup, opts.nowMs ?? Date.now());
  const joined = new Set((contact.campaigns ?? []).filter((l) => l.status !== "deleted").map((l) => l.campaignId));
  const beside = (await besideEntries(ctx, contact, names, opts.db, opts.insights === true, opts.introWords === true)).filter((e) => (upper === null || e.at < upper) && (lower === null || e.at >= lower));
  const entries = [...page.events.flatMap((e) => fromEvent(e, names, joined) ?? []), ...beside].sort(compareTimelineEntries);
  return { entries, next: page.next ? encode({ e: page.next, b: lower }) : null };
}
