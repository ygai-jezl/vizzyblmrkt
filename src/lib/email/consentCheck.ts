import { readConsentDocs, type ConsentDocs, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { decide, personMadeStop, readRecord, type ConsentEntry, type ConsentPurpose, type ConsentScope, type ConsentStop, type ConsentWhy } from "@/lib/ontology/consent";
import { personIdForAddress } from "@/lib/ontology/personRef";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { categorySuppressionDocId, suppressionDocId } from "./suppression";

/**
 * May this email go? The one reader of the consent record for sends (piece F2): `mayEmail` reads a
 * person's record and their address's opt-out rows and asks F1's pure `decide`, in its order:
 * a sign-in code always goes; a spam report or hard bounce on the address blocks everything else;
 * transactional goes; a stop blocks the purposes it names for every place granted before it (so
 * confirming again turns on only the place confirmed); a topic stop blocks its category; a granted
 * place says yes, with a product's own answer having the final say; otherwise no, with why.
 *
 * `email_suppressions` stays the address-level block and the safety net: a brand-wide unsubscribe
 * row reads as a stop at the time it was written, and a category's row as that topic's stop, so a
 * record that missed a write still never lets a send through that today's check would stop.
 *
 * `mayEmailMany` asks for many people at once: one `getAll` per 100 people (src/lib/tenant/consentReads.ts).
 * Read only. The switches (CONSENT_CHECK_SHADOW_ENABLED, CONSENT_CHECK_ENABLED) are read by the
 * callers through `consentGate`; these functions answer whatever they say.
 */

export interface MayEmailAsk {
  email: string | null | undefined;
  purpose: ConsentPurpose;
  /** The place the email is for: an idea, a product, or all of the brand. Transactional ignores it. */
  scope?: ConsentScope;
  /** A product journey's marketing class email: an admin's Withdraw stops it too. */
  marketingClass?: boolean;
  /** A product journey's service class email: it needs no grant, as today. */
  service?: boolean;
  /** A product journey's category: a one-click on it stops it. */
  topic?: string | null;
  /** A product's own answer now (its basis, its unsubscribe): it keeps the final say. */
  productAllows?: boolean;
  /** A product's live basis accepts marketing now: agreement for its marketing class email while no stop names it. */
  productLive?: boolean;
  signInCode?: boolean;
}

export interface MayEmail {
  ok: boolean;
  why: ConsentWhy | null;
  /** The consent.recorded event behind the answer, when one is: the grant, the stop or the withdrawal. */
  proof: string | null;
}

/** One person's record and their address's blocks, ready for `decide`. */
export interface ConsentInputs {
  entries: ConsentEntry[];
  stops: ConsentStop[];
  addressBlock: "spam" | "hard_bounce" | null;
  /** The ideas they joined and haven't confirmed yet. */
  awaitingIdeas: ReadonlySet<string>;
}

/** A stop made from an opt-out row: it has no event of its own, so it is never given as proof. */
const FROM_OPT_OUT_ROW = "opt_out_row";

/** An opt-out row whose time can't be read holds against every agreement: it fails closed. */
const ALWAYS = "9999-12-31T23:59:59.999Z";
const rowTime = (at: string | null | undefined) => (at && Number.isFinite(Date.parse(at)) ? at : ALWAYS);

const BLOCK_RANK = { spam: 1, hard_bounce: 2 } as const;
const stronger = (a: "spam" | "hard_bounce" | null, b: "spam" | "hard_bounce" | null) => (!a ? b : !b ? a : BLOCK_RANK[b] > BLOCK_RANK[a] ? b : a);

/**
 * What one person's documents say, with the opt-out rows read as stops beside the record's own. The
 * address's block is the opt-out row's (a spam report or a hard bounce), or a spam report or bounce
 * the record kept when the row says less.
 */
export function inputsOf(docs: ConsentDocs, topic?: string | null): ConsentInputs {
  const { entries, stops } = readRecord(docs.contact?.consents);
  const all: ConsentStop[] = [...stops];
  const reason = docs.optOut?.reason ?? null;
  let addressBlock: "spam" | "hard_bounce" | null = reason === "spam" ? "spam" : reason === "hard_bounce" ? "hard_bounce" : null;
  for (const st of stops) {
    if (st.how === "reported_spam" || st.source === "spam_report") addressBlock = stronger(addressBlock, "spam");
    if (st.how === "hard_bounce") addressBlock = stronger(addressBlock, "hard_bounce");
  }
  const row = { source: "unsubscribe_link" as const, eventId: FROM_OPT_OUT_ROW, refs: null, recordedBy: null, note: null };
  if (reason === "unsubscribe") all.push({ ...row, stop: "brand", how: "unsubscribed", at: rowTime(docs.optOut?.latestAt ?? docs.optOut?.createdAt) });
  if (topic && docs.topicOptOut) all.push({ ...row, stop: `topic:${topic}`, how: "unsubscribed_topic", at: rowTime(docs.topicOptOut.createdAt) });
  const awaitingIdeas = new Set((docs.contact?.campaigns ?? []).filter((l) => l.status === "unverified").map((l) => l.campaignId));
  return { entries, stops: all, addressBlock, awaitingIdeas };
}

/** The answer for one ask from inputs already read: pure, so one read can answer several emails. */
export function decideWith(inputs: ConsentInputs, ask: Omit<MayEmailAsk, "email">): MayEmail {
  const scope: ConsentScope = ask.scope ?? "brand";
  const idea = scope.startsWith("idea:") ? scope.slice("idea:".length) : null;
  const d = decide(inputs.entries, inputs.stops, {
    purpose: ask.purpose,
    scope,
    marketingClass: ask.marketingClass,
    service: ask.service,
    topic: ask.topic ?? null,
    addressBlock: inputs.addressBlock,
    signInCode: ask.signInCode,
    productAllows: ask.productAllows,
    productLive: ask.productLive,
    awaitingConfirm: !!idea && inputs.awaitingIdeas.has(idea),
  });
  return { ok: d.ok, why: d.why, proof: d.proof === FROM_OPT_OUT_ROW ? null : d.proof };
}

const NO_ADDRESS: MayEmail = { ok: false, why: "never_agreed", proof: null };

interface Reads {
  db?: FirestoreLike;
}

/**
 * The inputs for many people, in the order asked (null for no address): one getAll per 100 people.
 * `record: false` reads only the address's rows.
 */
export async function readConsentInputs(
  ctx: TenantContext,
  people: ReadonlyArray<{ email: string | null | undefined; topic?: string | null; record?: boolean }>,
  deps: Reads = {},
): Promise<Array<ConsentInputs | null>> {
  const asked = people.map((p) => {
    const email = p.email ? normalizeEmail(p.email) : "";
    if (!email) return null;
    return {
      topic: p.topic ?? null,
      ask: {
        personId: p.record === false ? null : personIdForAddress(ctx.tenantId, email),
        optOutId: suppressionDocId(ctx.tenantId, email),
        topicOptOutId: p.topic ? categorySuppressionDocId(ctx.tenantId, email, p.topic) : null,
      },
    };
  });
  const real = asked.filter((a): a is NonNullable<typeof a> => a !== null);
  const docs = await readConsentDocs(ctx, real.map((a) => a.ask), deps);
  let n = 0;
  return asked.map((a) => (a ? inputsOf(docs[n++]!, a.topic) : null));
}

/** May this one email go, from the record. One round trip. */
export async function mayEmail(ctx: TenantContext, ask: MayEmailAsk, deps: Reads = {}): Promise<MayEmail> {
  const [inputs] = await readConsentInputs(ctx, [{ email: ask.email, topic: ask.topic }], deps);
  return inputs ? decideWith(inputs, ask) : NO_ADDRESS;
}

/** May each of these emails go: the answers in the order asked, read 100 people at a time. */
export async function mayEmailMany(ctx: TenantContext, asks: readonly MayEmailAsk[], deps: Reads = {}): Promise<MayEmail[]> {
  const inputs = await readConsentInputs(
    ctx,
    asks.map((a) => ({ email: a.email, topic: a.topic })),
    deps,
  );
  return asks.map((a, i) => {
    const got = inputs[i];
    return got ? decideWith(got, a) : NO_ADDRESS;
  });
}

/**
 * Whether a stop the person made stands on this address: their own unsubscribe from everything, a
 * spam report or a bounced address. A new sign-up from them is asked to confirm first (F2), since
 * only a confirmed agreement lifts a stop they made.
 */
export async function personStopped(ctx: TenantContext, email: string | null | undefined, deps: Reads = {}): Promise<boolean> {
  const [inputs] = await readConsentInputs(ctx, [{ email }], deps);
  return !!inputs && (!!inputs.addressBlock || inputs.stops.some(personMadeStop));
}
