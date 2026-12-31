import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type Campaign, type IdeaOffer, type OfferClaim, type OfferStep } from "@/lib/types/campaign";
import { isIdeaOfferEnabled } from "./flags";
import { oneLine } from "./offerWords";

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
    /** The whole list, in order. A step already there keeps its id; a new one leaves it out. */
    then: z
      .array(z.object({ id: z.string().regex(STEP_ID).optional(), label: text(L.stepLabel).pipe(z.string().min(1)) }).strict())
      .max(L.steps)
      .nullable()
      .optional(),
    /** The whole list. Sending it says the words were looked at: leaving it out while they change says they weren't. */
    claims: z
      .array(z.object({ word: text(L.claimWord).pipe(z.string().min(1)), proof: text(L.claimProof).transform((v) => v || null).nullable() }).strict())
      .max(L.claims)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, { message: "nothing to change" });
export type OfferChange = z.infer<typeof OfferChangeSchema>;

const newStepId = () => `st_${randomUUID().replace(/-/g, "").slice(0, 8)}`;

/** The lines a claim can hide in. */
const SAID = ["what", "audience", "price"] as const;

/**
 * The offer a change leads to: only the lines it names move. Pure but for a new step's id. A claim
 * keeps who answered it and when while its proof is the same.
 */
export function mergeOffer(was: IdeaOffer | undefined, change: OfferChange, who: { userId: string | null; nowIso: string }): IdeaOffer {
  const next: IdeaOffer = { ...(was ?? {}) };
  if (change.run !== undefined) next.run = change.run;
  for (const key of SAID) if (change[key] !== undefined) next[key] = change[key];
  if (change.yes !== undefined) next.yes = change.yes;
  if (change.then !== undefined) next.then = change.then?.length ? stepsOf(was?.then ?? [], change.then) : null;
  if (change.claims !== undefined) {
    next.claims = change.claims?.length ? claimsOf(was?.claims ?? [], change.claims, who) : null;
    next.unchecked = false;
  } else if (SAID.some((key) => (next[key] ?? null) !== (was?.[key] ?? null) && next[key])) {
    next.unchecked = true;
  }
  return next;
}

/** An id is kept only for a step this idea has, and only once, so nobody can name another idea's. */
function stepsOf(was: readonly OfferStep[], asked: NonNullable<OfferChange["then"]>): OfferStep[] {
  const free = new Set(was.map((s) => s.id));
  return asked.map((s) => ({ id: s.id && free.delete(s.id) ? s.id : newStepId(), label: s.label }));
}

const claimKey = (word: string) => word.toLowerCase();

function claimsOf(was: readonly OfferClaim[], asked: NonNullable<OfferChange["claims"]>, who: { userId: string | null; nowIso: string }): OfferClaim[] {
  const before = new Map(was.map((c) => [claimKey(c.word), c]));
  const out = new Map<string, OfferClaim>();
  for (const { word, proof } of asked) {
    const key = claimKey(word);
    if (out.has(key)) continue;
    const old = before.get(key);
    out.set(key, old && old.proof === proof ? { ...old, word } : { word, proof, by: who.userId, at: who.nowIso });
  }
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
 * What the brand's open ideas say they are, an app, a shop or a service, where they agree. An idea
 * that is none of them disagrees with one that is; one that hasn't said, or that is parked or killed,
 * doesn't count.
 */
export function ideasRun(campaigns: ReadonlyArray<Pick<Campaign, "idea">>): ProfileRun | undefined {
  const said = new Set<ProfileRun | null>();
  for (const c of campaigns) {
    if (c.idea?.status === "parked" || c.idea?.status === "killed") continue;
    const run = offerOf(c)?.run;
    if (run !== undefined) said.add(run);
  }
  return said.size === 1 ? ([...said][0] ?? undefined) : undefined;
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
