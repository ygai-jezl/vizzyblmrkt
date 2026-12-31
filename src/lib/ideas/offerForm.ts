import { quoteIn, quoteKey } from "@/lib/agents/grounding";
import type { ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type IdeaOffer } from "@/lib/types/campaign";
import type { OfferDraft } from "./draftOffer";
import type { OfferChange } from "./offer";
import { oneLine } from "./offerWords";

/**
 * An idea's five lines while someone types them (IDEA_OFFER_ENABLED, Work task 87), on New idea and on
 * the card. Pure and client safe. Nothing here stops a save: a line half filled in is left out, and the
 * screen says so.
 */

export interface ClaimForm {
  word: string;
  /** They say they can prove it. With no proof typed the word still stays out. */
  has: boolean;
  proof: string;
}

export interface OfferForm {
  run: ProfileRun | null;
  what: string;
  audience: string;
  price: string;
  yesCount: string;
  yesWords: string;
  then: Array<{ id?: string; label: string }>;
  claims: ClaimForm[];
  /** The words as they were when Vizzy last looked for claims in them (wordsKey). Null: nobody has. */
  looked: string | null;
}

export const EMPTY_FORM: OfferForm = { run: null, what: "", audience: "", price: "", yesCount: "", yesWords: "", then: [], claims: [], looked: null };

/** The words a claim can hide in, the idea's name included, however they are spaced or punctuated. */
export function wordsKey(form: Pick<OfferForm, "what" | "audience" | "price">, name: string): string {
  return [name, form.what, form.audience, form.price].map(quoteKey).join("|");
}

/** Whether any line says something, so there is something to look at. */
export function saysAnything(form: Pick<OfferForm, "what" | "audience" | "price">): boolean {
  return [form.what, form.audience, form.price].some((l) => l.trim());
}

export function formOf(offer: IdeaOffer | null | undefined, name: string): OfferForm {
  if (!offer) return EMPTY_FORM;
  const form: OfferForm = {
    run: offer.run ?? null,
    what: offer.what ?? "",
    audience: offer.audience ?? "",
    price: offer.price ?? "",
    yesCount: offer.yes ? String(offer.yes.count) : "",
    yesWords: offer.yes?.words ?? "",
    then: (offer.then ?? []).map(({ id, label }) => ({ id, label })),
    claims: (offer.claims ?? []).map((c) => ({ word: c.word, has: c.proof !== null, proof: c.proof ?? "" })),
    looked: null,
  };
  return { ...form, looked: offer.unchecked === false ? wordsKey(form, name) : null };
}

/** The number typed under A yes is, or null when it isn't one we can keep. "1,200" is 1200. */
export function yesCountOf(form: Pick<OfferForm, "yesCount">): number | null {
  const typed = form.yesCount.trim();
  if (!/^\d[\d,\s]*$/.test(typed)) return null;
  const n = Number(typed.replace(/[,\s]/g, ""));
  return n >= 1 && n <= OFFER_LIMITS.yesCount ? n : null;
}

/** Something is typed under A yes is that can't be kept without a number. */
export function yesNeedsNumber(form: Pick<OfferForm, "yesCount" | "yesWords">): boolean {
  return (!!form.yesCount.trim() || !!form.yesWords.trim()) && yesCountOf(form) === null;
}

/** Words that need proof, beside the ones already answered. An answer is never lost, and a new word starts with none. */
export function withClaims(claims: readonly ClaimForm[], found: readonly string[]): ClaimForm[] {
  const known = new Set(claims.map((c) => quoteKey(c.word)));
  const fresh = found.filter((w) => !known.has(quoteKey(w))).map((word) => ({ word, has: false, proof: "" }));
  return [...claims, ...fresh].slice(0, OFFER_LIMITS.claims);
}

/** What Vizzy read, put into the form. A line it found nothing for keeps what was typed there. */
export function withDraft(form: OfferForm, draft: OfferDraft, name: string): OfferForm {
  const next: OfferForm = {
    run: draft.run ?? form.run,
    what: draft.what ?? form.what,
    audience: draft.audience ?? form.audience,
    price: draft.price ?? form.price,
    yesCount: draft.yes ? String(draft.yes.count) : form.yesCount,
    yesWords: draft.yes?.words ?? form.yesWords,
    then: form.then.some((s) => s.label.trim()) ? form.then : draft.then.map((label) => ({ label })),
    claims: withClaims(form.claims, draft.claims),
    looked: null,
  };
  // It read the sentence, so its own lines are looked at; a line typed by hand beside them isn't.
  const all = next.what === (draft.what ?? "") && next.audience === (draft.audience ?? "") && next.price === (draft.price ?? "");
  return { ...next, looked: all ? wordsKey(next, name) : null };
}

/** Whether a word is still in the lines or the name. One that isn't can be taken off the list. */
export function stillSaid(word: string, form: Pick<OfferForm, "what" | "audience" | "price">, name: string): boolean {
  return quoteIn([name, form.what, form.audience, form.price], word, 1);
}

export function inName(word: string, name: string): boolean {
  return quoteIn([name], word, 1);
}

const line = (typed: string): string | null => oneLine(typed) || null;

/** The change to save. `claims` goes with it only once somebody has looked at these words, else the idea says nobody has. */
export function changeOf(form: OfferForm, name: string): OfferChange {
  const count = yesCountOf(form);
  const then = form.then.flatMap((s) => (oneLine(s.label) ? [{ ...(s.id ? { id: s.id } : {}), label: oneLine(s.label) }] : []));
  return {
    run: form.run,
    what: line(form.what),
    audience: line(form.audience),
    price: line(form.price),
    yes: count === null ? null : { count, words: line(form.yesWords) ?? "people" },
    then: then.length ? then : null,
    ...(form.looked === wordsKey(form, name) || !saysAnything(form)
      ? { claims: form.claims.map((c) => ({ word: c.word, proof: c.has ? line(c.proof) : null })) }
      : {}),
  };
}
