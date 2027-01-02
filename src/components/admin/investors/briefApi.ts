import type { BriefState } from "@/lib/raise/brief/brief";
import { amountsIn, currencyIn, DOLLARS } from "@/lib/raise/brief/cheques";
import type { BriefStart } from "@/lib/raise/brief/prefill";
import type { FirmLine, InvestorFirms } from "@/lib/raise/brief/read";
import { BRIEF_NEEDS, notOffered, type BriefNeed } from "@/lib/raise/brief/words";
import type { FindChoice } from "@/lib/raise/find/find";
import { RAISE_CURRENCIES } from "@/lib/raise/pipeline/presets";
import { BRIEF_LIMITS, type BriefRound, type BriefStage, type RaiseBriefAnswers, type SectorKey } from "@/lib/types/raiseBrief";
import { api } from "../connect/api";

/**
 * The calls behind Find investors' own page (RAISE_BRIEF_ENABLED) and the pure helpers its form uses.
 * Every word is in src/lib/raise/brief/words.ts.
 */

export type { BriefStart, BriefState, FirmLine, InvestorFirms };
type Failed = { error?: string };

const BRIEF = "/api/admin/raise/investors/brief";
export const loadBrief = () => api<BriefState & Failed>(BRIEF, { cache: "no-store" });
export const saveBrief = (answers: RaiseBriefAnswers) => api<{ saved?: RaiseBriefAnswers } & Failed>(BRIEF, { method: "PUT", body: JSON.stringify(answers) });
export const loadFirms = () => api<InvestorFirms & Failed>("/api/admin/raise/investors/firms", { cache: "no-store" });

/** The answers as the form holds them: `amount` as it is typed, and `country` "" until one is picked. */
export interface BriefDraft {
  round: BriefRound | null;
  amount: string;
  currency: string;
  sectors: readonly SectorKey[];
  country: string;
  stage: BriefStage | null;
}

/** "250,000": how the form shows an amount it has read. */
export const figure = (n: number) => n.toLocaleString("en-GB");

/** What the form opens with: what the brand saved, or what YouGrow knows of it already. */
export function draftOf(saved: RaiseBriefAnswers | null, start: BriefStart | null): BriefDraft {
  if (saved) return { ...saved, amount: figure(saved.amount) };
  return { round: start?.round ?? null, amount: "", currency: start?.currency ?? "GBP", sectors: start?.sectors ?? [], country: start?.country ?? "", stage: start?.stage ?? null };
}

const isOffered = (c: string): boolean => (RAISE_CURRENCIES as readonly string[]).includes(c);

type Typed = Pick<BriefDraft, "amount" | "currency">;
/** The currency an amount was typed in, else the one picked. A bare "$" is the dollar picked already: "$500,000" is no US amount in Australia. */
function currencyOf({ amount, currency }: Typed): string {
  const named = currencyIn(amount);
  return !named || (named === "USD" && DOLLARS.has(currency) && !/us/i.test(amount)) ? currency : named;
}

/**
 * The amount someone typed, "250,000", "£250k" or "1.5m USD", and its currency. Null when it isn't one
 * whole amount, is too small or too big, or is in a currency nobody can pick here.
 */
export function amountOf(d: Typed): { amount: number; currency: string } | null {
  const [amount, ...more] = amountsIn(d.amount);
  const currency = currencyOf(d);
  if (amount === undefined || more.length || !Number.isInteger(amount) || amount < BRIEF_LIMITS.amountMin || amount > BRIEF_LIMITS.amountMax) return null;
  return currency === d.currency || isOffered(currency) ? { amount, currency } : null;
}

/** What an answer still needs, in words. */
export function needWords(q: BriefNeed, d: BriefDraft): string {
  const currency = currencyOf(d);
  return q === "amount" && currency !== d.currency && !isOffered(currency) ? notOffered(currency) : BRIEF_NEEDS[q];
}

/** The answers still missing, in the order the form asks them. */
export function needsOf(d: BriefDraft): BriefNeed[] {
  const given: Record<BriefNeed, boolean> = { round: !!d.round, amount: !!amountOf(d), sectors: d.sectors.length > 0, country: !!d.country, stage: !!d.stage };
  return (Object.keys(BRIEF_NEEDS) as BriefNeed[]).filter((k) => !given[k]);
}

/** The answers to save, or null while one is missing. A currency typed with the amount is the one meant. */
export function answersOf(d: BriefDraft): RaiseBriefAnswers | null {
  const typed = amountOf(d);
  if (!d.round || !typed || !d.sectors.length || !d.country || !d.stage) return null;
  return { round: d.round, ...typed, sectors: [...d.sectors], country: d.country, stage: d.stage };
}

/** The currencies to pick from, with the one the answers have already. */
export const currenciesFor = (now: string): string[] => (isOffered(now) ? [...RAISE_CURRENCIES] : [...RAISE_CURRENCIES, now]);

/** A country's name, from the list the form picks from, or the browser's own while that didn't load. */
export function countryIn(countries: readonly FindChoice[], code: string): string {
  return countries.find((c) => c.value === code)?.label ?? new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
}
