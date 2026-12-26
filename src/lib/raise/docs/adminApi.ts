import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { methodLabelOf } from "@/components/admin/connectors/words";
import { listConnectors } from "@/lib/connectors/registry";
import type { AdminGate } from "@/lib/connect/admin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { meaningsOf } from "@/lib/metrics/meanings";
import { MEASURE_KEYS, measureOf, typedOnlyMeasure } from "@/lib/metrics/measures";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited } from "@/lib/tenant";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { deckChecks, uncheckedNotes, type Check } from "./checks";
import { draftDeck, named, namesOfWords, type DraftDeps } from "./draft";
import { deckLanguageChoices, pickDeckLanguage } from "./deckLanguages";
import { deckDir, deckLanguage, deckLanguageName, isEnglishDeck } from "./language";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import type { MenuLine } from "./evidence";
import { evidenceView, type EvidenceView } from "./evidenceView";
import { allowedCurrencies, deckCurrencies } from "./currencies";
import { isRaiseDeckLanguagesEnabled, isRaiseKitEnabled, isRaiseNumbersEnabled, isRaiseScriptsEnabled, isRaiseSlidesExportEnabled, isVizzyRaiseEnabled } from "./flags";
import { humanActor } from "@/lib/connectors/grants";
import { saveTargetFor, type SaveTarget } from "@/lib/connectors/service";
import {
  aboutUnit,
  businessKind,
  deckCurrency,
  deckTools,
  fillBlock,
  metricReader,
  numberMenu,
  numberOptions,
  outlineMenus,
  refreshBlocks,
  sameRequest,
  sameTyped,
  toolsOf,
  typedAbouts,
  typedBlock,
  type MetricDeps,
  type MetricReader,
  type NumberOptions,
} from "./metrics";
import { kindLabel } from "./outlines";
import { scriptView, type ScriptView } from "./scriptView";
import { writeScript, type ScriptDeps } from "./scripts";
import { logToolWanted, looksLikeKey, type WantedLog } from "./wanted";
import { copyRaiseDoc, countRaiseDocs, deckTotals, deleteRaiseDoc, exportRaiseDoc, listDeckLinks, listRaiseDocs, readRaiseDoc, restoreRaiseVersion, saveRaiseVersion, type RaiseResult, type StoreDeps } from "./store";
import { keepTokens, talkSeconds, wordsOf } from "./text";
import { loadThemeInput, type DeckTheme, type ThemeDeps, type ThemeInput } from "./theme";
import { defaultLookOf, isLookKey, lookKeyOf, lookOf, lookPanelChoices, lookTheme, type LookChoice } from "./looks";
import { lookResultsFor, panelLine, type LookResults } from "@/lib/raise/said/lookResults";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { setTenantDeckLook, setTenantLook } from "@/lib/tenant/control";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import type { Tenant } from "@/lib/types/tenant";
import { getTenantById } from "@/lib/tenant";
import {
  BLOCK_ID,
  BLOCK_UNITS,
  CURRENCIES,
  CompareSchema,
  LAYOUT_KEYS,
  NEED_ID,
  PERIOD_MONTH,
  RAISE_DOC_LIMITS as L,
  SCRIPT_LIMITS,
  SCRIPT_MINUTES,
  SECTION_KEYS,
  SLIDE_ID,
  SlidePersonSchema,
  isServerMeaning,
  isTypedAbout,
  newId,
  type Currency,
  type DeckAudience,
  type DeckStage,
  type DeckWords,
  type MetricBlock,
  type PackLine,
  type RaiseDoc,
  type Slide,
  type SlideNeed,
} from "./types";
import { NOTE_WORDS, OP_ISSUES, WHERE_WORDS } from "./words";
import { closeDeckDraft } from "@/lib/agentRecord/deckDrafts";

/**
 * The Raise kit's admin APIs (Content › Raise kit): origin, switch, sign-in and role, in that order,
 * as the brand map's. Members open, present and save any deck as a PDF; admins make, change,
 * restore, refresh, download and delete. New deck, and every model call, also asks brandCanUse
 * (raise_kit); everything else works without it, so a brand that loses the feature keeps its
 * decks. The tenant always comes from the session, and a deck id is looked up through it, so
 * another brand's id is simply not found.
 */

export const DRAFT_LIMIT: RateLimitConfig = { prefix: "raise_draft", burstLimit: 2, hourlyLimit: 8 };
export const REVISE_LIMIT: RateLimitConfig = { prefix: "raise_revise", burstLimit: 6, hourlyLimit: 40 };
export const NUMBERS_LIMIT: RateLimitConfig = { prefix: "raise_numbers", burstLimit: 4, hourlyLimit: 30 };
export const SAVE_LIMIT: RateLimitConfig = { prefix: "raise_save", burstLimit: 20, hourlyLimit: 300 };
export const AGENT_LIMIT: RateLimitConfig = { prefix: "raise_agent", burstLimit: 10, hourlyLimit: 120 };

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });

async function gate(req: Request, admin: boolean): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isRaiseKitEnabled()) return { ok: false, response: json({ error: "raise_kit_disabled" }, 503) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json({ error: "unauthorized" }, 401) };
  if (admin && ctx.role !== "admin") return { ok: false, response: json({ error: "forbidden" }, 403) };
  return { ok: true, ctx };
}

/** Reading decks: any signed-in member of the brand. */
export const raiseReader = (req: Request) => gate(req, false);
/** Changing decks: admins only. */
export const raiseAdmin = (req: Request) => gate(req, true);

export interface ApiDeps extends StoreDeps {
  metrics?: MetricDeps;
  theme?: ThemeDeps;
  draft?: Omit<DraftDeps, keyof StoreDeps>;
  /** brandCanUse(ctx, "raise_kit"), for tests. */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  /** isRateLimited, for tests. */
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  /** The brand's record, for its kind of business (tests pass their own). */
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Where this admin can save a Google Slides copy (saveTargetFor), for tests. */
  saveTarget?: (ctx: TenantContext) => Promise<SaveTarget>;
  /** Where the raise_tool_wanted line goes (tests pass their own). */
  log?: WantedLog;
  /** The model call that writes a pitch script, for tests. */
  generate?: ScriptDeps["generate"];
}

export const canUseRaiseKit = (ctx: TenantContext, deps: Pick<ApiDeps, "granted"> = {}) => (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx);
export const overLimit = (ctx: TenantContext, limit: RateLimitConfig, deps: Pick<ApiDeps, "limited" | "db"> = {}) =>
  (deps.limited ?? ((c, l) => isRateLimited(`tenant:${c.tenantId}`, l, { db: deps.db })))(ctx, limit);

function failed(r: Extract<RaiseResult<unknown>, { ok: false }>): Response {
  return json({ error: r.error, ...(r.version !== undefined ? { version: r.version } : {}) }, r.status);
}

const invalid = (issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) =>
  json({ error: "invalid_input", issues: issues.slice(0, 10).map((i) => ({ path: i.path.map(String).join("."), message: i.message })) }, 400);

// ----- The view --------------------------------------------------------------------------------

export interface DeckView {
  id: string;
  title: string;
  audience: DeckAudience;
  stage: DeckStage;
  kindLabel: string;
  status: "draft";
  version: number;
  updatedAt: string;
  slides: Slide[];
  checks: Check[];
  talk: { words: number; talkSeconds: number; perSlide: Array<{ slideId: string; words: number; talkSeconds: number }> };
  /** How many slides still have Needs. */
  needs: number;
  /** Every version ever, newest first; `kept` ones can be viewed and put back. */
  versions: Array<{ n: number; note: string; by: "Vizzy" | "You" | "A teammate"; at: string; kept: boolean }>;
  sources: PackLine[];
  numberOptions: NumberOptions;
  /**
   * The currencies an amount typed here can be in: pounds, dollars and euros, all of CURRENCIES with
   * RAISE_MORE_CURRENCIES_ENABLED, and any the deck already holds.
   */
  currencies: Currency[];
  /**
   * RAISE_NUMBERS_ENABLED: the numbers the brand holds that this deck's readers look for, slide by
   * slide (evidence.ts), worked out when the deck is opened or made; null when off, after a save,
   * a refresh or a restore, or when it couldn't be read.
   */
  menu: MenuLine[] | null;
  /**
   * RAISE_NUMBERS_ENABLED: every item this deck's readers look for, slide by slide, with its state,
   * its words and, for an admin, what to do (evidenceView.ts). Worked out with `menu`; null when it is.
   */
  evidence: EvidenceView | null;
  theme: DeckTheme;
  /**
   * RAISE_REASONS_ENABLED: the look the deck is drawn in, the looks it can change to and the brand's
   * default for new decks and fund copies (decision 9); null when off.
   */
  look: LookView | null;
  /**
   * RAISE_REASONS_ENABLED: a fund's deck, with the deck and version it was made from, that deck's title
   * now, and whether it was deleted since; null when it is none, or off.
   */
  fund: { name: string; copyOf: { docId: string; n: number } | null; sourceTitle: string | null; sourceGone: boolean } | null;
  canEdit: boolean;
  /** Ask Vizzy to change a slide: an admin, Vizzy's switch, and the brand's plan. */
  canDraft: boolean;
  meanings: ReturnType<typeof meaningsOf>;
  /**
   * CONNECTOR_MONTHS_ENABLED, which a browser can't read: Insert a number offers a tool's month rows,
   * a chart draws the longest run of its number, and a lender's 12 months Need isn't met by fewer.
   */
  monthRows?: true;
  /** Copies saved as Google Slides, newest first, each with its link: listed with the switch off too. */
  copies: Array<{ version: number; at: string; by: "Vizzy" | "You" | "A teammate"; url: string }>;
  /**
   * RAISE_SLIDES_EXPORT_ENABLED, for an admin: ready when they signed in to a Google Drive connection,
   * not_signer when the brand's is someone else's, connect when it has none; null when off or a member.
   * A ready one names the admin's own connection a save goes to (sent back with the save, which is
   * refused if it changed) and its Google account, when Google named its address.
   */
  slidesSave: { state: "ready"; connectionId: string; account: string | null } | { state: "not_signer" | "connect" } | null;
  /** The deck's language (language.ts): its code, "en" for English and every deck made before. */
  language: string;
  /** Its name for the admin screens ("French"); null for English, which shows no tag. */
  languageName: string | null;
  /** Which way its words run: right to left for Arabic. */
  dir: "ltr" | "rtl";
  /** A deck in another language: the words its slides show outside their own text (a lender pack's ask headings). */
  languageWords: DeckWords | null;
  /** What the checks couldn't read in the deck's language, in words a person can act on (checks.ts uncheckedNotes). */
  unchecked: string[];
  /**
   * RAISE_SCRIPTS_ENABLED: the deck's pitch scripts, 1 minute first, read against the deck as it is
   * now; null when off. `canScript`: an admin on a plan with the Raise kit may write one.
   */
  scripts: ScriptView[] | null;
  canScript: boolean;
}

export interface LookView {
  key: string;
  label: string;
  choices: LookChoice[];
  defaultKey: string;
}

/** Each look's line from Which looks land, when it was counted. */
function withResults(choices: LookChoice[], results: LookResults | null): LookChoice[] {
  if (!results?.setUp) return choices;
  return choices.map((c) => {
    const row = results.rows.find((r) => r.key === c.key);
    return row ? { ...c, result: panelLine(row, results.kind) } : c;
  });
}

/** What a look reads from Brand, once per request. */
async function themeInputOf(ctx: TenantContext, deps: ApiDeps): Promise<{ input: ThemeInput; tenant: Tenant | null }> {
  const { tenant, ...input } = await loadThemeInput(ctx, deps.theme);
  return { input, tenant };
}

export function byLabel(by: string, ctx: Pick<TenantContext, "userId">): "Vizzy" | "You" | "A teammate" {
  if (by === "vizzy") return "Vizzy";
  return ctx.userId && by === ctx.userId ? "You" : "A teammate";
}

/** How each offered connector connects, in words ("API token"), for the pick card's tiles. */
export function connectorMethods(list: () => ReturnType<typeof listConnectors> = listConnectors): (connectorId: string) => string | null {
  let byId: Map<string, string> | null = null;
  return (id) => {
    byId ??= new Map(
      (() => {
        try {
          return list().map((m) => [m.id, methodLabelOf(m, m.connect[0]!.method)] as const);
        } catch {
          return [];
        }
      })(),
    );
    return byId.get(id) ?? null;
  };
}

/**
 * What this deck's readers look for and what the brand holds of it: the numbers by N ref, and every
 * item with its state and actions. Null when it can't be read. `fresh`: read again now, past the
 * 60 second store, when the tab comes back from connecting or sharing a tool.
 */
async function deckMenu(ctx: TenantContext, doc: RaiseDoc, r: MetricReader, deps: ApiDeps, fresh = false): Promise<{ lines: MenuLine[]; evidence: EvidenceView } | null> {
  try {
    const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
    const kind = await businessKind(r, tenant?.businessProfile?.answers?.run);
    const menu = await numberMenu(r, { outline: doc.outline.id, kind, typed: typedAbouts(doc.current.slides), fresh });
    return { lines: menu.lines, evidence: evidenceView(menu.evidence, menu.measures, { now: r.now, canEdit: ctx.role === "admin", methodOf: connectorMethods() }) };
  } catch {
    return null;
  }
}

/**
 * The deck as its page and Vizzy's card show it: checks, talk time, versions, numbers it can insert
 * and the look. `withMenu`: on opening or making a deck only, so a save or a refresh reads no more.
 * `withResults`: on opening the deck's page only (RAISE_LOOK_RESULTS_ENABLED); the studio keeps those
 * lines across saves (lookCarry.ts).
 */
export async function deckView(ctx: TenantContext, doc: RaiseDoc, deps: ApiDeps = {}, reader?: MetricReader, opts: { withMenu?: boolean; withResults?: boolean } = {}): Promise<DeckView> {
  const r = reader ?? metricReader(ctx, { db: deps.db, ...deps.metrics, prefer: deckTools(doc.current.slides) });
  const reasonsOn = isRaiseReasonsEnabled();
  const slidesOn = isRaiseSlidesExportEnabled() && ctx.role === "admin";
  const [options, brand, granted, menu, links, results, target] = await Promise.all([
    numberOptions(r),
    themeInputOf(ctx, deps),
    canUseRaiseKit(ctx, deps).catch(() => false),
    opts.withMenu && isRaiseNumbersEnabled() ? deckMenu(ctx, doc, r, deps) : null,
    // A fund's deck: whether the deck it was made from is still there (a projection of the brand's decks, never their versions).
    reasonsOn && doc.fund && doc.copyOf ? listDeckLinks(ctx, deps).catch(() => null) : null,
    // RAISE_LOOK_RESULTS_ENABLED: where the people sent each look are now, on opening the deck's page only.
    opts.withResults ? lookResultsFor(ctx, { db: deps.db, granted: deps.granted }) : null,
    // Save to Google Slides: where this admin saves, without opening any token.
    slidesOn ? (deps.saveTarget ?? ((c: TenantContext) => saveTargetFor(c, humanActor(c), { db: deps.db })))(ctx).catch(() => null) : null,
  ]);
  const slides = doc.current.slides;
  const kept = new Set(doc.versions.map((v) => v.n));
  const canEdit = ctx.role === "admin";
  const lang = deckLanguage(doc.language);
  const totals = deckTotals(slides, lang);
  // Every deck draws in its own look; one with none (made before looks, or with the switch off) is Clean.
  const theme = lookTheme(doc.look, brand.input);
  const lookKey = lookKeyOf(doc.look);
  const scriptsOn = isRaiseScriptsEnabled();
  return {
    id: doc.id,
    title: doc.title,
    audience: doc.audience,
    stage: doc.stage,
    kindLabel: kindLabel(doc.audience, doc.stage),
    status: "draft",
    version: doc.version,
    updatedAt: doc.updatedAt,
    slides,
    checks: deckChecks({ audience: doc.audience, slides, language: lang }),
    talk: { words: totals.words, talkSeconds: totals.talkSeconds, perSlide: slides.map((s) => ({ slideId: s.id, words: wordsOf(s, lang), talkSeconds: talkSeconds(wordsOf(s, lang)) })) },
    needs: slides.filter((s) => s.needs.length > 0).length,
    versions: doc.changes.map((c) => ({ n: c.n, note: c.note, by: byLabel(c.by, ctx), at: c.at, kept: kept.has(c.n) })),
    sources: doc.sources,
    numberOptions: options,
    currencies: allowedCurrencies(deckCurrencies(slides)),
    menu: menu?.lines ?? null,
    evidence: menu?.evidence ?? null,
    theme,
    look: reasonsOn ? { key: lookKey, label: lookOf(lookKey).label, choices: withResults(lookPanelChoices(lookKey, brand.input), results), defaultKey: defaultLookOf(brand.tenant) } : null,
    fund:
      reasonsOn && doc.fund
        ? {
            name: doc.fund.name,
            copyOf: doc.copyOf ?? null,
            sourceTitle: (doc.copyOf && links?.get(doc.copyOf.docId)?.title) || null,
            sourceGone: !!doc.copyOf && !!links && !links.has(doc.copyOf.docId),
          }
        : null,
    canEdit,
    canDraft: canEdit && granted && isVizzyRaiseEnabled(),
    meanings: meaningsOf([...new Set(slides.flatMap((s) => s.blocks.map((b) => b.meaning))), "talkSeconds"]),
    ...(isConnectorMonthsEnabled() ? { monthRows: true as const } : {}),
    copies: (doc.exports ?? []).map((e) => ({ version: e.version, at: e.at, by: byLabel(e.by, ctx), url: e.url })),
    // Only for a brand whose plan has the Raise kit: the save route refuses the rest (not_included).
    slidesSave:
      slidesOn && granted && target
        ? target.state === "ready"
          ? { state: "ready", connectionId: target.connectionId, account: target.label }
          : { state: target.state === "not_signer" ? "not_signer" : "connect" }
        : null,
    language: lang,
    languageName: isEnglishDeck(lang) ? null : deckLanguageName(lang),
    dir: deckDir(lang),
    languageWords: isEnglishDeck(lang) ? null : (doc.languageWords ?? null),
    unchecked: uncheckedNotes({ audience: doc.audience, language: lang }),
    scripts: scriptsOn ? (doc.scripts ?? []).map((sc) => scriptView(sc, { version: doc.version, audience: doc.audience, language: lang, slides }, byLabel(sc.by, ctx))) : null,
    canScript: scriptsOn && canEdit && granted,
  };
}

// ----- List and New deck -----------------------------------------------------------------------

export async function listFromRequest(ctx: TenantContext, deps: ApiDeps = {}): Promise<Response> {
  const [docs, granted, languages] = await Promise.all([
    listRaiseDocs(ctx, deps),
    canUseRaiseKit(ctx, deps).catch(() => false),
    // RAISE_DECK_LANGUAGES_ENABLED: New deck's Language row; null while off or when the brand has only English.
    isRaiseDeckLanguagesEnabled() ? (deps.loadTenant ?? getTenantById)(ctx.tenantId).then(deckLanguageChoices, () => null) : null,
  ]);
  return json({ docs, granted, canMake: ctx.role === "admin" && granted && docs.length < L.decks, limit: L.decks, languages });
}

const NewDeckBody = z.object({
  audience: z.enum(["investor", "lender"]),
  stage: z.enum(["pre_seed", "seed"]).optional(),
  title: z.string().trim().max(L.title).optional(),
  brief: z.string().trim().max(1500).optional(),
  /** RAISE_DECK_LANGUAGES_ENABLED: one of the brand's languages, or English; ignored while off. */
  language: z.unknown().optional(),
});

/** New deck: the plan, the draft limit, the 20 deck limit, then one draft. */
export async function createFromRequest(ctx: TenantContext, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = NewDeckBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, DRAFT_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  if ((await countRaiseDocs(ctx, deps)) >= L.decks) return json({ error: "deck_limit" }, 409);
  const { language: asked, ...rest } = parsed.data;
  const pick = isRaiseDeckLanguagesEnabled() ? pickDeckLanguage(await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null), asked) : ({ ok: true, language: "en" } as const);
  if (!pick.ok) return json({ error: "language_not_offered", languages: pick.offered }, 400);
  const made = await draftDeck(ctx, { ...rest, language: pick.language, by: ctx.userId ?? "unknown" }, { db: deps.db, now: deps.now, metrics: deps.metrics, ...deps.draft });
  if (!made.ok) return failed(made);
  return json({ doc: await deckView(ctx, made.value.doc, deps, undefined, { withMenu: true }), drafted: made.value.drafted, warnings: made.value.warnings }, 201);
}

// ----- One deck --------------------------------------------------------------------------------

export async function readFromRequest(ctx: TenantContext, docId: string, deps: ApiDeps = {}, opts: { evidenceOnly?: boolean } = {}): Promise<Response> {
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  // ?evidence=1: the rows only, when the deck's tab gets focus back after a tool was connected or
  // shared, so the person's unsaved changes stay as they are.
  if (opts.evidenceOnly) {
    if (!isRaiseNumbersEnabled()) return json({ evidence: null });
    const r = metricReader(ctx, { db: deps.db, ...deps.metrics, prefer: deckTools(doc.current.slides) });
    return json({ evidence: (await deckMenu(ctx, doc, r, deps, true))?.evidence ?? null });
  }
  return json({ doc: await deckView(ctx, doc, deps, undefined, { withMenu: true }) });
}

/** New deck's "What we can show" (RAISE_NUMBERS_ENABLED): each outline's items, from one read. */
export interface NewDeckEvidence {
  byOutline: Partial<Record<RaiseDoc["outline"]["id"], EvidenceView>>;
  /** The brand hasn't said what it runs, so the words are general ones. */
  noProfile: boolean;
}

/** Read fresh each time: the page refreshes when its tab comes back from connecting or sharing a tool. */
export async function newDeckEvidence(ctx: TenantContext, deps: ApiDeps = {}): Promise<NewDeckEvidence | null> {
  if (!isRaiseNumbersEnabled()) return null;
  try {
    const r = metricReader(ctx, { db: deps.db, ...deps.metrics });
    const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
    const run = tenant?.businessProfile?.answers?.run;
    const kind = await businessKind(r, run);
    const outlines = ["investor_pre_seed", "investor_seed", "lender_loan"] as const;
    const { measures, evidence } = await outlineMenus(r, kind, outlines, { fresh: true });
    const opts = { now: r.now, canEdit: ctx.role === "admin", methodOf: connectorMethods() };
    return { byOutline: Object.fromEntries(outlines.map((o, i) => [o, evidenceView(evidence[i]!, measures, opts)])), noProfile: !run };
  } catch {
    return null;
  }
}

const Text = (max: number) => z.string().max(max);
const RefId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** One of YouGrow's numbers by registry key (never a typed only one), with its window and the launch or product it is about. */
const ServerBlockInput = z.object({
  id: z.string().regex(BLOCK_ID).optional(),
  meaning: z.enum(MEASURE_KEYS).refine((k) => !typedOnlyMeasure(measureOf(k)), "This number can only be typed."),
  grain: z.enum(["total", "week", "month"]).default("total"),
  weeks: z.union([z.literal(4), z.literal(8), z.literal(12)]).optional(),
  months: z.union([z.literal(3), z.literal(6), z.literal(12)]).optional(),
  days: z.union([z.literal(28), z.literal(90)]).optional(),
  launchId: RefId.optional(),
  productId: RefId.optional(),
});
const TypedBlockInput = z.object({
  id: z.string().regex(BLOCK_ID).optional(),
  meaning: z.literal("typed"),
  grain: z.enum(["total", "week", "month"]).optional(),
  name: z.string().trim().min(1).max(L.typedName),
  value: z.number().finite().min(-L.maxValue).max(L.maxValue),
  unit: z.enum(BLOCK_UNITS),
  currency: z.enum(CURRENCIES).optional(),
  per: z.enum(["month", "year"]).nullable().optional(),
  series: z.array(z.object({ label: z.string().trim().max(24), value: z.number().finite().min(-L.maxValue).max(L.maxValue) })).max(L.series).optional(),
  from: z.string().trim().max(L.typedFrom).optional(),
  /** Which registry number it is, from the closed list (TYPED_ABOUT), its month, and none for loan repayments. */
  about: z.enum(MEASURE_KEYS).refine(isTypedAbout, "This number can't be typed.").optional(),
  period: z.string().regex(PERIOD_MONTH).optional(),
  none: z.literal(true).optional(),
});
const SlideInput = z.object({
  id: z.string().regex(SLIDE_ID).optional(),
  section: z.enum(SECTION_KEYS),
  layout: z.enum(LAYOUT_KEYS),
  headline: Text(L.headline),
  points: z.array(Text(L.point)).max(L.points),
  compare: CompareSchema.optional(),
  people: z.array(SlidePersonSchema).max(L.people).optional(),
  blocks: z.array(z.union([ServerBlockInput, TypedBlockInput])).max(L.blocks),
  notes: Text(L.notes),
  needs: z
    .array(
      z.object({
        id: z.string().regex(NEED_ID).optional(),
        text: z.string().trim().min(1).max(L.need),
        /** RAISE_NUMBERS_ENABLED: the tool the person says it lives in ("" clears it). Never a key. */
        wanted: z.string().trim().max(L.wanted).refine((t) => !looksLikeKey(t), WHERE_WORDS.key).optional(),
      }),
    )
    .max(L.needs)
    .default([]),
  sources: z.array(z.string().max(8)).max(L.sources).default([]),
});
type SlideInput = z.infer<typeof SlideInput>;
const SaveBody = z.object({
  baseVersion: z.number().int().min(1),
  title: z.string().trim().min(1).max(L.title).optional(),
  slides: z.array(SlideInput).min(L.minSlides).max(L.slides),
  note: z.string().trim().max(L.note).optional(),
});

/**
 * A person's slides as stored slides. A server block they sent is kept frozen when it is the one
 * already stored, and filled now when it is new; a typed block keeps its stamps unless it changed,
 * then it is stamped with who typed it and when. A Need keeps what the server set on it (the
 * evidence it asks for, the tool the person named) from the stored Need with its id. Vizzy's
 * originals and a Need's server fields are never taken from the client. `warnings` takes why a new
 * number has nothing to show, for the person who inserted it.
 */
export async function slidesFromInput(ctx: TenantContext, doc: RaiseDoc, input: SlideInput[], reader: MetricReader, deps: Pick<ApiDeps, "log"> = {}, warnings: string[] = []): Promise<Slide[]> {
  const numbersOn = isRaiseNumbersEnabled();
  const lang = deckLanguage(doc.language);
  const langCtx = isEnglishDeck(lang) ? {} : { language: lang, names: namesOfWords(doc.languageWords) };
  const stored = new Map<string, MetricBlock>(doc.current.slides.flatMap((s) => s.blocks.map((b) => [b.id, b] as const)));
  const storedNeeds = new Map<string, SlideNeed>();
  for (const n of doc.current.slides.flatMap((s) => s.needs)) if (!storedNeeds.has(n.id)) storedNeeds.set(n.id, n);
  // A Need's evidence is the server's; the tool a person names (RAISE_NUMBERS_ENABLED) is theirs,
  // logged once as a slug when it changes. Off, the stored one is kept as it was.
  const needOf = (n: SlideInput["needs"][number]): SlideNeed => {
    const old = n.id ? storedNeeds.get(n.id) : undefined;
    const wanted = numbersOn && n.wanted !== undefined ? n.wanted : old?.wanted;
    if (numbersOn && wanted && wanted !== old?.wanted) logToolWanted(old?.evidence ?? "none", wanted, deps.log);
    return { id: n.id ?? newId("nd"), text: n.text, ...(old?.evidence ? { evidence: old.evidence } : {}), ...(wanted ? { wanted } : {}) };
  };
  const sourceIds = new Set(doc.sources.map((s) => s.id));
  const slideIds = new Set<string>();
  const blockIds = new Set<string>();
  const fresh = (id: string | undefined, used: Set<string>, prefix: "sl" | "mb") => {
    const out = id && !used.has(id) ? id : newId(prefix);
    used.add(out);
    return out;
  };
  const out: Slide[] = [];
  for (const s of input) {
    const blocks: MetricBlock[] = [];
    for (const b of s.blocks) {
      const old = b.id && !blockIds.has(b.id) ? stored.get(b.id) : undefined;
      if (b.meaning === "typed") {
        const typed = { ...b, grain: b.grain === "total" ? undefined : b.grain };
        if (old && sameTyped(old, typed, lang)) {
          blockIds.add(old.id);
          blocks.push(old);
        } else {
          // Off, what a typed number is, its month and none are left out, as in S1; a stored one sent back unchanged keeps them above.
          const { about: _about, period: _period, none: _none, ...s1 } = typed;
          blocks.push(typedBlock({ ...(numbersOn ? typed : s1), id: fresh(b.id, blockIds, "mb") }, { typedBy: ctx.userId ?? "unknown" }, reader.now, lang));
        }
        continue;
      }
      const req = { ...b, grain: b.grain };
      if (old && sameRequest(old, req)) {
        blockIds.add(old.id);
        blocks.push(old);
      } else if (!numbersOn && !(isServerMeaning(b.meaning) && b.grain !== "month" && b.months === undefined && b.days === undefined)) {
        // Off, only S1's three numbers fill: any other new one is left out (a stored one stays frozen above).
        continue;
      } else {
        // A number added by hand to a deck in another language takes the deck's name for it, when it has one.
        const f = await fillBlock(reader, named({ ...req, id: fresh(b.id, blockIds, "mb") }, langCtx), { held: deckCurrencies(doc.current.slides), language: langCtx.language });
        if (f.warning && !warnings.includes(f.warning)) warnings.push(f.warning);
        blocks.push(f.block);
      }
    }
    const ids = new Set(blocks.map((b) => b.id));
    const t = (text: string) => keepTokens(text, ids);
    out.push({
      id: fresh(s.id, slideIds, "sl"),
      section: s.section,
      layout: s.layout,
      headline: t(s.headline),
      points: s.points.map(t),
      ...(s.compare ? { compare: { ...s.compare, rows: s.compare.rows.map((r) => ({ left: t(r.left), right: t(r.right) })) } } : {}),
      ...(s.people ? { people: s.people } : {}),
      blocks,
      notes: t(s.notes),
      needs: s.needs.map(needOf),
      sources: s.sources.filter((id) => sourceIds.has(id)),
    });
  }
  return out;
}

/** Save a person's change as a new version (with their note, or one worked out from the change). */
export async function saveFromRequest(ctx: TenantContext, docId: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = SaveBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  // The brand's Raise kit grant on every change, as create and copy check it.
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  if (doc.version !== parsed.data.baseVersion) return json({ error: "stale_version", version: doc.version }, 409);
  // An amount only in an offered currency, or one the deck already holds (RAISE_MORE_CURRENCIES_ENABLED).
  const allowed = allowedCurrencies(deckCurrencies(doc.current.slides));
  for (const [si, s] of parsed.data.slides.entries()) {
    for (const [bi, b] of s.blocks.entries()) {
      if (b.meaning === "typed" && b.unit === "money" && b.currency && !allowed.includes(b.currency)) {
        return invalid([{ path: ["slides", si, "blocks", bi, "currency"], message: OP_ISSUES.currencyNotOffered(b.currency, allowed) }]);
      }
    }
  }
  // RAISE_NUMBERS_ENABLED: a typed number that says what it is takes that number's unit, as Vizzy's
  // does; an amount with no currency takes the deck's; with none on the deck, the person picks one.
  if (isRaiseNumbersEnabled()) {
    const currency = deckCurrency(doc.current.slides);
    for (const [si, s] of parsed.data.slides.entries()) {
      for (const [bi, b] of s.blocks.entries()) {
        if (b.meaning !== "typed") continue;
        const unit = b.about ? aboutUnit(b.about) : null;
        if (unit && unit !== b.unit) return invalid([{ path: ["slides", si, "blocks", bi, "unit"], message: OP_ISSUES.aboutUnit(unit) }]);
        if (b.unit !== "money" || b.currency || b.none) continue;
        if (!currency) return json({ error: "currency_needed" }, 400);
        b.currency = currency;
      }
    }
  }
  // A number still on the deck keeps its tool for another of it; one taken out and inserted again comes from the tool read now.
  const kept = new Set(parsed.data.slides.flatMap((s) => s.blocks.map((b) => b.id)));
  const prefer = toolsOf(doc.current.slides.flatMap((s) => s.blocks).filter((b) => kept.has(b.id)));
  const reader = metricReader(ctx, { db: deps.db, ...deps.metrics, prefer });
  const warnings: string[] = [];
  const slides = await slidesFromInput(ctx, doc, parsed.data.slides, reader, deps, warnings);
  const saved = await saveRaiseVersion(ctx, doc.id, { baseVersion: parsed.data.baseVersion, title: parsed.data.title, slides, note: parsed.data.note, by: ctx.userId ?? "unknown" }, deps);
  if (!saved.ok) return failed(saved);
  // Agent record: a person's version over Vizzy's keeps it, edited (never throws).
  if (saved.value.saved) await closeDeckDraft(ctx, doc.id, { kind: "saved", version: saved.value.doc.current }, { db: deps.db });
  return json({ doc: await deckView(ctx, saved.value.doc, deps, reader), saved: saved.value.saved, ...(warnings.length ? { warnings } : {}) });
}

export async function deleteFromRequest(ctx: TenantContext, docId: string, deps: ApiDeps = {}): Promise<Response> {
  if (await overLimit(ctx, SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  if (!(await deleteRaiseDoc(ctx, docId, deps))) return json({ error: "not_found" }, 404);
  // Agent record: deleting the deck dismisses Vizzy's version waiting on it (never throws).
  await closeDeckDraft(ctx, docId, { kind: "deleted" }, { db: deps.db });
  return json({ ok: true });
}

const BaseBody = z.object({ baseVersion: z.number().int().min(1) });

/** Refresh numbers: every server block filled again; a new version only when a figure moved. */
export async function refreshFromRequest(ctx: TenantContext, docId: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = BaseBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (await overLimit(ctx, NUMBERS_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  if (doc.version !== parsed.data.baseVersion) return json({ error: "stale_version", version: doc.version }, 409);
  const reader = metricReader(ctx, { db: deps.db, ...deps.metrics, prefer: deckTools(doc.current.slides) });
  const { slides, changed, warnings } = await refreshBlocks(reader, doc.current.slides, doc.language);
  if (!changed.length) return json({ doc: await deckView(ctx, doc, deps, reader), changed: [], warnings });
  const note = NOTE_WORDS.refreshed(changed.map((c) => `slide ${c.slideN} ${c.name} ${c.from} to ${c.to}`));
  const saved = await saveRaiseVersion(ctx, doc.id, { baseVersion: doc.version, slides, note, by: ctx.userId ?? "unknown" }, deps);
  if (!saved.ok) return failed(saved);
  return json({ doc: await deckView(ctx, saved.value.doc, deps, reader), changed, warnings });
}

// ----- Pitch scripts ---------------------------------------------------------------------------

const ScriptBody = z.object({
  minutes: z.union([z.literal(SCRIPT_MINUTES[0]), z.literal(SCRIPT_MINUTES[1])]),
  ask: z.string().trim().max(SCRIPT_LIMITS.ask).optional(),
});

/**
 * RAISE_SCRIPTS_ENABLED: write a pitch script of 1 or 3 minutes from the deck's newest version, in
 * place of the one of that length. Admins, on a plan with the Raise kit, within the revise limit. A
 * script is not a deck change: the deck's version stays as it was.
 */
export async function scriptFromRequest(ctx: TenantContext, docId: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  if (!isRaiseScriptsEnabled()) return json({ error: "not_found" }, 404);
  const parsed = ScriptBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, REVISE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  const { minutes, ask } = parsed.data;
  const written = await writeScript(ctx, doc, { minutes, ask: ask || null, by: ctx.userId ?? "unknown" }, { db: deps.db, now: deps.now, loadTenant: deps.loadTenant, generate: deps.generate });
  if (!written.ok) return failed(written);
  return json({ doc: await deckView(ctx, written.value.doc, deps) });
}

const versionNumber = (raw: string) => (/^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : null);

/** One kept version, with its checks, to view. */
export async function versionFromRequest(ctx: TenantContext, docId: string, rawN: string, deps: ApiDeps = {}): Promise<Response> {
  const n = versionNumber(rawN);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  const v = n === null ? undefined : doc.versions.find((x) => x.n === n);
  if (!v) return json({ error: "version_not_kept" }, 404);
  const base = { n: v.n, note: v.note, by: byLabel(v.by, ctx), at: v.at, title: v.title, slides: v.slides, checks: deckChecks({ audience: doc.audience, slides: v.slides, language: doc.language }) };
  // Always drawn in its own look, so a sent version shows as they saw it: with the switches off too, an
  // old Clean version never draws in a newer look the deck moved to (a version with none is Clean).
  const theme = lookTheme(v.look, (await themeInputOf(ctx, deps)).input);
  if (!isRaiseReasonsEnabled()) return json({ version: { ...base, theme } });
  return json({ version: { ...base, look: lookKeyOf(v.look), theme } });
}

/** Put a kept version back, as a new version. */
export async function restoreFromRequest(ctx: TenantContext, docId: string, rawN: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = BaseBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const n = versionNumber(rawN);
  if (n === null) return json({ error: "version_not_kept" }, 404);
  // The brand's Raise kit grant on every change, as create and copy check it.
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const saved = await restoreRaiseVersion(ctx, docId, { n, baseVersion: parsed.data.baseVersion, by: ctx.userId ?? "unknown" }, deps);
  if (!saved.ok) return failed(saved);
  // Agent record: putting back a version older than Vizzy's dismisses it (never throws).
  if (saved.value.saved) await closeDeckDraft(ctx, docId, { kind: "restored", n }, { db: deps.db });
  return json({ doc: await deckView(ctx, saved.value.doc, deps) });
}

/** Download data: the deck and its kept versions, as a file. */
export async function exportFromRequest(ctx: TenantContext, docId: string, deps: ApiDeps = {}): Promise<Response> {
  const data = await exportRaiseDoc(ctx, docId, deps);
  if (!data) return json({ error: "not_found" }, 404);
  return json(data, 200, { "content-disposition": `attachment; filename="raise-deck-${data.deck.id}.json"` });
}

// ----- Looks and a fund's deck (RAISE_REASONS_ENABLED) ------------------------------------------

const LookBody = z.object({
  look: z.string().max(24),
  baseVersion: z.number().int().min(1),
  /** Also use it for new decks and fund copies. */
  makeDefault: z.boolean().optional(),
});

/**
 * Change a deck's look (decision 9): a new version with the same slides and the note "Look changed
 * to Clean.", so a sent version keeps the look it was sent in. With makeDefault, the brand's default
 * for new decks and fund copies too. The same look saves nothing (and may still set the default).
 */
export async function lookFromRequest(
  ctx: TenantContext,
  docId: string,
  body: unknown,
  deps: ApiDeps & { setDefault?: typeof setTenantDeckLook; setLook?: typeof setTenantLook } = {},
): Promise<Response> {
  if (!isRaiseReasonsEnabled()) return json({ error: "not_found" }, 404);
  const parsed = LookBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (!isLookKey(parsed.data.look)) return json({ error: "unknown_look" }, 400);
  // The brand's Raise kit grant on every change, as create and copy check it.
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  if (doc.version !== parsed.data.baseVersion) return json({ error: "stale_version", version: doc.version }, 409);
  const look = parsed.data.look;
  // With the brand's look on (SITES_LOOKS_ENABLED) a deck's default is the brand's look: one choice
  // for pages and decks, which also sets raiseDeckLook. Off, only the deck default, as before.
  if (parsed.data.makeDefault) {
    if (isSitesLooksEnabled()) await (deps.setLook ?? setTenantLook)(ctx.tenantId, { key: look, by: ctx.userId ?? null }, deps.db);
    else await (deps.setDefault ?? setTenantDeckLook)(ctx.tenantId, look, deps.db);
  }
  // Drawn the same already (a deck with none is Clean): no new version.
  if (lookKeyOf(doc.look) === look) return json({ doc: await deckView(ctx, doc, deps), saved: false });
  const saved = await saveRaiseVersion(ctx, doc.id, { baseVersion: doc.version, slides: doc.current.slides, note: NOTE_WORDS.lookChanged(lookOf(look).label), by: ctx.userId ?? "unknown", keepAi: false, look }, deps);
  if (!saved.ok) return failed(saved);
  return json({ doc: await deckView(ctx, saved.value.doc, deps), saved: saved.value.saved });
}

const CopyBody = z.object({
  fund: z.string().trim().min(1).max(L.fundName),
  companyId: z.string().trim().max(128).optional(),
});

/**
 * A deck for one fund (decision 1): a linked copy of this deck's newest version, in the brand's
 * default look, counting toward the 20 decks. No model call here: Vizzy tunes it with a revise.
 */
export async function copyFromRequest(ctx: TenantContext, docId: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  if (!isRaiseReasonsEnabled()) return json({ error: "not_found" }, 404);
  const parsed = CopyBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (!(await canUseRaiseKit(ctx, deps))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, SAVE_LIMIT, deps)) return json({ error: "rate_limited" }, 429);
  if ((await countRaiseDocs(ctx, deps)) >= L.decks) return json({ error: "deck_limit" }, 409);
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const made = await copyRaiseDoc(ctx, docId, { fund: parsed.data.fund, companyId: parsed.data.companyId, look: defaultLookOf(tenant), by: ctx.userId ?? "unknown" }, deps);
  if (!made.ok) return failed(made);
  // Agent record: copying a deck for a fund keeps Vizzy's version waiting on it (never throws).
  await closeDeckDraft(ctx, docId, { kind: "copied", version: () => readRaiseDoc(ctx, docId, deps).then((d) => d?.current ?? null) }, { db: deps.db });
  return json({ doc: await deckView(ctx, made.value, deps) }, 201);
}
