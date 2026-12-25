import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { readFieldList } from "@/lib/audience/fieldList";
import { agentCompany } from "@/lib/audience/agentCompanies";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { countMade } from "@/lib/loops/count";
import { keptMade } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import { introPromptBlock, introScopeOf } from "@/lib/loops/introRules";
import { forTenant, getTenantById, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Contact } from "@/lib/types/contact";
import type { Tenant } from "@/lib/types/tenant";
import { canUseRaiseKit, overLimit } from "@/lib/raise/docs/adminApi";
import { isRaiseMoreCurrenciesEnabled } from "@/lib/raise/docs/flags";
import { readRaiseDoc } from "@/lib/raise/docs/store";
import { renderText } from "@/lib/raise/docs/text";
import { RAISE_DOC_ID, type RaiseDoc } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { termsIn } from "@/lib/raise/updates/checks";
import { canBeTheirFirm } from "./theirFirm";
import { LINKEDIN_NOTE_MAX, linkedInProfileUrl } from "./links";
import { isIntroLearningOn, isRaiseIntroKeepEnabled, isRaiseMessageHistoryEnabled } from "./flags";
import { keepOffered, newDraftId } from "./kept";
import { PRIVACY_LINE, typedAtFirm } from "./words";

/**
 * An intro to one investor (RAISE_REASONS_ENABLED, decisions 2 to 4): one model call (prompt
 * raise.intro_draft, counted under raise_intro and as a deck draft's credits) writes a subject and a
 * body for email, or a LinkedIn connection note, from facts only: the brand's name, the deck's own
 * numbers as shown, and the investor's first name, firm, Route in and the fund fields Vizzy may read.
 * Code checks the answer: a figure that isn't in those facts, words about terms, dashes or AI tells
 * fall back to a short plain draft. The privacy line is added by code. YouGrow never sends it: the
 * admin opens it in Gmail or their mail app, or copies it. LinkedIn only people are never emailed.
 */

export const INTRO_PROMPT = { id: "raise.intro_draft", version: 2 } as const;
export const INTRO_LIMIT: RateLimitConfig = { prefix: "raise_intro", burstLimit: 6, hourlyLimit: 60 };
export const INTRO_TIMEOUT_MS = 30_000;
const L = { subject: 120, body: 1400, firm: 80, fund: 8, fundLine: 160, numbers: 4 } as const;

export type ApiResult = { status: number; body: unknown };

const IntroBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    docId: z.string().regex(RAISE_DOC_ID).optional(),
    channel: z.enum(["email", "linkedin"]),
    privacy: z.boolean().default(true),
  })
  .strict();

export interface IntroDeps {
  db?: FirestoreLike;
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  generate?: typeof generateJsonWithSchema;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  /** The fund's fields Vizzy may read (tests pass their own). */
  fund?: (ctx: TenantContext, companyId: string) => Promise<string[]>;
  /** The kept draft's id (tests pass their own, to pick the holdback's arm). */
  newId?: () => string;
}

export interface IntroFacts {
  brand: string;
  firstName: string;
  firm: string;
  routeIn: string;
  fund: string[];
  deckTitle: string;
  cover: string;
  numbers: string[];
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** A deck's numbers as shown on its slides, each with what it counts: the only figures an intro may use. */
export function deckNumbers(doc: Pick<RaiseDoc, "current">): string[] {
  const out: string[] = [];
  for (const s of doc.current.slides) {
    for (const b of s.blocks) {
      if (b.value === null || !b.display || b.none) continue;
      out.push(`${b.name}: ${b.display}${b.periodWords ? ` (${b.periodWords})` : ""}`);
      if (out.length >= L.numbers) return out;
    }
  }
  return out;
}

/** The fund's readable fields as "Label: value" lines, through Vizzy's company read (its toggles and scrubbing). */
async function fundLines(ctx: TenantContext, companyId: string, db?: FirestoreLike): Promise<string[]> {
  const r = await agentCompany(ctx, { companyId }, db).catch(() => null);
  const body = r?.status === 200 ? (r.body as { fields?: Array<{ label?: unknown; value?: unknown }> }) : null;
  const words = (v: unknown): string => (Array.isArray(v) ? v.map(words).filter(Boolean).join(", ") : typeof v === "string" || typeof v === "number" ? String(v) : v && typeof v === "object" && "label" in v ? str((v as { label: unknown }).label) : "");
  return (body?.fields ?? [])
    .map((f) => ({ label: str(f.label), value: words(f.value) }))
    .filter((f) => f.label && f.value)
    .slice(0, L.fund)
    .map((f) => clip(`${f.label}: ${f.value}`, L.fundLine));
}

/** The fund's lines for someone linked to this company, or none when their Firm names another: they'd be about the firm they left. */
async function theirFund(ctx: TenantContext, companyId: string, firm: string, deps: IntroDeps): Promise<string[]> {
  const company = await forTenant(ctx, deps.db).companies.getById(companyId);
  if (company && !canBeTheirFirm(firm, company)) return [];
  return deps.fund ? deps.fund(ctx, companyId) : fundLines(ctx, companyId, deps.db);
}

/** The plain draft when the model can't write one, or its answer fails a check: facts only. */
export function plainIntro(f: IntroFacts, channel: "email" | "linkedin"): { subject: string; body: string } {
  const hi = f.firstName ? `Hi ${f.firstName},` : "Hi,";
  const what = f.cover ? `I'm building ${f.brand}: ${f.cover.replace(/[.!?]+$/, "")}.` : `I'm building ${f.brand}.`;
  if (f.routeIn) {
    return { subject: `Could you introduce me to ${f.firm || "them"}?`, body: `Hi,\n\n${what} Would you be happy to introduce me to ${f.firstName || "them"}${f.firm ? ` at ${f.firm}` : ""}? I can send a short note you could forward.` };
  }
  const ask = channel === "linkedin" ? "Could I send you our deck?" : "Could I send you our deck, or find 20 minutes for a call?";
  return { subject: `${f.brand}${f.firm ? ` and ${f.firm}` : ""}`.slice(0, L.subject), body: `${hi}\n\n${what} ${ask}` };
}

/** Month names, but May only with a capital, so "30 may sign" is no date. Matched without case. */
const MONTH_NAMES = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
/** Dates are never figures: "26 Nov", "Nov 26", "26 May", "2026-11-26", "26/11/2026" (a d/d date only with its year). */
const DATES = new RegExp(`\\b${DAY}\\s+(?:${MONTH_NAMES})\\b|\\b(?:${MONTH_NAMES})\\.?\\s+${DAY}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/(?:\\d{4}|\\d{2})\\b`, "gi");
const MAY_DATES = new RegExp(`\\b${DAY}\\s+May\\b|\\bMay\\s+${DAY}\\b`, "g");
/** The length of the call an intro asks for ("20 minutes for a call", "a 15 minute call"), and no other minutes. */
const CALL_LENGTH = /\b\d{1,3}[\s-]*(?:minutes?|mins?)\s+(?:(?:for|on)\s+(?:a|an)\s+(?:quick\s+|short\s+)?|to\s+)?(?:call|chat|meeting|talk|meet)\b/gi;
/** "2 million", "£1.2 billion": one figure. */
const SCALED = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?\s+(?:thousand|million|billion)\b/gi;
/** "92 percent": the same as 92%. */
const PERCENT_WORD = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?\s+per\s?cent\b/gi;
/** "£14.2k", "1.5m", "£2bn", "3x": one figure, never a "£14" or "1" from inside it. */
const SUFFIXED = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:bn|[kKmMbBxX])(?![\p{L}\p{N}_])/gu;
/** Any other figure: digits with commas, a decimal part, a currency sign or a percent, not inside a word (Q3, B2B, 1st). */
const NUMBER = /(?<![\p{L}\p{N}_])[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?%?(?![\p{L}\p{N}_])/gu;
/** A year reads as one after in, since, by, from, until, of or a month, or before a month: "in 2024", "Nov 2026". Elsewhere "2000 clinics" is a figure. */
const YEAR_WORD_BEFORE = /\b(?:in|since|by|from|until|of)\s+$/i;
const YEAR_MONTH_BEFORE = new RegExp(`(?:\\b(?:${MONTH_NAMES})\\.?\\s+$)`, "i");
const YEAR_MONTH_AFTER = new RegExp(`^\\s+(?:${MONTH_NAMES})\\b`, "i");
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const CURRENCY = /^[£$€]/;

/**
 * With more currencies on (RAISE_MORE_CURRENCIES_ENABLED), a figure carries its currency: £, $, €,
 * ₹, C$, A$, NZ$, S$ (or US$, CA$, AU$) or a code before it, and lakh and crore scale it. Each key
 * names the currency by its code ("CAD:14200"), so "C$14,200" and "CAD 14,200" are one figure and
 * never the same as "£14,200". Off, the patterns above, as before.
 */
const MORE_SIGN = "(?:(?:US|CA|AU|NZ|[CAS])\\$|[£$€₹]|(?:USD|GBP|EUR|CAD|AUD|NZD|INR|SGD)\\s?)";
const MORE_SCALED = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?\\s+(?:thousand|million|billion|lakhs?|crores?)\\b`, "giu");
const MORE_PERCENT_WORD = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?\\s+per\\s?cent\\b`, "giu");
const MORE_SUFFIXED = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?(?:bn|[kKmMbBxX])(?![\\p{L}\\p{N}_])`, "giu");
const MORE_NUMBER = new RegExp(`(?<![\\p{L}\\p{N}_])${MORE_SIGN}?\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?%?(?![\\p{L}\\p{N}_])`, "giu");
const MORE_SCALE: Record<string, number> = { ...SCALE, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const MORE_CODE: Record<string, string> = { "£": "GBP", $: "USD", "us$": "USD", "€": "EUR", "₹": "INR", "c$": "CAD", "ca$": "CAD", "a$": "AUD", "au$": "AUD", "nz$": "NZD", "s$": "SGD" };
const MORE_CURRENCY = /^[A-Z]{3}:/;

/** A figure as a key by its value and currency code: "C$14.2k" and "CAD 14,200" are both "CAD:14200". */
function moreKey(raw: string): string {
  const s = raw.toLowerCase().replace(/[\s,]/g, "");
  const m = /^(us\$|ca\$|au\$|nz\$|[cas]\$|[£$€₹]|usd|gbp|eur|cad|aud|nzd|inr|sgd)?(\d+(?:\.\d+)?)(%|percent|x|k|thousand|m|million|bn|b|billion|lakhs?|crores?)?$/.exec(s);
  if (!m) return s;
  const [, sign, digits, unit] = m;
  const cur = sign ? `${MORE_CODE[sign] ?? sign.toUpperCase()}:` : "";
  const value = Number(digits);
  if (unit === "%" || unit === "percent") return `${cur}${value}%`;
  if (unit === "x") return `${value}x`;
  return `${cur}${unit ? Math.round(value * MORE_SCALE[unit]! * 100) / 100 : value}`;
}

/** A figure as a key by its value: "£14.2k", "£14,200" and "£14.2 thousand" are all "£14200"; "92 percent" is "92%"; "3X" is "3x". */
function figureKey(raw: string): string {
  const s = raw.toLowerCase().replace(/[\s,]/g, "");
  const m = /^([£$€]?)(\d+(?:\.\d+)?)(%|percent|x|k|thousand|m|million|bn|b|billion)?$/.exec(s);
  if (!m) return s;
  const [, cur, digits, unit] = m;
  const value = Number(digits);
  if (unit === "%" || unit === "percent") return `${cur}${value}%`;
  if (unit === "x") return `${value}x`;
  return `${cur}${unit ? Math.round(value * SCALE[unit]! * 100) / 100 : value}`;
}

function isYear(raw: string, before: string, after: string): boolean {
  if (!/^\d{4}$/.test(raw) || Number(raw) < 1900 || Number(raw) > 2100) return false;
  // May only with a capital: "may" next to a number is the verb.
  return YEAR_WORD_BEFORE.test(before) || YEAR_MONTH_BEFORE.test(before) || /\bMay\s+$/.test(before) || YEAR_MONTH_AFTER.test(after) || /^\s+May\b/.test(after);
}

/**
 * The figures in some words, each as a key by its value ("4310", "£14200", "£1500000", "92%",
 * "3x"; with more currencies on, "GBP:14200"). Dates, a year where it reads as one and the length
 * of a call are left out; a suffixed or scaled figure is one figure, never the digits inside it. Pure.
 */
export function figuresOf(text: string, more = false): string[] {
  let t = text.replace(DATES, (m) => " ".repeat(m.length)).replace(MAY_DATES, (m) => " ".repeat(m.length)).replace(CALL_LENGTH, (m) => " ".repeat(m.length));
  const keyOf = more ? moreKey : figureKey;
  const keys: string[] = [];
  for (const re of more ? [MORE_SCALED, MORE_PERCENT_WORD, MORE_SUFFIXED] : [SCALED, PERCENT_WORD, SUFFIXED]) {
    t = t.replace(re, (m) => {
      keys.push(keyOf(m));
      return " ".repeat(m.length);
    });
  }
  for (const m of t.matchAll(more ? MORE_NUMBER : NUMBER)) {
    const at = m.index ?? 0;
    if (isYear(m[0], t.slice(Math.max(0, at - 20), at), t.slice(at + m[0].length, at + m[0].length + 12))) continue;
    keys.push(keyOf(m[0]));
  }
  return [...new Set(keys)];
}

/**
 * The figures in `text` that aren't exactly one of the facts' figures (one with no currency may
 * match one with). With more currencies on, a figure with a currency matches only the same
 * currency, so "C$14,200" never passes for "£14,200". Pure.
 */
export function madeUpFigures(text: string, facts: readonly string[], more = isRaiseMoreCurrenciesEnabled()): string[] {
  const hasCurrency = more ? MORE_CURRENCY : CURRENCY;
  const allowed = new Set<string>();
  const bare = new Set<string>();
  for (const line of facts) {
    for (const k of figuresOf(line, more)) {
      allowed.add(k);
      bare.add(k.replace(hasCurrency, ""));
    }
  }
  return figuresOf(text, more).filter((k) => !allowed.has(k) && (hasCurrency.test(k) || !bare.has(k)));
}

/**
 * Why a model draft can't be used, or null: a figure that isn't exactly one of the facts' figures
 * (a figure with no currency sign may match one with), words about terms, a dash as punctuation,
 * or an AI tell. Pure.
 */
export function introProblem(d: { subject: string; body: string }, f: IntroFacts): string | null {
  const text = `${d.subject}\n${d.body}`;
  if (madeUpFigures(text, [f.firm, f.routeIn, ...f.fund, ...f.numbers, f.deckTitle, f.cover, f.brand]).length) return "figure";
  if (termsIn({ title: d.subject, intro: d.body, wins: [], hard: [], help: [] }).length) return "terms";
  if (dashesIn(text).length) return "dashes";
  if (aiTellsIn(text).length) return "ai_tells";
  return null;
}

/** A LinkedIn note cut at a sentence so it fits with the privacy line. Pure. */
export function fitNote(body: string, privacy: string | null): string {
  const room = LINKEDIN_NOTE_MAX - (privacy ? privacy.length + 2 : 0);
  if (body.length <= room) return body;
  const sentences = body.match(/[^.!?]+[.!?]+\s*/g) ?? [body];
  let out = "";
  for (const s of sentences) {
    if ((out + s).trim().length > room) break;
    out += s;
  }
  return (out.trim() || body.slice(0, Math.max(0, room - 1)).trim()).slice(0, room);
}

export async function introRequest(ctx: TenantContext, raw: unknown, deps: IntroDeps = {}): Promise<ApiResult> {
  const body = IntroBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  const { personId, docId, channel, privacy } = body.data;
  if (!(await canUseRaiseKit(ctx, deps).catch(() => false))) return { status: 403, body: { error: "not_included" } };
  if (await overLimit(ctx, INTRO_LIMIT, deps)) return { status: 429, body: { error: "rate_limited" } };
  const person = (await forTenant(ctx, deps.db).contacts.getById(personId)) as unknown as Record<string, unknown> | null;
  if (!person) return { status: 404, body: { error: "not_found" } };
  const email = str(person.email).includes("@") ? str(person.email) : null;
  const profile = linkedInProfileUrl(person.linkedin);
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  const values = (person.fields ?? {}) as Record<string, unknown>;
  const text = (preset: "raise.firm" | "raise.route_in") => {
    const f = rf.byPreset[preset];
    return f ? clip(str(values[f.key]), L.firm) : "";
  };
  // A warm intro goes to whoever Route in names, so the investor's own address and profile aren't used.
  const routeIn = text("raise.route_in");
  // LinkedIn only people are never emailed.
  if (!routeIn && channel === "email" && !email) return { status: 409, body: { error: "no_email" } };
  if (!routeIn && channel === "linkedin" && !profile) return { status: 409, body: { error: "no_linkedin" } };
  const doc = docId ? await readRaiseDoc(ctx, docId, deps) : null;
  if (docId && !doc) return { status: 404, body: { error: "deck_not_found" } };

  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const companyId = str(person.companyId);
  const firm = text("raise.firm");
  const fund = companyId ? await theirFund(ctx, companyId, firm, deps).catch(() => []) : [];
  const cover = doc?.current.slides.find((s) => s.section === "cover");
  const facts: IntroFacts = {
    brand: str(tenant?.tenantName) || "our company",
    firstName: clip(str(person.firstName), 40),
    firm,
    routeIn,
    fund,
    deckTitle: doc?.title ?? "",
    cover: cover ? clip(renderText(cover.headline, cover.blocks), 200) : "",
    numbers: doc ? deckNumbers(doc) : [],
  };
  // The privacy line is for an investor who didn't give you their details: never on a note to an introducer.
  const privacyLine = privacy && !routeIn ? PRIVACY_LINE(facts.brand, typedAtFirm(person.addedBy as Contact["addedBy"])) : null;

  let words: { subject: string; body: string } | null = null;
  // What was learned from how the team changed intros on this channel (src/lib/loops/read.ts), read
  // once with the draft's own id, minted here, so about 1 draft in 20 is written without it. With
  // RAISE_INTRO_KEEP_ENABLED the draft is kept on the person's record (./kept.ts) under that id, with
  // the words sent beside it later. With RAISE_MESSAGE_HISTORY_ENABLED a draft in Vizzy's words also
  // keeps this stamp and is counted made, and I sent it counts it kept or edited (./messages.ts):
  // the edits learner (src/lib/loops/learners/edits.ts) learns from those pairs.
  const draftId = (deps.newId ?? newDraftId)();
  const learned = await learnedFor(ctx, "raise_intro", { scope: introScopeOf(channel), outputId: draftId, promptId: INTRO_PROMPT.id }, { now, db: deps.db });
  const prompt = renderPrompt(INTRO_PROMPT.id, {
    brand_name: facts.brand.replace(/"/g, "'"),
    channel_rule:
      channel === "linkedin"
        ? `a LinkedIn connection note: no subject needed (return ""), the body at most ${LINKEDIN_NOTE_MAX - (privacyLine ? privacyLine.length + 2 : 0)} characters, 2 or 3 sentences.`
        : "an email: a subject of at most 8 words, and a body of 3 to 5 short sentences.",
    warm_rule: facts.routeIn ? `Route in names someone who can introduce the founder: write to them instead, asking for the intro, with a short blurb they can forward.` : "",
    first_name: facts.firstName || "(unknown)",
    firm: facts.firm || "(unknown)",
    fund: facts.fund.map((l) => `- ${l}`).join("\n") || "(none)",
    deck_title: facts.deckTitle || "(none)",
    cover: facts.cover || "(none)",
    numbers: facts.numbers.map((l) => `- ${l}`).join("\n") || "(none)",
    // The team's rules for this channel, when learned and not held back (empty otherwise).
    team_style: learned.block.rules ? introPromptBlock(learned.block.rules) : "",
  });
  const answer = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] },
    timeoutMs: INTRO_TIMEOUT_MS,
    temperature: 0.5,
    usage: aiUsage(ctx, "raise_intro", { db: deps.db, tenant }),
  }).catch(() => null);
  const parsed = answer ? (parseFirstJson(answer) as { subject?: unknown; body?: unknown } | null) : null;
  if (parsed && str(parsed.body)) {
    const draft = { subject: clip(str(parsed.subject), L.subject), body: clip(str(parsed.body), L.body) };
    if (!introProblem(draft, facts)) words = draft;
  }
  const out = words ?? plainIntro(facts, channel);
  const bodyText = channel === "linkedin" ? fitNote(out.body, privacyLine) : out.body;
  // AI credits: a draft with the model's words counts once, like a deck draft; the plain one costs nothing.
  if (words) await countAction(ctx, "deck_draft", 1, { db: deps.db, now: () => now });
  const subject = channel === "email" ? out.subject || plainIntro(facts, channel).subject : "";
  // Messages to a person: a draft in Vizzy's words is counted made against its stamp, kept on the draft.
  const stamp = words && isRaiseMessageHistoryEnabled() ? learned.stamp : null;
  if (stamp) await countMade(ctx, "raise_intro", stamp, { db: deps.db, now });
  // Keeping intros: the words offered become the person's draft (never throws).
  const kept = await keepOffered(ctx, personId, { id: draftId, channel, subject, body: bodyText, privacyLine, drafted: Boolean(words), warm: facts.routeIn || null, made: keptMade(stamp) }, { db: deps.db, now: () => now });
  return {
    status: 200,
    body: {
      channel,
      subject,
      body: bodyText,
      privacyLine,
      to: channel === "email" && !facts.routeIn ? email : null,
      profile: channel === "linkedin" && !facts.routeIn ? profile : null,
      warm: facts.routeIn || null,
      drafted: Boolean(words),
      // Keeping intros: the kept draft's id, which the panel's saves name (null: not kept).
      ...(isRaiseIntroKeepEnabled() ? { kept: kept !== null, draftId: kept } : {}),
      // Intro learning: whether this draft in Vizzy's words followed the channel's rules, for the panel's line.
      ...(words && isIntroLearningOn() ? { learned: { scope: introScopeOf(channel), arm: "arm" in learned.stamp ? learned.stamp.arm : "none", rules: learned.block.rules?.rules.length ?? 0 } } : {}),
    },
  };
}
