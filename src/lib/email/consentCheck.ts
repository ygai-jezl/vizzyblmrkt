import { readConsentDocs, type ConsentDocs, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { decide, readRecord, type ConsentEntry, type ConsentPurpose, type ConsentScope, type ConsentStop, type ConsentWhy } from "@/lib/ontology/consent";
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

/** What one person's documents say, with the opt-out rows read as stops beside the record's own. */
export function inputsOf(docs: ConsentDocs, topic?: string | null): ConsentInputs {
  const { entries, stops } = readRecord(docs.contact?.consents);
  const all: ConsentStop[] = [...stops];
  const reason = docs.optOut?.reason ?? null;
  const addressBlock = reason === "spam" ? "spam" : reason === "hard_bounce" ? "hard_bounce" : null;
  const row = { source: "unsubscribe_link" as const, eventId: FROM_OPT_OUT_ROW, refs: null, recordedBy: null, note: null };
  if (reason === "unsubscribe") all.push({ ...row, stop: "brand", how: "unsubscribed", at: docs.optOut?.createdAt ?? "" });
  if (topic && docs.topicOptOut) all.push({ ...row, stop: `topic:${topic}`, how: "unsubscribed_topic", at: docs.topicOptOut.createdAt });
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
 * `record: false` reads only the address's rows, for transactional email.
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
  const [inputs] = await readConsentInputs(ctx, [{ email: ask.email, topic: ask.topic, record: ask.purpose !== "transactional" }], deps);
  return inputs ? decideWith(inputs, ask) : NO_ADDRESS;
}

/** May each of these emails go: the answers in the order asked, read 100 people at a time. */
export async function mayEmailMany(ctx: TenantContext, asks: readonly MayEmailAsk[], deps: Reads = {}): Promise<MayEmail[]> {
  const inputs = await readConsentInputs(
    ctx,
    asks.map((a) => ({ email: a.email, topic: a.topic, record: a.purpose !== "transactional" })),
    deps,
  );
  return asks.map((a, i) => {
    const got = inputs[i];
    return got ? decideWith(got, a) : NO_ADDRESS;
  });
}
