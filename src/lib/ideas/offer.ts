import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { quoteKey } from "@/lib/agents/grounding";
import { ProfileRun, type BrandRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, StepCountsSchema, type Campaign, type IdeaOffer, type OfferClaim, type OfferStep } from "@/lib/types/campaign";
import { isIdeaOfferEnabled } from "./flags";
import { oneLine } from "./offerWords";
import { stillSaid, wordsKey } from "./wordsKey";

/**
 * An idea's five lines on the server (IDEA_OFFER_ENABLED, Work task 87): what a change may set, how it
 * joins what is there, and the one way to read them. Saved by setIdea (service.ts) with the rest of
 * the idea.
 */

/** Tidied to one line first, so spacing never counts; a paste of pages is refused before that. */
const text = (max: number) => z.string().max(4_000).transform(oneLine).pipe(z.string().max(max));
/** A line: left out keeps it, null or blank clears it. */
const line = (max: number) =>
  text(max)
    .transform((v) => v || null)
    .nullable()
    .optional();

const L = OFFER_LIMITS;
const STEP_ID = /^st_[a-z0-9]{8}$/;
/** A word that needs proof and what proves it, null while nothing does. */
const answer = z.object({ word: text(L.claimWord).pipe(z.string().min(1)), proof: text(L.claimProof).transform((v) => v || null).nullable() }).strict();

/** What a change may set, line by line. Strict, so a typo is a 400. */
export const OfferChangeSchema = z
  .object({
    run: ProfileRun.nullable().optional(),
    what: line(L.what),
    audience: line(L.audience),
    price: line(L.price),
    yes: z
      .object({ count: z.number().int().min(1).max(L.yesCount), words: text(L.yesWords).pipe(z.string().min(1)) })
      .strict()
      .nullable()
      .optional(),
    /**
     * The whole list, in order. A step already there keeps its id; a new one leaves it out. `counts` is
     * what it counts (IDEA_SIGNALS_ENABLED): left out keeps it, null clears it. `isYes` picks the step
     * that is the yes; with none picked it stays as it was.
     */
    then: z
      .array(z.object({ id: z.string().regex(STEP_ID).optional(), label: text(L.stepLabel).pipe(z.string().min(1)), counts: StepCountsSchema.nullable().optional(), isYes: z.literal(true).optional() }).strict())
      .max(L.steps)
      .nullable()
      .optional(),
    /** The answers to set, word by word: a word left out keeps the answer it has. */
    claims: z.array(answer).max(L.claims).optional(),
    /** Words Vizzy found and nobody has answered: each joins the list with no proof, unless it is on it already. */
    claimsFound: z.array(text(L.claimWord).pipe(z.string().min(1))).max(L.claims).optional(),
    /** Words to take off the list, each with the answer it had when it was taken off. One the idea still says stays, and so does one somebody has answered since. */
    claimsOff: z.array(answer).max(L.claims).optional(),
    /** The words that were looked at for claims (`wordsKey`). Kept only if they are the words as they end up. */
    looked: z.string().max(2_000).optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, { message: "nothing to change" });
export type OfferChange = z.infer<typeof OfferChangeSchema>;

const newStepId = () => `st_${randomUUID().replace(/-/g, "").slice(0, 8)}`;

/**
 * The offer a change leads to: only the lines and the claims it names move, so two people changing
 * different ones both keep their change. Pure but for a new step's id. A claim keeps who answered it
 * and when while its proof is the same. `name` is the idea's name as it is now: a claim can sit in it.
 */
export function mergeOffer(was: IdeaOffer | undefined, change: OfferChange, who: { userId: string | null; nowIso: string }, name = ""): IdeaOffer {
  const next: IdeaOffer = { ...(was ?? {}) };
  if (change.run !== undefined) next.run = change.run;
  for (const key of ["what", "audience", "price"] as const) if (change[key] !== undefined) next[key] = change[key];
  if (change.yes !== undefined) next.yes = change.yes;
  if (change.then !== undefined) next.then = change.then?.length ? stepsOf(was?.then ?? [], change.then) : null;
  if (next.yes && (change.yes !== undefined || change.then !== undefined)) next.yes = yesOf(next, change, was?.yes?.step);
  let full = false;
  if (change.claims?.length || change.claimsFound?.length || change.claimsOff?.length) {
    // On a page opened before a colleague's change a word can look gone when it isn't, or have an answer it never showed.
    const answers = new Map((was?.claims ?? []).map((c) => [quoteKey(c.word), c.proof]));
    const off = (change.claimsOff ?? []).filter((c) => !stillSaid(c.word, next, name) && answers.get(quoteKey(c.word)) === c.proof);
    const claims = claimsOf(was?.claims ?? [], { ...change, claimsOff: off }, who);
    full = claims.length > OFFER_LIMITS.claims;
    next.claims = claims.length ? claims.slice(0, OFFER_LIMITS.claims) : null;
    // The words it was found in were looked at with it on the list. Typed again, they need another look.
    if (off.length) next.looked = null;
  }
  // With no room for a claim somebody found, nobody can say these words were looked at.
  if (change.looked !== undefined && change.looked === wordsKey(next, name)) next.looked = full ? null : change.looked;
  return next;
}

/** An id is kept only for a step this idea has, and only once, so nobody can name another idea's. */
function stepsOf(was: readonly OfferStep[], asked: NonNullable<OfferChange["then"]>): OfferStep[] {
  const free = new Map(was.map((s) => [s.id, s]));
  return asked.map((s) => {
    const old = s.id ? free.get(s.id) : undefined;
    if (old) free.delete(old.id);
    const counts = s.counts === undefined ? old?.counts : s.counts;
    return { id: old?.id ?? newStepId(), label: s.label, ...(counts ? { counts } : {}) };
  });
}

/** The yes with the step that is it: the one just picked, else the one there was, while the idea still has it. */
function yesOf(next: IdeaOffer, change: OfferChange, was: string | undefined): IdeaOffer["yes"] {
  const picked = change.then?.findIndex((s) => s.isYes) ?? -1;
  const step = picked >= 0 ? next.then?.[picked]?.id : was;
  const { count, words } = next.yes!;
  return { count, words, ...(step && next.then?.some((s) => s.id === step) ? { step } : {}) };
}

/** The answers there were, less the words taken off, with the ones asked for set. A word only found never replaces an answer. */
function claimsOf(was: readonly OfferClaim[], change: Pick<OfferChange, "claims" | "claimsFound" | "claimsOff">, who: { userId: string | null; nowIso: string }): OfferClaim[] {
  const out = new Map(was.map((c) => [quoteKey(c.word), c]));
  for (const { word } of change.claimsOff ?? []) out.delete(quoteKey(word));
  for (const { word, proof } of change.claims ?? []) {
    const key = quoteKey(word);
    const old = out.get(key);
    out.set(key, old && old.proof === proof ? { ...old, word } : { word, proof, by: who.userId, at: who.nowIso });
  }
  for (const word of change.claimsFound ?? []) if (!out.has(quoteKey(word))) out.set(quoteKey(word), { word, proof: null, by: who.userId, at: who.nowIso });
  return [...out.values()];
}

/** Whether two offers say the same, whatever order their keys are in. */
export function sameOffer(a: IdeaOffer | undefined, b: IdeaOffer | undefined): boolean {
  return isDeepStrictEqual(a, b);
}

/**
 * An idea's lines, for whoever reads them: null while the switch is off, for a plain list, and until a
 * line is filled. Server only.
 */
export function offerOf(campaign: Pick<Campaign, "idea">): IdeaOffer | null {
  const idea = campaign.idea;
  if (!isIdeaOfferEnabled() || !idea?.offer || idea.justAList) return null;
  const { what, audience, price, yes, then, claims } = idea.offer;
  return what || audience || price || yes || then?.length || claims?.length ? idea.offer : null;
}

/**
 * What the brand's open ideas say they are, where they agree. It is read for whether there is an app,
 * and a shop, a service and None of these all say there isn't, so the first of them is the answer. One
 * that hasn't said, or that is parked or killed, doesn't count. Read without its lines: what it is
 * closest to may be all somebody has said.
 */
export function ideasRun(campaigns: ReadonlyArray<Pick<Campaign, "idea">>): BrandRun | undefined {
  if (!isIdeaOfferEnabled()) return undefined;
  const said = new Set<ProfileRun | null>();
  for (const { idea } of campaigns) {
    if (!idea || idea.justAList || idea.status === "parked" || idea.status === "killed") continue;
    if (idea.offer?.run !== undefined) said.add(idea.offer.run);
  }
  if (said.has("app")) return said.size === 1 ? "app" : undefined;
  return [...said].find((run) => run !== null) ?? (said.size ? "none" : undefined);
}

/** Whether an idea has said it has no app, so nobody can be invited into one until something is connected. Parked or killed, it still has none. */
export function hasNoApp({ idea }: Pick<Campaign, "idea">): boolean {
  const run = isIdeaOfferEnabled() && !idea?.justAList ? idea?.offer?.run : undefined;
  return run !== undefined && run !== "app";
}

/**
 * What whoever writes for the public is told of an idea's lines. What a yes is, and the steps after
 * the waitlist, are left out on purpose: they stay inside the team. Who it's for comes from
 * `ideaAudience` (audience.ts), which knows what stands in for it.
 */
export interface OfferToTell {
  what: string | null;
  price: string | null;
  /** Words that need proof and have it. */
  proven: Array<{ word: string; proof: string }>;
  /** Words with no proof yet: never said, and never hinted at. */
  unproven: string[];
}

/** The lines for a writer, or null when there is nothing to tell. */
export function offerToTell(campaign: Pick<Campaign, "idea">): OfferToTell | null {
  const offer = offerOf(campaign);
  if (!offer) return null;
  const claims = offer.claims ?? [];
  const told: OfferToTell = {
    what: offer.what ?? null,
    price: offer.price ?? null,
    proven: claims.flatMap((c) => (c.proof ? [{ word: c.word, proof: c.proof }] : [])),
    unproven: claims.filter((c) => !c.proof).map((c) => c.word),
  };
  return told.what || told.price || claims.length ? told : null;
}
