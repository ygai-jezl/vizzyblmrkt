import { forTenant, isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { isContactPersonId } from "@/lib/ontology/person";
import { liveOptions, VIZZY_TEXT_CHARS, vizzyReadsField, type FieldValue, type RecordField } from "@/lib/types/recordField";
import { readFieldList } from "./fieldList";
import { valueText } from "./fields";
import { openFieldSuggestions, vizzyTextView } from "./fieldSuggestions";
import { identityScrubber, type IdentityScrubber } from "./identityScrubber";
import { isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "./peopleFlags";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { isFollowUpDraftsEnabled, isRaiseIntroKeepEnabled, isRaiseMessageHistoryEnabled, isStaleIntrosEnabled } from "@/lib/raise/said/flags";
import { keptOf } from "@/lib/raise/said/kept";
import { readMessages, type MessageHistory } from "@/lib/raise/said/messages";
import { hasWords, toThem } from "@/lib/raise/said/messageView";
import type { NumbersCheck } from "@/lib/raise/said/oldNumbers";
import { draftNumbers } from "@/lib/raise/said/oldNumbersRead";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import type { Contact } from "@/lib/types/contact";

/**
 * What Vizzy may read about fields (AUDIENCE_VIZZY_FIELDS_ENABLED): the brand's People fields of
 * the seven safe types (select, multi select, status, checkbox, number, currency and date), text
 * fields an admin let Vizzy read while text fields are on (vizzyReadsField), and one person's
 * values of those fields. Never email, phone, link or team member values, or other text, which can
 * hold who someone is, and never their name or address: a text value is scrubbed of them and cut
 * to VIZZY_TEXT_CHARS. Works for anyone in People: someone who only joined a launch, or was added
 * by hand, as well as a product's users. Auth is the signed canvas token, which names the brand.
 */

export type ApiResult = { status: number; body: unknown };

/** A read is one or two documents; plenty for a chat that looks at a few people. */
const READ_LIMIT = { prefix: "audience_agent_fields", burstLimit: 20, hourlyLimit: 300 };

/** How each type's value is written, for Vizzy to read and to suggest. */
const VALUE_SHAPES =
  "Values: select and status take one option id, multi select a list of option ids, checkbox true or false, number a number, currency whole minor units of the field's currency (1250 means 12.50 USD, and 1250 JPY means 1250 yen, since the yen has no minor unit), date a day as YYYY-MM-DD. null clears a value.";

/** How a text value is written, added while text fields are on. */
const TEXT_SHAPE = ` Text takes plain words, at most ${VIZZY_TEXT_CHARS} characters. A text value marked "cut" was longer and shows only its start, so a new value for it is refused; null still clears it. [name], [email] and [id] stand for what was taken out about the person: never write them in a value.`;

export const valueShapes = (textFields: boolean) => (textFields ? `${VALUE_SHAPES}${TEXT_SHAPE}` : VALUE_SHAPES);

/** 503 while off or without the signing key, 401 for a token that doesn't verify; the brand comes from the token. */
export function vizzyFieldsAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isVizzyFieldsEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

/**
 * The People fields Vizzy may see: in use, of the seven types or text it may read (vizzyReadsField),
 * with text only while AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED is on.
 */
export function vizzyFields(items: readonly RecordField[], textFields: boolean = isVizzyTextFieldsEnabled()): RecordField[] {
  return items.filter((f) => vizzyReadsField(f, textFields));
}

/** A field as Vizzy reads it: its id, name, type, live options and currency. Scrubbed when it is about one person. */
export function describe(f: RecordField, scrub: (s: string) => string = (s) => s) {
  return {
    id: f.key,
    label: scrub(f.label),
    type: f.type,
    ...(f.options ? { options: liveOptions(f).map((o) => ({ id: o.id, label: scrub(o.label) })) } : {}),
    ...(f.currency ? { currency: f.currency } : {}),
  };
}

/** A value as Vizzy reads it: a date stays a day, the rest in words. */
export function words(f: RecordField, v: FieldValue): string {
  return f.type === "date" ? String(v) : valueText(f, v);
}

/** The brand's People fields Vizzy may read, with no values. */
export async function agentFieldList(ctx: TenantContext, db?: FirestoreLike): Promise<ApiResult> {
  if (await isRateLimited(`tenant:${ctx.tenantId}`, READ_LIMIT, { db })) return { status: 429, body: { error: "rate_limited" } };
  const list = await readFieldList(ctx, "person", db);
  const textFields = isVizzyTextFieldsEnabled();
  return { status: 200, body: { fields: vizzyFields(list.items, textFields).map((f) => describe(f)), note: valueShapes(textFields) } };
}

/** An intro's words for Vizzy: enough to suggest new wording for the whole message. */
export const VIZZY_INTRO_CHARS = 1500;
/** The newest intros sent that Vizzy reads. */
export const VIZZY_INTROS_SENT = 5;

/**
 * Keeping intros (RAISE_INTRO_KEEP_ENABLED): the intro being drafted to them and the newest
 * intros sent, newest first, each scrubbed of their name and address, and of whoever their Route in
 * names (a warm intro is written to that person), then cut to VIZZY_INTRO_CHARS (marked `cut`).
 * Null when nothing is kept or keeping is off. Read for an admin's chat only (agentPersonFields).
 *
 * With RAISE_MESSAGE_HISTORY_ENABLED `history` is every message recorded with I sent it, newest
 * first: the newest VIZZY_INTROS_SENT are read (one with no words kept has `text` null) and
 * `messagesKept` counts them all. Only when their history is whole (nothing went before the oldest,
 * as far as their record shows) does `firstMessage` say when their first went and how, and does
 * `first` mark it; otherwise `keptSince` says when keeping started and `firstMessage` is null.
 *
 * A draft written as a follow-up to those messages (RAISE_FOLLOWUP_DRAFTS_ENABLED) says `followUp`, and
 * a message that asked someone else for the intro says `toIntroducer`.
 *
 * With RAISE_STALE_INTROS_ENABLED `numbers` is the draft checked against its deck as it is now: the
 * draft then says which of its figures are old (`oldNumbers`), or that they couldn't be checked.
 */
export function vizzyIntros(contact: Pick<Contact, "raiseIntro" | "firstName">, scrub: (s: string) => string, history: MessageHistory | null = null, numbers: NumbersCheck | null = null) {
  if (!isRaiseIntroKeepEnabled()) return null;
  const { draft, sent } = keptOf(contact);
  const on = history !== null && isRaiseMessageHistoryEnabled();
  if (!draft && !(on ? history.messages.length : sent.length)) return null;
  const view = (w: { channel: "email" | "linkedin" | null; subject: string; body: string; privacyLine: string | null }) => {
    const text = scrub(w.privacyLine ? `${w.body.trim()}\n\n${w.privacyLine}` : w.body.trim());
    return {
      channel: w.channel,
      subject: w.subject ? scrub(w.subject) : null,
      text: text.slice(0, VIZZY_INTRO_CHARS),
      ...(text.length > VIZZY_INTRO_CHARS ? { cut: true } : {}),
    };
  };
  const draftView = draft
    ? {
        ...view(draft),
        savedAt: draft.at,
        ...(draft.followUp ? { followUp: true } : {}),
        // The brand's skills it was written with, by name, as a content piece says it.
        ...(isBrandSkillsWritersEnabled() && draft.skills?.used.length ? { followedSkills: draft.skills.used.map((s) => s.name) } : {}),
        ...(numbers?.old.length ? { oldNumbers: numbers.old.map((o) => ({ number: scrub(o.name), draftSays: o.was, deckSays: o.now })) } : {}),
        ...(numbers?.unchecked ? { numbersUnchecked: true } : {}),
      }
    : null;
  if (on) {
    const { messages, complete } = history;
    // With follow-ups on, a note that asked someone else for the intro isn't their first message.
    const theirs = isFollowUpDraftsEnabled() ? toThem(messages, contact.firstName) : messages;
    const oldest = messages[messages.length - 1];
    const firstToThem = theirs[theirs.length - 1];
    return {
      draft: draftView,
      sent: messages.slice(0, VIZZY_INTROS_SENT).map((m) => ({
        ...(hasWords(m) ? view(m) : { channel: m.channel, subject: null, text: null }),
        day: m.at.slice(0, 10),
        first: complete && m === firstToThem,
        ...(theirs.includes(m) ? {} : { toIntroducer: true }),
        changedVizzysDraft: m.drafted && m.edited !== null ? m.edited : null,
      })),
      firstMessage: complete && firstToThem ? { day: firstToThem.at.slice(0, 10), channel: firstToThem.channel } : null,
      keptSince: oldest ? oldest.at.slice(0, 10) : null,
      messagesKept: messages.length,
    };
  }
  return {
    draft: draftView,
    sent: [...sent]
      .reverse()
      .slice(0, VIZZY_INTROS_SENT)
      .map((s) => ({ ...view(s), day: s.at.slice(0, 10), changedVizzysDraft: s.drafted ? s.edited : null })),
  };
}

/** Words in a Route in note that say how, not who. */
const NOT_A_NAME = new Set(
  "intro introduction introducer warm cold via through from our my their his her angel angels investor investors partner partners friend friends colleague colleagues founder cofounder ceo cto board member advisor adviser mentor mutual contact connection former ex the and at of with mr mrs ms dr event events conference demo referral referred customer customers portfolio met meeting dinner coffee inbound outbound newsletter podcast dm email website".split(" "),
);

/**
 * The introducer's name in a Route in note, for taking out of a warm intro: every word of it, less
 * those that say how ("Intro via", "our angel investor") and those in their firm, so the scrubber
 * takes the person out and leaves "introduce", "investor" or the fund's name alone. Capitals don't
 * decide it: a name is often typed in small letters beside "YC" or "LinkedIn", and taking out a
 * company name too is the safer mistake. Pure.
 */
export function introducerName(routeIn: string, firm = ""): string {
  const firmWords = new Set(firm.toLowerCase().match(/[\p{L}\p{M}'’]+/gu) ?? []);
  return (routeIn.match(/[\p{L}\p{M}'’]+/gu) ?? []).filter((w) => !NOT_A_NAME.has(w.toLowerCase()) && !firmWords.has(w.toLowerCase())).join(" ");
}

const INTRO_NOTE =
  ' "intro" is the intro the admin is drafting to them on their page (draft) and the intros they sent, newest first (sent; changedVizzysDraft says whether they changed the words Vizzy offered). YouGrow never sends an intro and you can\'t change one: suggest new words in the chat for the admin to paste in.';
/** Whenever something went to them: a Stage of Contacted isn't "no reply", as nobody told YouGrow either way. */
const REPLIES_NOTE =
  " YouGrow never reads replies, so nothing here says whether they answered. Only what the team recorded can say they did, such as a Stage of Replied or later. Without that, never say they have or haven't replied: when asked, say YouGrow can't see replies, so the admin should look in their own inbox or on LinkedIn.";
/** With messages to a person on: what the extra parts mean. */
const MESSAGES_NOTE =
  ' sent holds the newest of the messages the admin recorded with I sent it since keptSince, and messagesKept counts them all; a message with text null went with no words kept. firstMessage, and first on one message, are set only when their record shows nothing went to them before; when firstMessage is null, earlier contact may not be kept, so never call a message their first.';

/** With intros written before the numbers changed on, for a draft that has either: what they mean. */
const NUMBERS_NOTE =
  " oldNumbers lists each figure the draft still says that its deck has changed since: draftSays, and deckSays now (null: not on the deck any more). Say so, and use the deck's figure in any new words. numbersUnchecked true means the deck couldn't be read, so tell the admin to check the draft's figures themselves.";

/** With follow-ups drafted for you on, for a draft that is one. */
const FOLLOW_UP_NOTE =
  " followUp true on the draft means it follows up on the messages in sent, so any new words are a short follow-up too: never repeat the earlier message, and never say or suggest they answered.";

/** The same, when one of the messages went to whoever Route in named. */
const INTRODUCER_NOTE = " toIntroducer true on a message means it asked someone else for the intro, so it never reached this person: never follow up on it as if it had.";

/** The scrubber for one contact: their name and address taken out of anything sent about them. */
function contactScrubber(c: { firstName?: string | null; lastName?: string | null; email?: string | null }): IdentityScrubber {
  return identityScrubber({ name: [c.firstName, c.lastName].filter(Boolean).join(" "), email: c.email ?? null });
}

/**
 * One person's values of the fields Vizzy may read, every such field listed (null when unset),
 * with the fields that already have a suggestion waiting. A text value goes through their
 * scrubber, as stored and in words alike, then is cut to VIZZY_TEXT_CHARS and marked `cut`. The
 * person is our id for them (`ct_`); anything else, or nobody, is `person_not_found`.
 */
export async function agentPersonFields(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<ApiResult> {
  if (await isRateLimited(`tenant:${ctx.tenantId}`, READ_LIMIT, { db })) return { status: 429, body: { error: "rate_limited" } };
  if (!isContactPersonId(personId)) return { status: 404, body: { error: "person_not_found" } };
  const contact = await forTenant(ctx, db).contacts.getById(personId);
  if (!contact) return { status: 404, body: { error: "person_not_found" } };
  const [list, open] = await Promise.all([readFieldList(ctx, "person", db), openFieldSuggestions(ctx, personId, db)]);
  const scrub = contactScrubber(contact);
  const values = (contact.fields ?? {}) as Record<string, FieldValue>;
  const textFields = isVizzyTextFieldsEnabled();
  const fields = vizzyFields(list.items, textFields).map((f) => {
    const v = values[f.key];
    const set = v !== undefined && v !== null;
    if (f.type === "text" && set) {
      // Scrubbed first, then cut, so a cut never leaves part of a name behind.
      const { text, cut } = vizzyTextView(scrub, v);
      return { ...describe(f, scrub), value: text, text, ...(cut ? { cut: true } : {}) };
    }
    return { ...describe(f, scrub), value: set ? v : null, text: set ? scrub(words(f, v)) : null };
  });
  const shown = new Set(fields.map((f) => f.id));
  const waiting = [...new Set(open.flatMap((a) => a.fieldIds))].filter((id) => shown.has(id));
  // Intros are for admins, as on the Intro panel. A warm intro greets the introducer Route in names:
  // their name goes too, whether or not Vizzy may read that field, and so does whoever the draft asks,
  // when Route in has changed since.
  const rf = raiseFieldsOf(list.items);
  const text = (preset: "raise.route_in" | "raise.firm") => {
    const key = rf.byPreset[preset]?.key;
    return key && typeof values[key] === "string" ? (values[key] as string) : "";
  };
  const names = [text("raise.route_in"), keptOf(contact).draft?.warm ?? ""].map((who) => introducerName(who, text("raise.firm")));
  const introducers = [...new Set(names)].filter(Boolean).map((name) => identityScrubber({ name }));
  const messages = ctx.role === "admin" && isRaiseMessageHistoryEnabled() ? await readMessages(ctx, personId, { db, contact }).catch(() => null) : null;
  const numbers = ctx.role === "admin" && isStaleIntrosEnabled() ? await draftNumbers(ctx, { draft: keptOf(contact).draft, firm: text("raise.firm") || null, companyId: contact.companyId ?? null }, { db }) : null;
  const intro = ctx.role === "admin" ? vizzyIntros(contact, (s) => introducers.reduce((t, takeOut) => takeOut(t), scrub(s)), messages, numbers) : null;
  return {
    status: 200,
    body: {
      personId,
      fields,
      waiting,
      ...(intro ? { intro } : {}),
      note: `${valueShapes(textFields)} "waiting" lists fields that already have a suggestion for someone to confirm: a new suggestion for one of them replaces it.${intro ? INTRO_NOTE : ""}${intro?.sent.length ? REPLIES_NOTE : ""}${intro && messages ? MESSAGES_NOTE : ""}${intro && (numbers?.old.length || numbers?.unchecked) ? NUMBERS_NOTE : ""}${intro?.draft && "followUp" in intro.draft ? FOLLOW_UP_NOTE : ""}${intro?.sent.some((m) => "toIntroducer" in m) ? INTRODUCER_NOTE : ""}`,
    },
  };
}
