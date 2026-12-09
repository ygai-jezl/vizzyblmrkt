import { z } from "zod";

/**
 * Consent, as the event history records it (consent.recorded in ontology_events) and as the person
 * record keeps it now (`contacts.consents`, piece F). Each event is the proof of one change; the
 * record is the latest state per purpose and place, plus the stops beside them. B records
 * agreement and its withdrawal for people added by hand; piece F records consent for every
 * channel (CONSENT_RECORD_ENABLED), and `decide` is the rule every send will ask (F2).
 *
 * Pure: zod only, so client components can import it.
 */

/** What a person can agree to. Support replies count as transactional. */
export const CONSENT_PURPOSES = ["marketing_email", "product_email", "transactional"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

/** The purposes the record keeps a row for: transactional is always on and needs none. */
export type RecordedPurpose = Exclude<ConsentPurpose, "transactional">;
export const RECORDED_PURPOSES = ["marketing_email", "product_email"] as const satisfies readonly RecordedPurpose[];

/** B records both for people added by hand (a withdrawal's `how` is "withdrawn"); F the rest. */
export const CONSENT_STATES = ["granted", "withdrawn"] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

/** How it was given, in a short code (B4 owns the hand list), e.g. "verbal" or "signed_form". */
export const CONSENT_HOW = /^[a-z_]{1,40}$/;
export const CONSENT_NOTE_MAX = 500;

/** An idea's or a product connection's id inside a place: no address, no spaces, no dots. */
const PLACE_ID = "[A-Za-z0-9_-]{1,128}";

/**
 * Where a consent applies: all of the brand's marketing (`brand`), one idea's or newsletter's
 * emails (`idea:<campaignId>`), or one product's journeys (`product:<connectionId>`).
 */
export type ConsentScope = "brand" | `idea:${string}` | `product:${string}`;
export const CONSENT_SCOPE = new RegExp(`^(brand|idea:${PLACE_ID}|product:${PLACE_ID})$`);
export const isConsentScope = (v: unknown): v is ConsentScope => typeof v === "string" && CONSENT_SCOPE.test(v);

/** The legal basis behind a grant: consent, a soft opt-in (an existing customer), or a business address. */
export const CONSENT_BASES = ["consent", "soft_opt_in", "corporate_subscriber"] as const;
export type ConsentBasisKind = (typeof CONSENT_BASES)[number];

/** Where a change came from. `before_f` is the backfill of what was known before the record. */
export const CONSENT_SOURCES = [
  "sign_up_form",
  "confirm_link",
  "site_confirm",
  "your_app",
  "hand",
  "unsubscribe_link",
  "one_click",
  "spam_report",
  "mailchimp",
  "before_f",
] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

/**
 * A stop: `brand` (an unsubscribe from everything or a spam report) stops marketing and product
 * email; `marketing` (an admin's Withdraw) stops marketing email only, product journeys' marketing
 * class emails too; `topic:<category>` (a product's one-click) stops that category. Transactional
 * email is never stopped by any of them.
 */
export type ConsentStopKind = "brand" | "marketing" | `topic:${string}`;
const TOPIC = "[A-Za-z0-9_.-]{1,64}";
export const CONSENT_STOP = new RegExp(`^(brand|marketing|topic:${TOPIC})$`);
export const isConsentStopKind = (v: unknown): v is ConsentStopKind => typeof v === "string" && CONSENT_STOP.test(v);

/** The ids a change names, never an address: the sign-up, the product connection, the email sent. */
export const CONSENT_REF_KEYS = ["signupId", "connectionId", "emailSendId"] as const;
export type ConsentRefs = Partial<Record<(typeof CONSENT_REF_KEYS)[number], string>>;
const RefId = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => !v.includes("@") && !/\s/.test(v), { message: "an id, never an address" });
export const ConsentRefsSchema = z
  .object({ signupId: RefId.optional(), connectionId: RefId.optional(), emailSendId: RefId.optional() })
  .strict();

/** The version of the words they saw (F3 records it), e.g. "3". Null until F3. */
export const TEXT_VERSION = /^[A-Za-z0-9_.-]{1,40}$/;

export interface ConsentRecordedProperties {
  purpose: ConsentPurpose;
  state: ConsentState;
  how: string;
  /** The team's note, up to 500 characters. */
  note: string | null;
  /** The team member who recorded it, by user id: never an address. Null when nobody on the team did (piece F). */
  recordedBy: string | null;
  /** When the person agreed, when that is known and differs from when it was recorded. */
  agreedAt: string | null;
  /** Piece F: the place. Absent on B's rows, which are all of the brand's marketing. */
  scope?: ConsentScope;
  /** Piece F: the basis of a grant. */
  basis?: ConsentBasisKind | null;
  /** Piece F: where it came from. Absent on B's rows, which were added by hand. */
  source?: ConsentSource;
  /** Piece F3: the version of the words they saw. */
  textVersion?: string | null;
  /**
   * Piece F3: for a sign-up on the brand's own form, the version that form named (`consentVersion`),
   * as sent. Null: their own form sent none. Absent: not a sign-up from their own form.
   */
  formVersion?: string | null;
  /** Piece F: set when the change is a stop rather than one place's entry. */
  stop?: ConsentStopKind | null;
}

const Instant = z
  .string()
  .max(40)
  .refine((v) => Number.isFinite(Date.parse(v)), { message: "not a time" });

const RecordedBy = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !v.includes("@") && !/\s/.test(v), { message: "an id, never an address" });

/** B's rows (purpose, state, how, note, recordedBy, agreedAt) still parse: every F field is optional. */
export const ConsentRecordedPropertiesSchema = z.object({
  purpose: z.enum(CONSENT_PURPOSES),
  state: z.enum(CONSENT_STATES),
  how: z.string().regex(CONSENT_HOW),
  note: z.string().max(CONSENT_NOTE_MAX).nullable(),
  recordedBy: RecordedBy.nullable(),
  agreedAt: Instant.nullable(),
  scope: z.string().regex(CONSENT_SCOPE).optional(),
  basis: z.enum(CONSENT_BASES).nullable().optional(),
  source: z.enum(CONSENT_SOURCES).optional(),
  textVersion: z.string().regex(TEXT_VERSION).nullable().optional(),
  formVersion: z.string().regex(TEXT_VERSION).nullable().optional(),
  stop: z.string().regex(CONSENT_STOP).nullable().optional(),
});

// --- The record on the person ------------------------------------------------------------------

/** One purpose in one place: its latest state and the event that proves it. */
export interface ConsentEntry {
  purpose: RecordedPurpose;
  scope: ConsentScope;
  state: ConsentState;
  basis: ConsentBasisKind | null;
  how: string;
  source: ConsentSource;
  /** When this change happened (an original time for the backfill). */
  at: string;
  /** The first time this place was granted, kept when they agree again ("again on"). */
  firstAt: string | null;
  agreedAt: string | null;
  textVersion: string | null;
  /** F3: the version the brand's own form named, for a sign-up from it (see ConsentRecordedProperties). */
  formVersion?: string | null;
  /** The consent.recorded event that proves it. */
  eventId: string;
  refs: ConsentRefs | null;
  recordedBy: string | null;
  note: string | null;
}

/** A stop, beside the entries: it blocks the purposes it names for every entry granted before it. */
export interface ConsentStop {
  stop: ConsentStopKind;
  how: string;
  source: ConsentSource;
  at: string;
  eventId: string;
  refs: ConsentRefs | null;
  recordedBy: string | null;
  note: string | null;
}

/** `contacts.consents`: entries keyed `purpose|scope`, stops keyed `stop|brand`, `stop|marketing|brand` or `stop|topic:<category>`. */
export type ConsentRecord = Record<string, ConsentEntry | ConsentStop>;

/** At most this many keys on one person; past it the oldest withdrawn idea entries live in the event history only. */
export const CONSENT_RECORD_CAP = 200;

export const entryKey = (purpose: RecordedPurpose, scope: ConsentScope): string => `${purpose}|${scope}`;
export const stopKey = (stop: ConsentStopKind): string => (stop === "marketing" ? "stop|marketing|brand" : `stop|${stop}`);
export const isStop = (v: ConsentEntry | ConsentStop): v is ConsentStop => "stop" in v;

const EntrySchema = z.object({
  purpose: z.enum(RECORDED_PURPOSES),
  scope: z.string().regex(CONSENT_SCOPE),
  state: z.enum(CONSENT_STATES),
  basis: z.enum(CONSENT_BASES).nullable(),
  how: z.string().regex(CONSENT_HOW),
  source: z.enum(CONSENT_SOURCES),
  at: Instant,
  firstAt: Instant.nullable(),
  agreedAt: Instant.nullable(),
  textVersion: z.string().regex(TEXT_VERSION).nullable(),
  formVersion: z.string().regex(TEXT_VERSION).nullable().optional(),
  eventId: z.string().min(1).max(64),
  refs: ConsentRefsSchema.nullable(),
  recordedBy: RecordedBy.nullable(),
  note: z.string().max(CONSENT_NOTE_MAX).nullable(),
});
const StopSchema = z.object({
  stop: z.string().regex(CONSENT_STOP),
  how: z.string().regex(CONSENT_HOW),
  source: z.enum(CONSENT_SOURCES),
  at: Instant,
  eventId: z.string().min(1).max(64),
  refs: ConsentRefsSchema.nullable(),
  recordedBy: RecordedBy.nullable(),
  note: z.string().max(CONSENT_NOTE_MAX).nullable(),
});

/** The record as stored: each key matches its value, so a reader never trusts a key alone. */
export const ConsentRecordSchema = z.record(z.string().max(200), z.union([EntrySchema, StopSchema])).superRefine((rec, c) => {
  for (const [key, v] of Object.entries(rec)) {
    const want = "stop" in v ? stopKey(v.stop as ConsentStopKind) : entryKey(v.purpose as RecordedPurpose, v.scope as ConsentScope);
    if (key !== want) c.addIssue({ code: "custom", path: [key], message: "a key names its own purpose and place, or its stop" });
  }
});

/** The record's entries and stops, read safely: anything that doesn't parse is left out. */
export function readRecord(raw: unknown): { entries: ConsentEntry[]; stops: ConsentStop[] } {
  const entries: ConsentEntry[] = [];
  const stops: ConsentStop[] = [];
  if (!raw || typeof raw !== "object") return { entries, stops };
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const stop = StopSchema.safeParse(v);
    if (stop.success && key === stopKey(stop.data.stop as ConsentStopKind)) {
      stops.push(stop.data as ConsentStop);
      continue;
    }
    const entry = EntrySchema.safeParse(v);
    if (entry.success && key === entryKey(entry.data.purpose, entry.data.scope as ConsentScope)) entries.push(entry.data as ConsentEntry);
  }
  return { entries, stops };
}

/** One change to the record, as recordConsent writes it: an entry for a place, or a stop. */
export type ConsentItem = ConsentEntry | ConsentStop;

const time = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : -Infinity;
};

/**
 * The record after one change, and the keys moved out by the cap. A change older than what the
 * record holds for its key leaves that key as it is (its event is still the proof of what
 * happened then): so the backfill's original times never undo a newer change. A grant on a place
 * granted before keeps the first time (`firstAt`). Past CONSENT_RECORD_CAP keys, the oldest
 * withdrawn idea entries leave the record; their events stay.
 */
export function applyToRecord(record: ConsentRecord, item: ConsentItem): { record: ConsentRecord; changed: boolean; movedOut: string[] } {
  const key = isStop(item) ? stopKey(item.stop) : entryKey(item.purpose, item.scope);
  const was = record[key];
  if (was && time(was.at) > time(item.at)) return { record, changed: false, movedOut: [] };
  // The same proof again (a backfill run twice): nothing to change.
  if (was && was.eventId === item.eventId && was.at === item.at) return { record, changed: false, movedOut: [] };
  // At the same moment, a change from before the record never takes a live change's proof.
  if (was && item.source === "before_f" && was.source !== "before_f" && time(was.at) === time(item.at)) return { record, changed: false, movedOut: [] };
  let value: ConsentItem = item;
  if (!isStop(item) && was && !isStop(was) && item.state === "granted") {
    const first = was.firstAt ?? (was.state === "granted" ? was.at : null);
    value = { ...item, firstAt: item.firstAt ?? first };
  }
  const next: ConsentRecord = { ...record, [key]: value };
  const movedOut: string[] = [];
  const over = Object.keys(next).length - CONSENT_RECORD_CAP;
  if (over > 0) {
    const removable = Object.entries(next)
      .filter(([k, v]) => k !== key && !isStop(v) && v.state === "withdrawn" && v.scope.startsWith("idea:"))
      .sort(([, a], [, b]) => time(a.at) - time(b.at))
      .slice(0, over);
    for (const [k] of removable) {
      delete next[k];
      movedOut.push(k);
    }
  }
  return { record: next, changed: true, movedOut };
}

// --- The rule every send asks (F2 calls it through mayEmail) ------------------------------------

/** Why someone can't be emailed, from the record and the address's own block. */
export const CONSENT_WHY = ["unsubscribed", "withdrew", "spam", "bounced", "topic_off", "product_says_no", "never_agreed", "not_confirmed"] as const;
export type ConsentWhy = (typeof CONSENT_WHY)[number];

export interface ConsentAsk {
  purpose: ConsentPurpose;
  /** The place the email is for. Transactional ignores it. */
  scope: ConsentScope;
  /** A product journey's marketing class email: an admin's Withdraw stops it too. */
  marketingClass?: boolean;
  /**
   * A product journey's service class email (F2): it needs no basis, as today, so no grant is
   * asked for. A stop on everything, a topic stop, the address's block, or their own unsubscribe
   * in the product still stops it.
   */
  service?: boolean;
  /** A product's category (one-click stops one). */
  topic?: string | null;
  /** The address's own block in email_suppressions: a spam report or a hard bounce. */
  addressBlock?: "spam" | "hard_bounce" | null;
  /** A sign-in code: always sent, whatever else says. */
  signInCode?: boolean;
  /** For a product: whether its own basis now is one the connection accepts. The product keeps the final say. */
  productAllows?: boolean;
  /**
   * For a product's marketing class email (F2): the product's live answer (its basis in the context
   * of this send) is one the connection accepts. It counts as agreement for the product while no stop
   * names the email, so a product that sends consent only in its context, or a sandbox, isn't read as
   * never agreed.
   */
  productLive?: boolean;
  /** They signed up for this place and haven't confirmed yet. */
  awaitingConfirm?: boolean;
}

export interface ConsentDecision {
  ok: boolean;
  why: ConsentWhy | null;
  /** The event behind the answer: the grant that allows it, or the stop or withdrawal that doesn't. */
  proof: string | null;
}

/** Whether a stop names a purpose. */
export function stopNames(stop: ConsentStopKind, purpose: ConsentPurpose, marketingClass = false): boolean {
  if (purpose === "transactional") return false;
  if (stop === "brand") return true;
  if (stop === "marketing") return purpose === "marketing_email" || marketingClass;
  return false;
}

/** A stop's reason, as a send would give it. */
export function stopWhy(stop: Pick<ConsentStop, "stop" | "source" | "how">): ConsentWhy {
  if (stop.stop.startsWith("topic:")) return "topic_off";
  if (stop.source === "spam_report" || stop.how === "reported_spam") return "spam";
  if (stop.stop === "marketing") return "withdrew";
  return "unsubscribed";
}

/** A withdrawn entry's reason. */
export function withdrawnWhy(entry: Pick<ConsentEntry, "source" | "how">): ConsentWhy {
  if (entry.source === "your_app") return "product_says_no";
  if (entry.source === "hand" || entry.how === "withdrawn") return "withdrew";
  return "unsubscribed";
}

/**
 * A stop the person made themselves: their own unsubscribe from everything, or a spam report (a
 * `brand` stop, whatever its source). An admin's Withdraw and a product's one-click are not.
 */
export const personMadeStop = (s: Pick<ConsentStop, "stop">): boolean => s.stop === "brand";

/**
 * The grants that can outrank a stop the person made (F2): a confirmed sign-up (the link in the
 * confirmation email, or the site's Confirm page, live or from the backfill), or an admin who recorded
 * it after the person told them (the route asks for that). A sign-up that needed no confirming or a
 * product's word never lifts it.
 */
export const VERIFIED_SOURCES = ["confirm_link", "site_confirm", "hand"] as const satisfies readonly ConsentSource[];
const CONFIRMED_HOW = ["confirmed_by_email", "confirmed_on_site"];
const verified = (e: Pick<ConsentEntry, "source" | "how">) => (VERIFIED_SOURCES as readonly string[]).includes(e.source) || CONFIRMED_HOW.includes(e.how);

/** Whether a grant outranks a stop: newer than it, and for a stop the person made, verified too. */
export function outranks(e: Pick<ConsentEntry, "at" | "source" | "how">, s: Pick<ConsentStop, "at" | "stop">): boolean {
  return time(e.at) > time(s.at) && (!personMadeStop(s) || verified(e));
}

/** The entries that answer for a place: the place's own, and for an idea all of the brand's marketing too. */
function candidatesFor(entries: readonly ConsentEntry[], purpose: RecordedPurpose, scope: ConsentScope): ConsentEntry[] {
  return entries.filter((e) => e.purpose === purpose && (e.scope === scope || (purpose === "marketing_email" && e.scope === "brand" && scope.startsWith("idea:"))));
}

/**
 * May this email go, from the record? In order:
 * 1. a sign-in code always goes; a spam report or hard bounce on the address blocks everything else;
 * 2. transactional: yes;
 * 3. a stop blocks the purposes it names for every entry granted before it, so confirming again
 *    turns on only the place confirmed; a stop the person made (their unsubscribe from everything, a
 *    spam report) also blocks every later grant that isn't verified (see `outranks`);
 * 4. a topic stop blocks that category;
 * 5. a granted entry for the place says yes (for an idea, all of the brand's marketing counts too),
 *    and for a product its own basis must allow it as well;
 * 6. otherwise no: withdrawn, not confirmed or never agreed.
 * Pure: F2's mayEmail reads the record and the address's block and asks this.
 */
export function decide(entries: readonly ConsentEntry[], stops: readonly ConsentStop[], ask: ConsentAsk): ConsentDecision {
  if (ask.signInCode) return { ok: true, why: null, proof: null };
  if (ask.addressBlock === "spam") return { ok: false, why: "spam", proof: null };
  if (ask.addressBlock === "hard_bounce") return { ok: false, why: "bounced", proof: null };
  if (ask.purpose === "transactional") return { ok: true, why: null, proof: null };
  const purpose = ask.purpose;

  const naming = stops.filter((s) => stopNames(s.stop, purpose, ask.marketingClass === true));
  const latestStop = naming.reduce<ConsentStop | null>((a, s) => (!a || time(s.at) > time(a.at) ? s : a), null);
  const candidates = candidatesFor(entries, purpose, ask.scope);
  const granted = candidates.filter((e) => e.state === "granted");
  const live = granted.filter((e) => naming.every((s) => outranks(e, s)));
  if (!live.length && latestStop) return { ok: false, why: stopWhy(latestStop), proof: latestStop.eventId };

  if (ask.topic) {
    const topicStop = stops.find((s) => s.stop === `topic:${ask.topic}`);
    if (topicStop) return { ok: false, why: "topic_off", proof: topicStop.eventId };
  }

  // A product's service email needs no grant: only a stop (above) or the product's own live no,
  // never a withdrawal the record kept from before (they may have subscribed in the product since).
  if (ask.service && ask.scope.startsWith("product:") && purpose === "product_email") {
    if (ask.productAllows === false) return { ok: false, why: "product_says_no", proof: null };
    const newest = live.reduce<ConsentEntry | null>((a, e) => (!a || time(e.at) > time(a.at) ? e : a), null);
    return { ok: true, why: null, proof: newest?.eventId ?? null };
  }

  if (live.length) {
    if (ask.scope.startsWith("product:") && ask.productAllows === false) return { ok: false, why: "product_says_no", proof: null };
    const newest = live.reduce((a, e) => (time(e.at) > time(a.at) ? e : a));
    return { ok: true, why: null, proof: newest.eventId };
  }

  // The product's live answer counts for its marketing class email while no stop names it.
  if (ask.productLive && ask.scope.startsWith("product:") && purpose === "product_email" && !naming.length && ask.productAllows !== false) {
    return { ok: true, why: null, proof: null };
  }

  const withdrawn = candidates.filter((e) => e.state === "withdrawn").sort((a, b) => time(b.at) - time(a.at))[0];
  if (ask.awaitingConfirm) return { ok: false, why: "not_confirmed", proof: null };
  if (withdrawn) return { ok: false, why: withdrawnWhy(withdrawn), proof: withdrawn.eventId };
  return { ok: false, why: "never_agreed", proof: null };
}

/**
 * Whether the record lets anything but transactional email reach them, and if not, why: the
 * People list's Can email and Vizzy's brief read it. Each entry's place is asked in turn; with no
 * place allowed, the reason is the latest stop's, else a withdrawal's, else not confirmed or
 * never agreed.
 */
export function recordReach(
  entries: readonly ConsentEntry[],
  stops: readonly ConsentStop[],
  opts: { addressBlock?: "spam" | "hard_bounce" | null; awaitingConfirm?: boolean } = {},
): { ok: boolean; why: ConsentWhy | null; places: number } {
  if (opts.addressBlock) return { ok: false, why: opts.addressBlock === "spam" ? "spam" : "bounced", places: 0 };
  const asks = entries.map((e) => decide(entries, stops, { purpose: e.purpose, scope: e.scope }));
  const places = asks.filter((d) => d.ok).length;
  if (places) return { ok: true, why: null, places };
  const latest = [...stops].filter((s) => !s.stop.startsWith("topic:")).sort((a, b) => time(b.at) - time(a.at))[0];
  if (latest && entries.some((e) => e.state === "granted")) return { ok: false, why: stopWhy(latest), places: 0 };
  if (opts.awaitingConfirm) return { ok: false, why: "not_confirmed", places: 0 };
  const withdrawn = [...entries].filter((e) => e.state === "withdrawn").sort((a, b) => time(b.at) - time(a.at))[0];
  if (withdrawn) return { ok: false, why: withdrawnWhy(withdrawn), places: 0 };
  if (latest) return { ok: false, why: stopWhy(latest), places: 0 };
  return { ok: false, why: "never_agreed", places: 0 };
}

/**
 * One consent.recorded event's properties as the record item it makes: B's rows (no scope) are
 * all of the brand's marketing, added by hand. Null for a row that isn't consent.
 */
export function itemFromEvent(eventId: string, at: string, props: unknown, refs?: Record<string, string> | null): ConsentItem | null {
  const p = ConsentRecordedPropertiesSchema.safeParse(props);
  if (!p.success) return null;
  const d = p.data;
  const source = d.source ?? "hand";
  const cleanRefs = refs ? ConsentRefsSchema.safeParse(Object.fromEntries(Object.entries(refs).filter(([k]) => (CONSENT_REF_KEYS as readonly string[]).includes(k)))) : null;
  const common = { how: d.how, source, at, eventId, refs: cleanRefs?.success && Object.keys(cleanRefs.data).length ? cleanRefs.data : null, recordedBy: d.recordedBy, note: d.note };
  if (d.stop) return { stop: d.stop as ConsentStopKind, ...common };
  if (d.purpose === "transactional") return null;
  return {
    purpose: d.purpose,
    scope: (d.scope ?? "brand") as ConsentScope,
    state: d.state,
    basis: d.basis ?? (d.state === "granted" ? "consent" : null),
    firstAt: null,
    agreedAt: d.agreedAt,
    textVersion: d.textVersion ?? null,
    ...(d.formVersion !== undefined ? { formVersion: d.formVersion } : {}),
    ...common,
  };
}

// --- A change, as the writer takes it --------------------------------------------------------------

interface ChangeCommon {
  /** The person, by their `ct_` id. */
  personId: string;
  how: string;
  source: ConsentSource;
  /** When it happened: now, or the original time for the backfill. */
  at: string;
  note?: string | null;
  /** The team member who recorded it, by user id; null for everything else. */
  recordedBy?: string | null;
  refs?: ConsentRefs | null;
  /**
   * What makes the event's key unique besides the person, the place and the state: a sign-up's id
   * for its first grant, a suppression's id for the backfill. Defaults to the moment.
   */
  keyPart?: string;
  /**
   * A product's change (its basis, or a one-click on one of its categories): the product user it is
   * about, by our id, so their erase removes it and a repoint moves it with them.
   */
  productUserId?: string | null;
}

/** One place's grant or withdrawal. */
export interface ConsentEntryChange extends ChangeCommon {
  purpose: RecordedPurpose;
  scope: ConsentScope;
  state: ConsentState;
  basis: ConsentBasisKind | null;
  agreedAt?: string | null;
  textVersion?: string | null;
  /** F3: a sign-up from the brand's own form: the version it named, or null when it sent none. */
  formVersion?: string | null;
}

/** A stop: an unsubscribe, a spam report, an admin's Withdraw, or a product's one-click. */
export interface ConsentStopChange extends ChangeCommon {
  stop: ConsentStopKind;
}

export type ConsentChange = ConsentEntryChange | ConsentStopChange;
export const isStopChange = (c: ConsentChange): c is ConsentStopChange => "stop" in c;

/** The record key a change writes. */
export const changeKey = (c: ConsentChange): string => (isStopChange(c) ? stopKey(c.stop) : entryKey(c.purpose, c.scope));

/** The event key: one row per person, place, state and moment (or keyPart), so a retried write is stored once. */
export function consentEventKey(c: ConsentChange): string {
  const state = isStopChange(c) ? "stop" : c.state;
  return `consent|${c.personId}|${changeKey(c)}|${state}|${c.keyPart ?? new Date(Date.parse(c.at)).toISOString()}`;
}

/** The record item a change makes once its event has an id. */
export function itemOf(c: ConsentChange, eventId: string, at: string): ConsentItem {
  const common = {
    how: c.how,
    source: c.source,
    at,
    eventId,
    refs: c.refs && Object.keys(c.refs).length ? c.refs : null,
    recordedBy: c.recordedBy ?? null,
    note: c.note ?? null,
  };
  if (isStopChange(c)) return { stop: c.stop, ...common };
  return {
    purpose: c.purpose,
    scope: c.scope,
    state: c.state,
    basis: c.state === "granted" ? c.basis : null,
    firstAt: null,
    agreedAt: c.agreedAt ?? null,
    textVersion: c.textVersion ?? null,
    ...(c.formVersion !== undefined ? { formVersion: c.formVersion } : {}),
    ...common,
  };
}

/** A change's event properties: the stop's purpose is the one it stops first (marketing, or a product's for a topic). */
export function changeProperties(c: ConsentChange): ConsentRecordedProperties {
  const base = { how: c.how, note: c.note ?? null, recordedBy: c.recordedBy ?? null, source: c.source };
  if (isStopChange(c)) {
    return {
      ...base,
      purpose: c.stop.startsWith("topic:") ? "product_email" : "marketing_email",
      state: "withdrawn",
      agreedAt: null,
      scope: "brand",
      basis: null,
      textVersion: null,
      stop: c.stop,
    };
  }
  return {
    ...base,
    purpose: c.purpose,
    state: c.state,
    agreedAt: c.agreedAt ?? null,
    scope: c.scope,
    basis: c.state === "granted" ? c.basis : null,
    textVersion: c.textVersion ?? null,
    ...(c.formVersion !== undefined ? { formVersion: c.formVersion } : {}),
    stop: null,
  };
}
