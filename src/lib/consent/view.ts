import {
  decide,
  entryKey,
  isStop,
  readRecord,
  recordReach,
  stopNames,
  type ConsentEntry,
  type ConsentItem,
  type ConsentScope,
  type ConsentStop,
  type ConsentWhy,
  type RecordedPurpose,
} from "@/lib/ontology/consent";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { allOf, CONSENT_WORDS, consentFootnote, howText, PURPOSE_LABEL, STATE_AGREED, STATE_ALWAYS, WHY_LABEL, whereText } from "./words";

/**
 * The consent record as people read it (CONSENT_RECORD_ENABLED): the Consent card's rows, one per
 * purpose and place, the Proof sheet for one row, and the words one change takes on the timeline.
 * Pure: the loaders (src/lib/consent/load.ts, src/lib/audience/wholePerson.ts) read and name things,
 * this decides what each says, with `decide` as a send will.
 */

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
  rows: ConsentCardRow[];
  /** Categories a product's one-click stopped, by name. */
  topics: string[];
  footnote: string;
  /** Whether anything but transactional email may reach them, and if not why (People's Can email reads the same). */
  reach: { ok: boolean; why: ConsentWhy | null };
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
  addressBlock: "spam" | "hard_bounce" | null;
}

const placeId = (scope: ConsentScope) => scope.slice(scope.indexOf(":") + 1);

/** A place's name: the idea's or product's, or all of the brand. */
export function placeName(scope: ConsentScope, names: ConsentNames): string {
  if (scope === "brand") return allOf(names.brand);
  if (scope.startsWith("idea:")) return names.ideas.get(placeId(scope)) ?? names.unnamedIdea;
  return names.products.get(placeId(scope)) ?? "A product";
}

function stateOf(ok: boolean, why: ConsentWhy | null): { state: string; tone: ConsentTone } {
  if (ok) return { state: STATE_AGREED, tone: "green" };
  if (!why || why === "never_agreed" || why === "not_confirmed") return { state: WHY_LABEL[why ?? "never_agreed"], tone: "neutral" };
  return { state: WHY_LABEL[why], tone: "red" };
}

/** The Consent card: each place they agreed to or were asked about, all of the brand, each product, and transactional. */
export function consentCard(input: CardInput): ConsentCard {
  const { entries, stops } = readRecord(input.record);
  const names = input.names;
  const byKey = new Map(entries.map((e) => [entryKey(e.purpose, e.scope), e]));
  const awaiting = new Set(input.launches.filter((l) => l.status === "unverified").map((l) => l.campaignId));
  const row = (purpose: RecordedPurpose, scope: ConsentScope, emptyHow: string): ConsentCardRow => {
    const e = byKey.get(entryKey(purpose, scope));
    const waiting = scope.startsWith("idea:") && awaiting.has(placeId(scope));
    const d = decide(entries, stops, { purpose, scope, addressBlock: input.addressBlock, awaitingConfirm: waiting });
    // A place with nothing recorded says Not yet (or Not confirmed), as the mockup does, whatever a stop says:
    // the stop shows on the places it stopped, and only an address's own block names every row.
    const why = !e && !d.ok && d.why !== "spam" && d.why !== "bounced" ? (waiting ? "not_confirmed" : "never_agreed") : d.why;
    return {
      key: entryKey(purpose, scope),
      purpose: PURPOSE_LABEL[purpose],
      place: placeName(scope, names),
      how: e ? howText(e.how, e.basis) : emptyHow,
      at: e?.at ?? null,
      firstAt: e?.firstAt && e.firstAt !== e.at ? e.firstAt : null,
      ...stateOf(d.ok, why),
      proof: !!e,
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
  const topics = stops.filter((s) => s.stop.startsWith("topic:")).map((s) => s.stop.slice("topic:".length));
  const reach = recordReach(entries, stops, { addressBlock: input.addressBlock, awaitingConfirm: awaiting.size > 0 });
  return { rows, topics, footnote: consentFootnote(names.brand), reach: { ok: reach.ok, why: reach.why } };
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
  /** The words they saw and its version (F3); null until then. */
  words: { text: string; version: string } | null;
  history: Array<{ id: string; at: string; text: string; tone: Exclude<ConsentTone, "always"> }>;
  /** Withdraw stands for marketing email only. */
  withdraw: boolean;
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
  /** A version's words, from F3's settings; none yet. */
  wordsFor?: (version: string) => string | null;
  addressBlock: "spam" | "hard_bounce" | null;
  awaitingConfirm: boolean;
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
  const d = decide(entries, stops, { purpose, scope, addressBlock: input.addressBlock, awaitingConfirm: input.awaitingConfirm });
  const blockedBy: ConsentStop | undefined = !d.ok && d.proof ? stops.find((s) => s.eventId === d.proof) : undefined;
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
  const words = entry?.textVersion ? { version: entry.textVersion, text: input.wordsFor?.(entry.textVersion) ?? "" } : null;
  const place = placeName(scope, input.names);
  const shown = blockedBy ?? entry;
  return {
    key: input.key,
    title: `${PURPOSE_LABEL[purpose]} · ${place}`,
    ...stateOf(d.ok, d.why),
    since: (blockedBy?.at ?? entry?.at) || null,
    who: input.who ?? CONSENT_WORDS.noAddress,
    when: shown?.at ?? null,
    how: shown ? howText(shown.how, "basis" in shown ? shown.basis : null) : CONSENT_WORDS.neverAsked,
    where: shown ? whereText(shown.source, place) : "",
    by: shown?.recordedBy ? (input.people[shown.recordedBy] ?? FORMER_TEAM_MEMBER) : null,
    note: shown?.note ?? null,
    words: words && words.text ? words : null,
    history: lines.reverse(),
    withdraw: purpose === "marketing_email",
  };
}
