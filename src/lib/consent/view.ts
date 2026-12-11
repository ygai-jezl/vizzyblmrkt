import {
  decide,
  entryKey,
  isStop,
  outranks,
  personMadeStop,
  readRecord,
  recordReach,
  stopNames,
  withdrawnWhy,
  type ConsentEntry,
  type ConsentItem,
  type ConsentScope,
  type ConsentStop,
  type ConsentWhy,
  type RecordedPurpose,
} from "@/lib/ontology/consent";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { allOf, CONSENT_WORDS, consentFootnote, howText, offersWhereText, PURPOSE_LABEL, STATE_AGREED, STATE_ALWAYS, WHY_LABEL, whereText } from "./words";

/**
 * The consent record as people read it (CONSENT_RECORD_ENABLED): the Consent card's rows, one per
 * purpose and place, the stops beneath them, the Proof sheet for one row, and the words one change
 * takes on the timeline. Pure: the loaders (src/lib/consent/load.ts, src/lib/audience/wholePerson.ts)
 * read and name things.
 *
 * The card is history: each row says the last change recorded for that place (an admin's Withdraw
 * is a change on all of the brand), and stops are listed as they happened. Whether someone can be
 * emailed is today's reach, on the page's header and in People, until F2's check is on
 * (CONSENT_CHECK_ENABLED): then `personReach` answers it from the record, as every send does.
 */

/** What a send reads about one person, as the screens get it: their record, their address's block, the ideas they haven't confirmed. */
export interface ReachInputs {
  entries: readonly ConsentEntry[];
  stops: readonly ConsentStop[];
  addressBlock: "spam" | "hard_bounce" | null;
  awaitingIdeas?: ReadonlySet<string>;
}

/**
 * Whether the record lets anything but transactional email reach them, and if not why (F2, with the
 * check on), from the same inputs every send reads (their record and their opt-out rows): People's
 * Can email and the person page's header read it. `some`: some of their places do and some don't,
 * or only a product's service emails go (they need no agreement). `products`: the products they
 * use, by connection id. Pure.
 */
export function personReachOf(inputs: ReachInputs, products: readonly string[] = []): { ok: boolean; why: ConsentWhy | null; some: boolean } {
  const { entries, stops } = inputs;
  const r = recordReach(entries, stops, { addressBlock: inputs.addressBlock, awaitingConfirm: (inputs.awaitingIdeas?.size ?? 0) > 0 });
  if (inputs.addressBlock) return { ok: false, why: r.why, some: false };
  const service = products.some((id) => decide(entries, stops, { purpose: "product_email", scope: `product:${id}`, service: true, productAllows: true }).ok);
  if (r.ok) return { ok: true, why: null, some: r.places < entries.length };
  if (service) return { ok: true, why: null, some: true };
  return { ok: false, why: r.why, some: false };
}

/** The same from a person record alone (its opt-outs as the address's block), where the rows aren't read. Pure. */
export function personReach(c: {
  consents?: unknown;
  optOuts?: { blocked?: string | null } | null;
  campaigns?: ReadonlyArray<{ campaignId: string; status: string }> | null;
  products?: ReadonlyArray<{ connectionId: string }> | null;
}): { ok: boolean; why: ConsentWhy | null; some: boolean } {
  const { entries, stops } = readRecord(c.consents);
  const blocked = c.optOuts?.blocked;
  return personReachOf(
    {
      entries,
      stops,
      addressBlock: blocked === "spam" || blocked === "hard_bounce" ? blocked : null,
      awaitingIdeas: new Set((c.campaigns ?? []).filter((l) => l.status === "unverified").map((l) => l.campaignId)),
    },
    (c.products ?? []).map((p) => p.connectionId),
  );
}

/**
 * The latest stop the person made themselves (an unsubscribe from everything, a spam report) that no
 * verified agreement to all of the brand's marketing came after: Record that they agreed asks the
 * admin to confirm over it. Null when none stands. Pure.
 */
export function standingPersonStop(entries: readonly ConsentEntry[], stops: readonly ConsentStop[]): { kind: "unsubscribed" | "spam"; at: string } | null {
  const latest = stops.filter(personMadeStop).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!latest) return null;
  const lifted = entries.some((e) => e.purpose === "marketing_email" && e.scope === "brand" && e.state === "granted" && outranks(e, latest));
  if (lifted) return null;
  return { kind: latest.how === "reported_spam" || latest.source === "spam_report" ? "spam" : "unsubscribed", at: latest.at };
}

/** Whether an admin's Withdraw stands: a marketing stop with no marketing grant after it. Pure. */
export function marketingWithdrawn(entries: readonly ConsentEntry[], stops: readonly ConsentStop[]): boolean {
  const withdraw = stops.filter((s) => s.stop === "marketing").sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!withdraw) return false;
  // A Withdraw stops a product's marketing class emails too, so a product's later agreement lifts it there.
  return !entries.some((e) => (e.purpose === "marketing_email" || e.purpose === "product_email") && e.state === "granted" && Date.parse(e.at) > Date.parse(withdraw.at));
}

export type ConsentTone = "green" | "neutral" | "red" | "always";

export interface ConsentCardRow {
  /** `purpose|scope`: what Proof opens. */
  key: string;
  purpose: string;
  place: string;
  how: string;
  /** When it last changed, and the first grant when they agreed again; null for a row with nothing recorded. */
  at: string | null;
  firstAt: string | null;
  state: string;
  tone: ConsentTone;
  /** It has a proof to open. */
  proof: boolean;
}

export interface ConsentCard {
  /** The record decides every send (CONSENT_CHECK_ENABLED): Record that they agreed lets email reach them. */
  live?: boolean;
  /**
   * A stop they made themselves that still stands for all of the brand's marketing (their own
   * unsubscribe from everything, or a spam report): Record that they agreed asks first.
   */
  personStop?: { kind: "unsubscribed" | "spam"; at: string } | null;
  rows: ConsentCardRow[];
  /** The stops on the record, newest first, as they happened: unsubscribes, spam reports, a Withdraw, a one-click. */
  stops: Array<{ text: string; detail: string; at: string }>;
  footnote: string;
}

export interface ConsentNames {
  brand: string;
  ideas: ReadonlyMap<string, string>;
  products: ReadonlyMap<string, string>;
  /** An idea that's gone, in the words in use. */
  unnamedIdea: string;
}

export interface CardInput {
  record: unknown;
  names: ConsentNames;
  /** Their live sign-ups: an unconfirmed one shows as Not confirmed until they confirm. */
  launches: ReadonlyArray<{ campaignId: string; status: string }>;
  /** The products they use: one that said nothing shows as Your app hasn't said. */
  products: readonly string[];
  /** The record decides every send (CONSENT_CHECK_ENABLED). */
  live?: boolean;
}

const placeId = (scope: ConsentScope) => scope.slice(scope.indexOf(":") + 1);

/** A place's name: the idea's or product's, or all of the brand. */
export function placeName(scope: ConsentScope, names: ConsentNames): string {
  if (scope === "brand") return allOf(names.brand);
  if (scope.startsWith("idea:")) return names.ideas.get(placeId(scope)) ?? names.unnamedIdea;
  return names.products.get(placeId(scope)) ?? "A product";
}

const ms = (iso: string) => Date.parse(iso);

/**
 * The last change recorded for one place, and how the card says it: the place's own entry, or for
 * all of the brand an admin's Withdraw that came after it. Never a cross effect (a stop on one
 * place, or on everything, never rewrites another place's row): F1 promises nothing a send doesn't do.
 */
function placeState(
  entries: readonly ConsentEntry[],
  stops: readonly ConsentStop[],
  purpose: RecordedPurpose,
  scope: ConsentScope,
  waiting: boolean,
): { state: string; tone: ConsentTone; shown: ConsentEntry | ConsentStop | null } {
  const e = entries.find((x) => x.purpose === purpose && x.scope === scope) ?? null;
  if (purpose === "marketing_email" && scope === "brand") {
    const withdraw = stops.filter((st) => st.stop === "marketing").sort((a, b) => ms(b.at) - ms(a.at))[0];
    if (withdraw && (!e || ms(withdraw.at) > ms(e.at))) return { state: WHY_LABEL.withdrew, tone: "red", shown: withdraw };
  }
  if (e?.state === "granted") return { state: STATE_AGREED, tone: "green", shown: e };
  if (e) return { state: WHY_LABEL[withdrawnWhy(e)], tone: "red", shown: e };
  return { state: WHY_LABEL[waiting ? "not_confirmed" : "never_agreed"], tone: "neutral", shown: null };
}

/** The Consent card: each place they agreed to or were asked about, all of the brand, each product, and transactional, then the stops. */
export function consentCard(input: CardInput): ConsentCard {
  const { entries, stops } = readRecord(input.record);
  const names = input.names;
  const awaiting = new Set(input.launches.filter((l) => l.status === "unverified").map((l) => l.campaignId));
  const row = (purpose: RecordedPurpose, scope: ConsentScope, emptyHow: string): ConsentCardRow => {
    const e = entries.find((x) => x.purpose === purpose && x.scope === scope);
    const now = placeState(entries, stops, purpose, scope, scope.startsWith("idea:") && awaiting.has(placeId(scope)));
    const shown = now.shown;
    return {
      key: entryKey(purpose, scope),
      purpose: PURPOSE_LABEL[purpose],
      place: placeName(scope, names),
      how: shown ? howText(shown.how, "basis" in shown ? shown.basis : null) : emptyHow,
      at: shown?.at ?? null,
      firstAt: e && shown === e && e.firstAt && e.firstAt !== e.at ? e.firstAt : null,
      state: now.state,
      tone: now.tone,
      proof: !!shown,
    };
  };
  const ideaIds = new Set([...entries.filter((e) => e.purpose === "marketing_email" && e.scope.startsWith("idea:")).map((e) => placeId(e.scope)), ...input.launches.map((l) => l.campaignId)]);
  const productIds = new Set([...entries.filter((e) => e.purpose === "product_email").map((e) => placeId(e.scope)), ...input.products]);
  const byName = (a: ConsentCardRow, b: ConsentCardRow) => a.place.localeCompare(b.place);
  const rows = [
    ...[...ideaIds].map((id) => row("marketing_email", `idea:${id}` as ConsentScope, awaiting.has(id) ? CONSENT_WORDS.notConfirmedHow : CONSENT_WORDS.neverAsked)).sort(byName),
    row("marketing_email", "brand", CONSENT_WORDS.neverAsked),
    ...[...productIds].map((id) => row("product_email", `product:${id}` as ConsentScope, CONSENT_WORDS.appSaidNothing)).sort(byName),
    { key: "transactional", purpose: PURPOSE_LABEL.transactional, place: CONSENT_WORDS.everywhere, how: CONSENT_WORDS.transactional, at: null, firstAt: null, state: STATE_ALWAYS, tone: "always" as const, proof: false },
  ];
  const stopLines = [...stops]
    .sort((a, b) => ms(b.at) - ms(a.at))
    .map((st) => {
      const w = consentChangeWords(st, names);
      return { text: w.text, detail: w.detail, at: st.at };
    });
  const standing = standingPersonStop(entries, stops);
  return { ...(input.live ? { live: true } : {}), personStop: standing, rows, stops: stopLines, footnote: consentFootnote(names.brand) };
}

// --- One change, in words -----------------------------------------------------------------------

/** How a change happened, short, after a comma: "confirmed by email", "one click in their inbox". */
function shortHow(item: ConsentItem): string {
  if (item.source === "before_f") return "from before this record began";
  switch (item.how) {
    case "signed_up":
      return "on your form";
    case "confirmed_by_email":
      return "confirmed by email";
    case "confirmed_on_site":
      return "confirmed on your site";
    case "your_app":
      return "your app";
    case "unsubscribed_in_app":
      return "unsubscribed in your app";
    case "no_basis":
      return "your app sent no consent";
  }
  switch (item.source) {
    case "one_click":
      return "one click in their inbox";
    case "unsubscribe_link":
      return "on the unsubscribe page";
    case "spam_report":
      return "in their inbox";
    case "mailchimp":
      return "in Mailchimp";
    case "hand":
      return "recorded by your team";
    default:
      return howText(item.how).toLowerCase();
  }
}

const placeWords = (purpose: RecordedPurpose, scope: ConsentScope, names: ConsentNames) =>
  scope === "brand" ? (purpose === "marketing_email" ? "all your marketing email" : "all your email") : `${placeName(scope, names)} emails`;

/**
 * One change as the timeline says it: what happened, how, and whether it lets email go. `again`:
 * an earlier grant for the same place came before it.
 */
export function consentChangeWords(item: ConsentItem, names: ConsentNames, again = false): { text: string; detail: string; tone: Exclude<ConsentTone, "always"> } {
  const detail = shortHow(item);
  if (isStop(item)) {
    if (item.stop.startsWith("topic:")) return { text: `Unsubscribed from ${item.stop.slice("topic:".length)} emails`, detail, tone: "red" };
    if (item.stop === "marketing") return { text: "Withdrawn from all marketing email", detail, tone: "red" };
    if (item.how === "reported_spam") return { text: "Marked an email as spam", detail, tone: "red" };
    return { text: "Unsubscribed from everything", detail, tone: "red" };
  }
  const where = placeWords(item.purpose, item.scope, names);
  if (item.state === "withdrawn") return { text: `No longer agreed to ${where}`, detail, tone: "red" };
  return { text: `Agreed${again ? " again" : ""} to ${where}`, detail, tone: "green" };
}

// --- The Proof sheet -----------------------------------------------------------------------------

export interface ConsentProof {
  key: string;
  title: string;
  state: string;
  tone: ConsentTone;
  /** When the state they are in began; null when nothing is recorded. */
  since: string | null;
  who: string;
  when: string | null;
  how: string;
  where: string;
  /** Who on the team recorded it, when someone did. */
  by: string | null;
  note: string | null;
  /** The words they saw and its version (F3); null until then. `since`: when that version came in. */
  words: { text: string; version: string; since?: string | null } | null;
  /**
   * F3 (CONSENT_WORDING_ENABLED): a version was kept, but YouGrow has no words for it. The version id.
   */
  wordsMissing?: string;
  /**
   * F3: a sign-up from the brand's own form: the version that form named and its words. `version`
   * null: the form sent none; `text` null: YouGrow has no words for that version.
   */
  ownForm?: { version: string | null; text: string | null };
  history: Array<{ id: string; at: string; text: string; tone: Exclude<ConsentTone, "always"> }>;
  /**
   * Withdraw is offered where piece B offers it: a marketing row of someone added by hand whose
   * agreement stands; with the consent check on, on any marketing row while their marketing email stands.
   */
  withdraw: boolean;
  /** They also joined a launch or use a product, whose agreement a Withdraw leaves alone. */
  elsewhere: boolean;
  /** With the consent check on (decision 5): Withdraw stops all of their marketing email, and product emails keep going. */
  withdrawStops?: boolean;
}

export interface ProofInput {
  key: string;
  record: unknown;
  /** Their consent events' items, newest first. */
  history: readonly ConsentItem[];
  names: ConsentNames;
  who: string | null;
  /** Team members' names by user id. */
  people: Readonly<Record<string, string>>;
  /** A version's words, from F3's settings, with the names filled in; null when YouGrow has none. */
  wordsFor?: (version: string) => string | null;
  /** When a version's words came in (F3); null for YouGrow's own. */
  sinceFor?: (version: string) => string | null;
  /** What people agree to is on (CONSENT_WORDING_ENABLED): the proof says what it can't show, and the own form's words. */
  wording?: boolean;
  /** F3: all of the brand's marketing agreed to with the offers box: the idea whose form had it. */
  offersIdea?: string | null;
  awaitingConfirm: boolean;
  /** Someone added by hand whose recorded agreement stands (B's entry granted): Withdraw is offered. */
  handAgreed: boolean;
  elsewhere: boolean;
  /** The consent check is on (CONSENT_CHECK_ENABLED): Withdraw is for anyone and stops all marketing email (decision 5). */
  live?: boolean;
}

/** Whether a change belongs in a place's history: the place itself, all of the brand for an idea, and the stops that name its purpose. */
function touches(item: ConsentItem, purpose: RecordedPurpose, scope: ConsentScope): boolean {
  if (isStop(item)) {
    if (item.stop.startsWith("topic:")) return purpose === "product_email" && (item.refs?.connectionId ? scope === `product:${item.refs.connectionId}` : true);
    return stopNames(item.stop, purpose);
  }
  return item.purpose === purpose && (item.scope === scope || (purpose === "marketing_email" && item.scope === "brand" && scope.startsWith("idea:")));
}

/** The Proof for one row, or null for a key that isn't a place. */
export function consentProof(input: ProofInput): ConsentProof | null {
  const [purpose, scope] = input.key.split("|") as [RecordedPurpose, ConsentScope];
  if ((purpose !== "marketing_email" && purpose !== "product_email") || !scope) return null;
  const { entries, stops } = readRecord(input.record);
  const entry: ConsentEntry | undefined = entries.find((e) => e.purpose === purpose && e.scope === scope);
  const now = placeState(entries, stops, purpose, scope, input.awaitingConfirm);
  const mine = input.history.filter((i) => touches(i, purpose, scope));
  // Oldest first, to tell a first grant from agreeing again.
  const seen = new Set<string>();
  const lines = [...mine].reverse().map((i) => {
    const k = isStop(i) ? "stop" : entryKey(i.purpose, i.scope);
    const again = !isStop(i) && i.state === "granted" && seen.has(k);
    if (!isStop(i) && i.state === "granted") seen.add(k);
    const w = consentChangeWords(i, input.names, again);
    const head = isStop(i) ? w.text : i.state === "withdrawn" ? "Withdrawn" : again ? "Agreed again" : "Agreed";
    const version = !isStop(i) && i.textVersion ? ` (version ${i.textVersion})` : "";
    return { id: i.eventId, at: i.at, text: `${head}, ${w.detail}${version}`, tone: w.tone };
  });
  const words = entry?.textVersion ? { version: entry.textVersion, text: input.wordsFor?.(entry.textVersion) ?? "", since: input.sinceFor?.(entry.textVersion) ?? null } : null;
  const shownWords = words && words.text ? words : null;
  // F3: what a sign-up from their own form sent (only F3's records say; older ones stay silent).
  const ownForm =
    input.wording && entry?.source === "site_confirm" && entry.formVersion !== undefined
      ? { version: entry.formVersion ?? null, text: entry.formVersion ? (input.wordsFor?.(entry.formVersion) ?? null) : null }
      : null;
  const place = placeName(scope, input.names);
  const shown = now.shown;
  return {
    key: input.key,
    title: `${PURPOSE_LABEL[purpose]} · ${place}`,
    state: now.state,
    tone: now.tone,
    since: shown?.at ?? null,
    who: input.who ?? CONSENT_WORDS.noAddress,
    when: shown?.at ?? null,
    how: shown ? howText(shown.how, "basis" in shown ? shown.basis : null) : CONSENT_WORDS.neverAsked,
    where: shown ? (input.offersIdea && shown === entry && scope === "brand" ? offersWhereText(shown.source, input.offersIdea) : whereText(shown.source, place)) : "",
    by: shown?.recordedBy ? (input.people[shown.recordedBy] ?? FORMER_TEAM_MEMBER) : null,
    note: shown?.note ?? null,
    words: shownWords,
    ...(input.wording && entry?.textVersion && !shownWords ? { wordsMissing: entry.textVersion } : {}),
    ...(ownForm ? { ownForm } : {}),
    history: lines.reverse(),
    withdraw: purpose === "marketing_email" && (input.live ? !marketingWithdrawn(entries, stops) : input.handAgreed),
    elsewhere: input.elsewhere,
    ...(input.live ? { withdrawStops: true } : {}),
  };
}

// --- The proof behind an answer, summed up (Vizzy's brief, F2) -----------------------------------

/**
 * The change behind an answer, summed up: purpose, place, how and the day, never the words they saw
 * or an address. Null when no recorded change is behind it (nothing recorded, or an opt-out row). Pure.
 */
export function proofSummary(
  record: { entries: readonly ConsentEntry[]; stops: readonly ConsentStop[] },
  eventId: string | null,
  names: ConsentNames,
  /** F3 (CONSENT_WORDING_ENABLED): name the version of the words they agreed to, never the words. */
  opts: { version?: boolean } = {},
): { purpose: string; place: string; how: string; on: string; version?: string } | null {
  if (!eventId) return null;
  const entry = record.entries.find((e) => e.eventId === eventId);
  if (entry) {
    const summary = { purpose: PURPOSE_LABEL[entry.purpose], place: placeName(entry.scope, names), how: howText(entry.how, entry.basis), on: entry.at.slice(0, 10) };
    return opts.version && entry.textVersion ? { ...summary, version: entry.textVersion } : summary;
  }
  const st = record.stops.find((s) => s.eventId === eventId);
  if (!st) return null;
  const topic = st.stop.startsWith("topic:") ? st.stop.slice("topic:".length) : null;
  return {
    purpose: st.stop === "marketing" ? PURPOSE_LABEL.marketing_email : topic ? PURPOSE_LABEL.product_email : `${PURPOSE_LABEL.marketing_email} and product email`,
    place: topic ? `${topic} emails` : allOf(names.brand),
    how: howText(st.how),
    on: st.at.slice(0, 10),
  };
}
