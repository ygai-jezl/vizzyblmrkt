import { quoteKey } from "@/lib/agents/grounding";
import type { ProfileRun } from "@/lib/types/businessProfile";
import { OFFER_LIMITS, type IdeaOffer, type StepCounts } from "@/lib/types/campaign";
import { claimsSaid } from "./claimWords";
import type { OfferDraft } from "./draftOffer";
import type { OfferChange } from "./offer";
import { oneLine, startWords } from "./offerWords";
import { saysAnything, stillSaid, wordsKey } from "./wordsKey";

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
  /** Left out until somebody picks one. Null is None of these, an answer like the others. */
  run?: ProfileRun | null;
  what: string;
  audience: string;
  price: string;
  yesCount: string;
  yesWords: string;
  /** `counts` is what a step counts, null once cleared, and `isYes` the one somebody picked as the yes (IDEA_SIGNALS_ENABLED). */
  then: Array<{ id?: string; label: string; counts?: StepCounts | null; isYes?: true }>;
  claims: ClaimForm[];
  /** The words as they were when Vizzy last looked for claims in them (wordsKey). Null: nobody has. */
  looked: string | null;
}

export const EMPTY_FORM: OfferForm = { what: "", audience: "", price: "", yesCount: "", yesWords: "", then: [], claims: [], looked: null };

export function formOf(offer: IdeaOffer | null | undefined): OfferForm {
  if (!offer) return EMPTY_FORM;
  return {
    ...(offer.run !== undefined ? { run: offer.run } : {}),
    what: offer.what ?? "",
    audience: offer.audience ?? "",
    price: offer.price ?? "",
    yesCount: offer.yes ? String(offer.yes.count) : "",
    yesWords: offer.yes?.words ?? "",
    then: (offer.then ?? []).map(({ id, label, counts }) => ({ id, label, ...(counts ? { counts } : {}), ...(id === offer.yes?.step ? { isYes: true as const } : {}) })),
    claims: (offer.claims ?? []).map((c) => ({ word: c.word, has: c.proof !== null, proof: c.proof ?? "" })),
    looked: offer.looked ?? null,
  };
}

/** A whole number, with its thousands marked as anyone would: 1200, 1,200, 1.200 or 1 200. */
const WHOLE = /^(?:\d+|\d{1,3}(?:[.,'’\s]\d{3})+)$/;

/** The number typed under A yes is, or null when it isn't one we can keep. */
export function yesCountOf(form: Pick<OfferForm, "yesCount">): number | null {
  const typed = form.yesCount.trim();
  if (!WHOLE.test(typed)) return null;
  const n = Number(typed.replace(/\D/g, ""));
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
  return [...claims, ...fresh];
}

/** What Vizzy read, put into the form. A line it found nothing for keeps what was typed there. */
export function withDraft(form: OfferForm, draft: OfferDraft, name: string): OfferForm {
  // What somebody picked stays, None of these too, and the steps to start with are that one's.
  const run = form.run !== undefined ? form.run : (draft.run ?? undefined);
  const steps = form.run !== undefined ? startWords(form.run).steps : draft.then;
  const next: OfferForm = {
    ...(run !== undefined ? { run } : {}),
    what: draft.what ?? form.what,
    audience: draft.audience ?? form.audience,
    price: draft.price ?? form.price,
    yesCount: draft.yes ? String(draft.yes.count) : form.yesCount,
    yesWords: draft.yes?.words ?? form.yesWords,
    then: form.then.some((s) => s.label.trim()) ? form.then : steps.map((label) => ({ label })),
    claims: withClaims(form.claims, draft.claims),
    looked: null,
  };
  // It read the sentence, so its own lines are looked at; a line typed by hand beside them isn't.
  const all = next.what === (draft.what ?? "") && next.audience === (draft.audience ?? "") && next.price === (draft.price ?? "");
  return { ...next, looked: all ? wordsKey(next, name) : null };
}

export function inName(word: string, name: string): boolean {
  return claimsSaid(name, [word]).length > 0;
}

const line = (typed: string): string | null => oneLine(typed) || null;

/** Every line as a save would keep it. */
function linesOf(form: OfferForm) {
  const count = yesCountOf(form);
  const then = form.then.flatMap((s) => (oneLine(s.label) ? [{ ...(s.id ? { id: s.id } : {}), label: oneLine(s.label), ...(s.counts ? { counts: s.counts } : {}), ...(s.isYes ? { isYes: true as const } : {}) }] : []));
  return {
    what: line(form.what),
    audience: line(form.audience),
    price: line(form.price),
    yes: count === null ? null : { count, words: line(form.yesWords) ?? "people" },
    then: then.length ? then : null,
  };
}

type FormSteps = ReturnType<typeof linesOf>["then"];

/** The steps to save. What one counts, and which is the yes, go only when they moved, so a page that shows neither never clears them. */
function stepsToSave(now: FormSteps, before: FormSteps): OfferChange["then"] {
  const were = new Map((before ?? []).map((s) => [s.id, s]));
  return (
    now?.map(({ id, label, counts, isYes }) => {
      const was = id ? were.get(id) : undefined;
      return { ...(id ? { id } : {}), label, ...(same(counts, was?.counts) ? {} : { counts: counts ?? null }), ...(isYes && !was?.isYes ? { isYes } : {}) };
    }) ?? null
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The change to save: only what differs from the lines as they were opened (`was`), so a colleague's
 * change to another line stays. An answer about proof goes with it, apart from a word that was only
 * found, so it never replaces an answer a colleague gave meanwhile. `looked` goes too when Vizzy has
 * looked at these words, else the idea says that nobody has. A yes with no number keeps the one there was.
 */
export function changeOf(form: OfferForm, name: string, was?: IdeaOffer | null): OfferChange {
  const now = linesOf(form);
  const before = linesOf(formOf(was));
  const change: OfferChange = {};
  for (const key of ["what", "audience", "price", "yes", "then"] as const) {
    if (key === "yes" && yesNeedsNumber(form)) continue;
    if (!same(now[key], before[key])) Object.assign(change, { [key]: key === "then" ? stepsToSave(now.then, before.then) : now[key] });
  }

  const proofOf = (c: ClaimForm) => (c.has ? line(c.proof) : null);
  const answered = new Map((was?.claims ?? []).map((c) => [quoteKey(c.word), c.proof]));
  const listed = new Set(form.claims.map((c) => quoteKey(c.word)));
  const off = (was?.claims ?? []).filter((c) => !listed.has(quoteKey(c.word))).map(({ word, proof }) => ({ word, proof }));
  // More claims than there is room for: some would go unasked, so nobody can say these words were looked at.
  const room = form.claims.length <= OFFER_LIMITS.claims;
  const looked = room && saysAnything(form) && form.looked === wordsKey(form, name) && (off.length > 0 || form.looked !== (was?.looked ?? null));

  const claims: NonNullable<OfferChange["claims"]> = [];
  const found: string[] = [];
  for (const c of form.claims) {
    const [before, proof] = [answered.get(quoteKey(c.word)), proofOf(c)];
    if (before === undefined && proof === null) found.push(c.word);
    else if (before !== proof) claims.push({ word: c.word, proof });
    // On the list already, but a colleague may have taken it off since: looked at has to mean it is there.
    else if (looked && stillSaid(c.word, form, name)) found.push(c.word);
  }
  if (claims.length) change.claims = claims.slice(0, OFFER_LIMITS.claims);
  if (found.length) change.claimsFound = found.slice(0, OFFER_LIMITS.claims);
  if (off.length) change.claimsOff = off;
  if (looked && form.looked) change.looked = form.looked;

  if (form.run !== undefined && form.run !== was?.run) change.run = form.run;
  return change;
}

/** Whether a change holds anything to save. */
export function saysSomething(change: OfferChange): boolean {
  return Object.keys(change).length > 0;
}
