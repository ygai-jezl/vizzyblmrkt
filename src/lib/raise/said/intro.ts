import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { readFieldList } from "@/lib/audience/fieldList";
import { agentCompany } from "@/lib/audience/agentCompanies";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { introNote } from "@/lib/brandSkills/writers/block";
import { countingTokens, keptForDraft, skillsForPiece } from "@/lib/brandSkills/writers/forPieces";
import { aboutIntro } from "@/lib/brandSkills/writers/piece";
import { NotSkillsSchema, PieceSkillsSchema } from "@/lib/types/brandSkill";
import { countMade } from "@/lib/loops/count";
import { keptMade } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import { introPromptBlock, introScopeOf } from "@/lib/loops/introRules";
import { forTenant, getTenantById, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RAISE_INTRO_KEEP, type Contact } from "@/lib/types/contact";
import type { Tenant } from "@/lib/types/tenant";
import { canUseRaiseKit, overLimit } from "@/lib/raise/docs/adminApi";
import { isRaiseMoreCurrenciesEnabled } from "@/lib/raise/docs/flags";
import { readRaiseDoc } from "@/lib/raise/docs/store";
import { renderText } from "@/lib/raise/docs/text";
import { RAISE_DOC_ID, type RaiseDoc } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { termsIn } from "@/lib/raise/updates/checks";
import { currencyOf, figuresOf } from "./figures";
import { canBeTheirFirm } from "./theirFirm";
import { LINKEDIN_NOTE_MAX, linkedInProfileUrl } from "./links";
import { isFollowUpDraftsEnabled, isIntroLearningOn, isRaiseIntroKeepEnabled, isRaiseMessageHistoryEnabled, isStaleIntrosEnabled } from "./flags";
import { FOLLOW_UP_PROMPT, followUpFacts, followUpFigures, followUpPrompt, followUpRoom, plainFollowUp, stillWaiting } from "./followUp";
import { followUpProblem, followUpWords } from "./followUpChecks";
import { keepOffered, newDraftId } from "./kept";
import { numbersFrom, numbersOn } from "./oldNumbers";
import { FOLLOW_UP_NEWS_MAX, PRIVACY_LINE, typedAtFirm } from "./words";

/**
 * An intro to one investor (RAISE_REASONS_ENABLED, decisions 2 to 4): one model call (prompt
 * raise.intro_draft, counted under raise_intro and as a deck draft's credits) writes a subject and a
 * body for email, or a LinkedIn connection note, from facts only: the brand's name, the deck's own
 * numbers as shown, and the investor's first name, firm, Route in and the fund fields Vizzy may read.
 * Code checks the answer: a figure that isn't in those facts, words about terms, dashes or AI tells
 * fall back to a short plain draft. The privacy line is added by code. YouGrow never sends it: the
 * admin opens it in Gmail or their mail app, or copies it. LinkedIn only people are never emailed.
 *
 * With RAISE_FOLLOWUP_DRAFTS_ENABLED, `followUp: true` writes a follow-up to the messages already sent
 * instead (./followUp.ts): the same gate, facts, checks and price, its own prompt and purpose, and no
 * learned rules, as those are about intros.
 *
 * With BRAND_SKILLS_WRITERS_ENABLED, an intro follows the brand's skills for investors that fit it. A
 * length of time written in the skill counts as the founder's own; everything else is checked as
 * before, and one that fails a check becomes the plain draft, which followed no skill and says which
 * one the refused draft had. Follow-ups follow none.
 */

export const INTRO_PROMPT = { id: "raise.intro_draft", version: 3 } as const;
export const INTRO_LIMIT: RateLimitConfig = { prefix: "raise_intro", burstLimit: 6, hourlyLimit: 60 };
export const INTRO_TIMEOUT_MS = 30_000;
const L = { subject: 120, body: 1400, firm: 80, fund: 8, fundLine: 160, numbers: RAISE_INTRO_KEEP.numbers } as const;

export { figuresOf };

export type ApiResult = { status: number; body: unknown };

const IntroBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    docId: z.string().regex(RAISE_DOC_ID).optional(),
    channel: z.enum(["email", "linkedin"]),
    privacy: z.boolean().default(true),
    /** A follow-up to messages already sent (RAISE_FOLLOWUP_DRAFTS_ENABLED), with what the admin typed as new. */
    followUp: z.literal(true).optional(),
    news: z.string().max(FOLLOW_UP_NEWS_MAX).optional(),
    /** Skills someone said aren't for this intro (BRAND_SKILLS_WRITERS_ENABLED). */
    notSkills: NotSkillsSchema,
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

/** A deck's first numbers as shown on its slides, each with what it counts: the only figures an intro may use. */
export function deckNumbers(doc: Pick<RaiseDoc, "current">): string[] {
  return numbersOn(doc)
    .slice(0, L.numbers)
    .map((b) => `${b.name}: ${b.display}${b.periodWords ? ` (${b.periodWords})` : ""}`);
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

/**
 * The figures in `text` that aren't exactly one of the facts' figures (one with no currency may
 * match one with). With more currencies on, a figure with a currency matches only the same
 * currency, so "C$14,200" never passes for "£14,200". Pure.
 */
export function madeUpFigures(text: string, facts: readonly string[], more = isRaiseMoreCurrenciesEnabled()): string[] {
  const hasCurrency = currencyOf(more);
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
 * or an AI tell. `more`: other lines its figures may come from. `skills`: the brand's skills it was
 * written with, whose lengths of time it may use. Pure.
 */
export function introProblem(d: { subject: string; body: string }, f: IntroFacts, more: readonly string[] = [], skills = ""): "figure" | "terms" | "dashes" | "ai_tells" | null {
  const text = `${d.subject}\n${d.body}`;
  if (madeUpFigures(skills ? withoutTheirTimes(text, skills) : text, [f.firm, f.routeIn, ...f.fund, ...f.numbers, f.deckTitle, f.cover, f.brand, ...more]).length) return "figure";
  if (termsIn({ title: d.subject, intro: d.body, wins: [], hard: [], help: [] }).length) return "terms";
  if (dashesIn(text).length) return "dashes";
  if (aiTellsIn(text).length) return "ai_tells";
  return null;
}

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = `\\d{1,3}|${NUMBER_WORDS.join("|")}`;
/** A length of time, or two: "6 weeks", "a 6-week trial", "six weeks", "4 to 6 weeks". */
const LENGTH_OF_TIME = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])(?:(${COUNT})\\s*(?:to|or|-)\\s*)?(${COUNT})[\\s-]+(min(?:ute)?|hour|day|week|month|year)s?(?![\\p{L}\\p{N}])`, "giu");
const lengthsIn = (m: RegExpMatchArray): string[] =>
  [m[1], m[2]].flatMap((n) => (n ? [`${NUMBER_WORDS.indexOf(n.toLowerCase()) + 1 || Number(n)} ${m[3]!.toLowerCase().replace(/^min$/, "minute")}`] : []));

/**
 * The draft without the lengths of time a skill has too, for the figure check: "offer 6 weeks of
 * updates" is the founder's to say. Nothing else in a skill counts as a figure of theirs, since an
 * amount, a percentage or a count there may be a worked example, an old number, or what never to say. Pure.
 */
function withoutTheirTimes(text: string, skills: string): string {
  const theirs = new Set([...skills.matchAll(LENGTH_OF_TIME)].flatMap(lengthsIn));
  return text.replace(LENGTH_OF_TIME, (...m) => (lengthsIn(m as unknown as RegExpMatchArray).every((l) => theirs.has(l)) ? " " : (m[0] as string)));
}

/** A LinkedIn note cut at a sentence so it fits with the privacy line, in a connection note unless `max` says otherwise. Pure. */
export function fitNote(body: string, privacy: string | null, max: number = LINKEDIN_NOTE_MAX): string {
  const room = max - (privacy ? privacy.length + 2 : 0);
  if (body.length <= room) return body;
  // A sentence ends where a space follows, after any closing quote, so "£14.2k" is never cut at its point.
  const sentences = body.match(/[^]+?(?:[.!?]+["'\u201d\u2019)]*(?=\s|$)\s*|$)/g) ?? [body];
  let out = "";
  for (const s of sentences) {
    if ((out + s).trim().length > room) break;
    out += s;
  }
  const cut = body.slice(0, Math.max(0, room));
  return (out.trim() || cut.replace(/\s+\S*$/, "").trim()).slice(0, room);
}

export async function introRequest(ctx: TenantContext, raw: unknown, deps: IntroDeps = {}): Promise<ApiResult> {
  const body = IntroBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  const { personId, docId, channel, privacy, followUp = false, notSkills } = body.data;
  const started = Date.now();
  if (followUp && !isFollowUpDraftsEnabled()) return { status: 404, body: { error: "not_found" } };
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
  // Nothing says whether the messages before went to them or to whoever introduces them.
  if (followUp && routeIn) return { status: 409, body: { error: "follow_up_route" } };
  const stageId = rf.stage ? str(values[rf.stage.field.key]) : "";
  const stage = rf.stage?.options.find((o) => o.optionId === stageId);
  // The panel offers none for someone who passed or whose money is in; a page opened before that asks here.
  if (followUp && (stage?.role === "passed" || stage?.role === "won")) return { status: 409, body: { error: "follow_up_closed" } };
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

  const follow = followUp ? await followUpFacts(ctx, personId, { contact: person as Pick<Contact, "raiseIntro" | "raiseMessages" | "firstName">, doc, news: str(body.data.news).replace(/\s+/g, " "), waiting: stillWaiting(stage, !!stageId), timeZone: tenant?.timeZone }, deps) : null;
  if (followUp && !follow) return { status: 409, body: { error: "nothing_sent" } };

  let words: { subject: string; body: string } | null = null;
  let stopped: string[] = [];
  // What was learned from how the team changed intros on this channel (src/lib/loops/read.ts), read
  // once with the draft's own id, minted here, so about 1 draft in 20 is written without it. With
  // RAISE_INTRO_KEEP_ENABLED the draft is kept on the person's record (./kept.ts) under that id, with
  // the words sent beside it later. With RAISE_MESSAGE_HISTORY_ENABLED a draft in Vizzy's words also
  // keeps this stamp and is counted made, and I sent it counts it kept or edited (./messages.ts):
  // the edits learner (src/lib/loops/learners/edits.ts) learns from those pairs.
  const draftId = (deps.newId ?? newDraftId)();
  // A follow-up follows none of it and teaches none of it.
  const [learned, skills] = follow
    ? [null, null]
    : await Promise.all([
        learnedFor(ctx, "raise_intro", { scope: introScopeOf(channel), outputId: draftId, promptId: INTRO_PROMPT.id }, { now, db: deps.db }),
        // How the founder writes to investors, in their own words (BRAND_SKILLS_WRITERS_ENABLED). Never throws.
        skillsForPiece(ctx, { job: "investors", about: aboutIntro({ channel, viaSomeone: !!facts.routeIn, firm: facts.firm, fund: facts.fund, deck: facts.deckTitle }), not: notSkills }, { db: deps.db }),
      ]);
  const noteRoom = LINKEDIN_NOTE_MAX - (privacyLine ? privacyLine.length + 2 : 0);
  const prompt = follow ? renderPrompt(FOLLOW_UP_PROMPT.id, followUpPrompt(follow, facts, channel, privacyLine)) : renderPrompt(INTRO_PROMPT.id, {
    brand_name: facts.brand.replace(/"/g, "'"),
    channel_rule:
      channel === "linkedin"
        ? `a LinkedIn connection note: no subject needed (return ""), the body at most ${noteRoom} characters, 2 or 3 sentences.`
        : "an email: a subject of at most 8 words, and a body of 3 to 5 short sentences.",
    warm_rule: facts.routeIn ? `Route in names someone who can introduce the founder: write to them instead, asking for the intro, with a short blurb they can forward.` : "",
    first_name: facts.firstName || "(unknown)",
    firm: facts.firm || "(unknown)",
    fund: facts.fund.map((l) => `- ${l}`).join("\n") || "(none)",
    deck_title: facts.deckTitle || "(none)",
    cover: facts.cover || "(none)",
    numbers: facts.numbers.map((l) => `- ${l}`).join("\n") || "(none)",
    brand_skills: skills?.block ? `\n\n${skills.block}\n${introNote(channel === "linkedin" ? noteRoom : null)}` : "",
    // The team's rules for this channel, when learned and not held back (empty otherwise).
    team_style: learned?.block.rules ? introPromptBlock(learned.block.rules) : "",
  });
  const { usage, tokens } = countingTokens(follow ? aiUsage(ctx, "raise_follow_up", { db: deps.db, tenant }) : aiUsage(ctx, "raise_intro", { db: deps.db, tenant }));
  const answer = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] },
    timeoutMs: INTRO_TIMEOUT_MS,
    temperature: 0.5,
    usage,
  }).catch(() => null);
  const parsed = answer ? (parseFirstJson(answer) as { subject?: unknown; body?: unknown } | null) : null;
  if (parsed && str(parsed.body)) {
    const whole = clip(str(parsed.body), L.body);
    // A follow-up is cut to fit before it is checked, so a cut never leaves an old figure without the new one after it.
    const draft = { subject: clip(str(parsed.subject), L.subject), body: follow && channel === "linkedin" ? fitNote(whole, privacyLine, followUpRoom(follow)) : whole };
    const problem = follow
      ? (followUpProblem(draft, follow, facts) ?? introProblem({ subject: followUpWords(draft.subject, follow), body: followUpWords(draft.body, follow) }, { ...facts, numbers: [] }, followUpFigures(follow, `${draft.subject}\n${draft.body}`)))
      : introProblem(draft, facts, [], skills?.block);
    if (!problem) words = draft;
    // The skill's own wording can be what the check refuses, so the panel names it rather than blame the moment.
    else if (skills?.used.length) stopped = skills.used.map((s) => s.name);
  }
  const plain = follow ? plainFollowUp(follow, facts) : plainIntro(facts, channel);
  const out = words ?? plain;
  // The plain follow-up is the founder's own news in full: over the limit, the panel says so and they choose what goes.
  const bodyText = channel === "linkedin" && !follow ? fitNote(out.body, privacyLine) : out.body;
  // AI credits: a draft with the model's words counts once, like a deck draft; the plain one costs nothing.
  if (words) await countAction(ctx, "deck_draft", 1, { db: deps.db, now: () => now });
  const subject = channel === "email" ? out.subject || plain.subject : "";
  // Messages to a person: a draft in Vizzy's words is counted made against its stamp, kept on the draft.
  const stamp = words && learned && isRaiseMessageHistoryEnabled() ? learned.stamp : null;
  if (stamp) await countMade(ctx, "raise_intro", stamp, { db: deps.db, now });
  // The skills it followed, only when the words are the ones written with them.
  const followed = words ? await keptForDraft(ctx, skills, { job: "investors", ms: Date.now() - started, tokens: tokens() }, { db: deps.db }) : null;
  // The kept draft also holds the ones said not to be for this person, so they stay out after a reload.
  const keptWith = notSkills?.length ? { ...(followed ?? PieceSkillsSchema.parse({})), not: notSkills } : followed;
  // Keeping intros: the words offered become the person's draft (never throws), with the deck's numbers
  // they were written from, so one the deck changes later can be pointed out (./oldNumbers.ts).
  const from = isStaleIntrosEnabled() ? (follow ? follow.numbers : numbersFrom(doc, L.numbers)) : undefined;
  const kept = await keepOffered(ctx, personId, { id: draftId, channel, subject, body: bodyText, privacyLine, drafted: Boolean(words), warm: facts.routeIn || null, made: keptMade(stamp), numbersFrom: from, followUp, skills: keptWith }, { db: deps.db, now: () => now });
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
      ...(follow ? { followUp: true } : {}),
      // Keeping intros: the kept draft's id, which the panel's saves name (null: not kept).
      ...(isRaiseIntroKeepEnabled() ? { kept: kept !== null, draftId: kept } : {}),
      ...(followed ? { skills: followed } : {}),
      ...(stopped.length ? { stopped } : {}),
      // Intro learning: whether this draft in Vizzy's words followed the channel's rules, for the panel's line.
      ...(words && learned && isIntroLearningOn() ? { learned: { scope: introScopeOf(channel), arm: "arm" in learned.stamp ? learned.stamp.arm : "none", rules: learned.block.rules?.rules.length ?? 0 } } : {}),
    },
  };
}
