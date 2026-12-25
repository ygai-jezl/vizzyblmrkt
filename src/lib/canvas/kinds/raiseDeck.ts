import { z } from "zod";
import type { TenantContext } from "@/lib/tenant/types";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import { DRAFT_LIMIT, NUMBERS_LIMIT, REVISE_LIMIT, SAVE_LIMIT, canUseRaiseKit, overLimit } from "@/lib/raise/docs/adminApi";
import { deckChecks } from "@/lib/raise/docs/checks";
import { clip, draftDeck, type DraftDeps, type Drafted } from "@/lib/raise/docs/draft";
import { evidenceView } from "@/lib/raise/docs/evidenceView";
import { isRaiseDeckLanguagesEnabled, isRaiseScriptsEnabled, isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { pickDeckLanguage } from "@/lib/raise/docs/deckLanguages";
import { deckLanguageName } from "@/lib/raise/docs/language";
import { kindLabel } from "@/lib/raise/docs/outlines";
import { raiseDocHref } from "@/lib/raise/docs/paths";
import { onlyRefresh, parseOps, reviseDeck, type ReviseDeps } from "@/lib/raise/docs/revise";
import { scriptChecks } from "@/lib/raise/docs/scriptView";
import { writeScript, type ScriptDeps } from "@/lib/raise/docs/scripts";
import { copyRaiseDoc, countRaiseDocs, listRaiseDocs, readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import { capTableCheck, capTableIssueLines, type CapMatchDeps } from "@/lib/raise/capTableMatch";
import { defaultLookOf } from "@/lib/raise/docs/looks";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { getTenantById } from "@/lib/tenant";
import { closeDeckDraft, recordDeckChange, recordDeckDraft } from "@/lib/agentRecord/deckDrafts";
import { DECK_AUDIENCES, INVESTOR_STAGES, RAISE_DOC_ID, RAISE_DOC_LIMITS as L, SCRIPT_LIMITS, type RaiseDoc } from "@/lib/raise/docs/types";
import { CARD_NOTE, CHAT_WORDS } from "@/lib/raise/docs/words";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind, CanvasSaved } from "../types";

/**
 * The `raise_deck` canvas kind (VIZZY_RAISE_ENABLED): Vizzy drafts a deck for investors or a pack
 * for lenders from chat (`draft`), and changes one (`revise`), each saved as a new draft version
 * a person opens on Content › Raise kit. With RAISE_SCRIPTS_ENABLED it also writes a deck's 1 or 3
 * minute pitch script (`script`), kept on the deck. Nothing is ever sent, shared or submitted.
 *
 * Admins only, as changing a deck is on its page: a token without a role fails closed. Every
 * draft and revise also asks the brand's plan (brandCanUse raise_kit) and its limits, since each
 * one can be a model call. The brand comes from the signed token, and the deck is looked up
 * through it, so another brand's id is simply not found.
 */

const RaiseDeckInput = z.object({
  scope: z
    .object({ kind: z.literal("raise_deck").optional(), docId: z.string().regex(RAISE_DOC_ID).nullish() })
    .optional(),
  mode: z.enum(["draft", "revise", "copy", "script"]),
  /** script (RAISE_SCRIPTS_ENABLED): which length, and what the person asked for in their words. */
  minutes: z.union([z.literal(1), z.literal(3)]).optional(),
  ask: z.string().trim().max(SCRIPT_LIMITS.ask).optional(),
  /** copy (RAISE_REASONS_ENABLED): the fund a deck is made for, and its company record. */
  fund: z.string().trim().min(1).max(L.fundName).optional(),
  companyId: z.string().trim().max(128).optional(),
  /** draft */
  audience: z.enum(DECK_AUDIENCES).optional(),
  /** draft, investor only */
  stage: z.enum(INVESTOR_STAGES).optional(),
  title: z.string().trim().max(L.title).optional(),
  /** draft (RAISE_DECK_LANGUAGES_ENABLED): one of the brand's languages or English; left out, the brand's default. Ignored while off. */
  language: z.unknown().optional(),
  /** revise: the version Vizzy read. Needed for any change that names a slide by its place in it. */
  baseVersion: z.number().int().min(1).optional(),
  note: z.string().trim().max(L.note).optional(),
  /** revise: each checked on its own (revise.ts), so a bad one comes back as invalid_ops. */
  ops: z.array(z.unknown()).min(1).max(5).optional(),
});

export interface RaiseDeckDeps extends StoreDeps {
  draft?: Omit<DraftDeps, keyof StoreDeps>;
  revise?: Omit<ReviseDeps, keyof StoreDeps>;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  /** The cap table match's read for a copy's title (tests pass their own). */
  capTable?: CapMatchDeps;
  script?: Omit<ScriptDeps, keyof StoreDeps>;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });

/** The card the chat shows: slides, version and how many still need something; checks as its warnings. */
export function deckCard(doc: RaiseDoc): CanvasCard {
  const slides = doc.current.slides;
  return {
    kind: "raise_deck",
    id: doc.id,
    title: doc.title,
    subtitle: kindLabel(doc.audience, doc.stage),
    url: raiseDocHref(doc.id),
    stats: [
      { label: "slides", value: slides.length },
      { label: "version", value: doc.version, labelFirst: true },
      { label: "needs", value: slides.filter((s) => s.needs.length > 0).length },
    ],
    warnings: deckChecks({ audience: doc.audience, slides, language: doc.language }).length,
    note: CARD_NOTE,
    cta: CHAT_WORDS.cta,
  };
}

/**
 * What still needs something and how many checks: the end of every summary. After a draft with
 * RAISE_NUMBERS_ENABLED, each missing item the readers expect follows with what to do and its link,
 * so Vizzy can pass them on exactly.
 */
export function statusLine(doc: RaiseDoc, menu?: Drafted["menu"], now: Date = new Date(), canEdit = true): string {
  const slides = doc.current.slides;
  const waiting = slides.filter((s) => s.needs.length > 0).length;
  const what = [...new Set(slides.flatMap((s) => s.needs.map((n) => n.text)))].slice(0, 6).join(", ");
  const checks = deckChecks({ audience: doc.audience, slides, language: doc.language }).length;
  const asks: string[] = [];
  if (menu) {
    const view = evidenceView(menu.evidence, menu.measures, { now, canEdit });
    const missing = new Set(menu.evidence.missing.map((r) => `${r.section}|${r.key}`));
    for (const r of view.rows) {
      if (!missing.has(`${r.section}|${r.key}`) || asks.length >= 4) continue;
      const link = r.actions.find((a) => a.href)?.href;
      if (r.says || link) asks.push(CHAT_WORDS.missingItem(r.label, r.says, link));
    }
  }
  return [waiting ? CHAT_WORDS.needs(waiting, what) : CHAT_WORDS.noNeeds, ...asks, CHAT_WORDS.checks(checks), CHAT_WORDS.draftOnly].join(" ");
}

/**
 * The outcome, with what it saved for the canvas route's count (learning loops step 5): the deck
 * counts no made of its own, as it only gathers slides, and the words on them count under
 * raise_write where they are saved (draftDeck, reviseDeck). So a draft is `none`, and a revise that
 * saved a new version is `rewritten`: Vizzy's new words on a deck, never a deck counted twice.
 */
function saved(doc: RaiseDoc, summary: string, warnings: string[], what: CanvasSaved, capNotice?: string | null): CanvasAuthorOutcome {
  // The cap table tool couldn't be read: the summary, the warnings and the card each say the numbers went unchecked.
  const told = capNotice ? { summary: summary.includes(capNotice) ? summary : `${summary} ${capNotice}`, warnings: warnings.includes(capNotice) ? warnings : [...warnings, capNotice], card: { ...deckCard(doc), unchecked: capNotice }, capNotice } : null;
  return { ok: true, id: doc.id, status: "draft", url: raiseDocHref(doc.id), summary, warnings, card: deckCard(doc), saved: what, ...told };
}

export async function authorRaiseDeck({ ctx, input, brief }: CanvasAuthorArgs, deps: RaiseDeckDeps = {}): Promise<CanvasAuthorOutcome> {
  if (!isVizzyRaiseEnabled()) return refused(503, "unavailable");
  // Making and changing decks is for admins, from chat as on the page.
  if (ctx.role !== "admin") return refused(403, "forbidden");
  const parsed = RaiseDeckInput.safeParse(input);
  if (!parsed.success) return refused(400, "invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  const req = parsed.data;
  if (req.mode === "draft" && !req.audience) return refused(400, "invalid_input", ["audience: investor or lender"]);
  if (req.mode === "revise" && !req.ops) return refused(400, "invalid_input", ["ops: at least one change"]);
  if (req.mode === "copy" && !isRaiseReasonsEnabled()) return refused(503, "unavailable");
  if (req.mode === "copy" && (!req.fund || !req.scope?.docId)) return refused(400, "invalid_input", ["fund and scope.docId: the deck to copy and the fund it is for"]);
  if (req.mode === "script" && !isRaiseScriptsEnabled()) return refused(503, "unavailable");
  if (req.mode === "script" && !req.minutes) return refused(400, "invalid_input", ["minutes: 1 or 3"]);
  // Slides are named by their place in the version Vizzy read: without it, a slide number could
  // land on a different slide after someone moved them. Only a refresh names no slide.
  if (req.mode === "revise" && req.baseVersion === undefined && !onlyRefresh(req.ops ?? [])) {
    return refused(400, "invalid_input", ["baseVersion: read the deck first"]);
  }
  if (!(await canUseRaiseKit(ctx, deps))) return refused(403, "not_included");
  const limit = req.mode === "draft" ? DRAFT_LIMIT : req.mode === "copy" ? SAVE_LIMIT : req.mode === "script" ? REVISE_LIMIT : onlyRefresh(req.ops ?? []) ? NUMBERS_LIMIT : REVISE_LIMIT;
  if (await overLimit(ctx, limit, deps)) return refused(429, "rate_limited");

  if (req.mode === "copy") {
    if ((await countRaiseDocs(ctx, deps)) >= L.decks) return refused(409, "deck_limit");
    const tenant = await getTenantById(ctx.tenantId).catch(() => null);
    const sourceId = req.scope!.docId!;
    // The copy's title takes the fund's name: one of the brand's own cap table figures in it is refused (capTableMatch.ts).
    const source = await readRaiseDoc(ctx, sourceId, deps);
    const check = await capTableCheck(ctx, { places: [{ where: "fund", text: req.fund! }], before: source ? [{ where: "fund", text: source.title }] : [] }, { db: deps.db, ...deps.capTable });
    if (check.issues.length) return refused(422, check.issues[0]!.code, capTableIssueLines(check.issues));
    const r = await copyRaiseDoc(ctx, sourceId, { fund: req.fund!, companyId: req.companyId, look: defaultLookOf(tenant), by: "vizzy" }, deps);
    if (!r.ok) return refused(r.status, r.error === "not_found" ? "doc_not_found" : r.error);
    // Agent record (AGENT_RECORD_DECKS_ENABLED): the deck copied was kept, and the copy is Vizzy's draft.
    await closeDeckDraft(ctx, sourceId, { kind: "copied", version: () => readRaiseDoc(ctx, sourceId, deps).then((d) => d?.current ?? null) }, { db: deps.db });
    await recordDeckDraft(ctx, r.value, { db: deps.db });
    return saved(r.value, [CHAT_WORDS.copied(req.fund!, r.value.copyOf?.n ?? r.value.version), statusLine(r.value)].join(" "), [], "none", check.notice);
  }

  if (req.mode === "draft") {
    if ((await countRaiseDocs(ctx, deps)) >= L.decks) return refused(409, "deck_limit");
    // RAISE_DECK_LANGUAGES_ENABLED: a language the brand doesn't offer is refused with the ones it does, for Vizzy to say.
    const pick = isRaiseDeckLanguagesEnabled() ? pickDeckLanguage(await (deps.draft?.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null), req.language) : ({ ok: true, language: "en" } as const);
    if (!pick.ok) return refused(400, "language_not_offered", [`language: ${CHAT_WORDS.languagesOffered(pick.offered.map((c) => deckLanguageName(c)))}`]);
    const r = await draftDeck(
      ctx,
      { audience: req.audience!, stage: req.audience === "investor" ? req.stage : undefined, title: req.title, brief: clip(brief, 1500), by: "vizzy", language: pick.language },
      { db: deps.db, now: deps.now, ...deps.draft },
    );
    if (!r.ok) return refused(r.status, r.error, r.issues);
    const { doc, drafted, warnings, menu, capNotice } = r.value;
    await recordDeckDraft(ctx, doc, { db: deps.db });
    const first = CHAT_WORDS.drafted(doc.current.slides.length, kindLabel(doc.audience, doc.stage));
    return saved(doc, [first, ...(drafted ? [] : [CHAT_WORDS.outlineOnly]), statusLine(doc, menu, deps.now?.() ?? new Date())].join(" "), warnings, "none", capNotice);
  }

  if (req.mode === "script") {
    // The deck in view, or the newest. A script is kept on the deck and leaves its version alone.
    const docId = req.scope?.docId ?? (await listRaiseDocs(ctx, deps))[0]?.id;
    const doc = docId ? await readRaiseDoc(ctx, docId, deps) : null;
    if (!doc) return refused(404, "doc_not_found");
    const r = await writeScript(ctx, doc, { minutes: req.minutes!, ask: req.ask || null, by: "vizzy" }, { db: deps.db, now: deps.now, ...deps.script });
    if (!r.ok) return refused(r.status, r.error);
    const { doc: next, script } = r.value;
    // Counted made where it is saved (writeScript), so `none` here.
    return saved(next, CHAT_WORDS.scripted(script.minutes, script.words, script.fromVersion), scriptChecks(script, next, script.words), "none");
  }

  const ops = parseOps(req.ops!);
  if (!ops.ok) return refused(422, "invalid_ops", ops.issues);
  // The deck in view, or the newest.
  const docId = req.scope?.docId ?? (await listRaiseDocs(ctx, deps))[0]?.id;
  const doc = docId ? await readRaiseDoc(ctx, docId, deps) : null;
  if (!doc) return refused(404, "doc_not_found");
  // A refresh may leave the version out: it names no slide, so it works on the newest.
  const r = await reviseDeck(ctx, doc, { ops: ops.ops, baseVersion: req.baseVersion ?? doc.version, note: req.note }, { db: deps.db, now: deps.now, ...deps.revise });
  if (!r.ok) return refused(r.status, r.error, r.issues);
  const next = r.value.doc;
  if (!r.value.saved) return saved(next, !onlyRefresh(ops.ops) ? CHAT_WORDS.unchanged : r.value.warnings.length ? CHAT_WORDS.nothingNew : CHAT_WORDS.upToDate, r.value.warnings, "none");
  // Agent record (AGENT_RECORD_DECKS_ENABLED): only a version whose words changed is Vizzy's draft.
  await recordDeckChange(ctx, doc.current, next, { db: deps.db });
  const note = next.changes[0]?.note ?? "";
  return saved(next, [CHAT_WORDS.saved(next.version, note), statusLine(next)].join(" "), r.value.warnings, "rewritten", r.value.capNotice);
}

export const raiseDeckCanvasKind: CanvasKind<"raise_deck"> = {
  kind: "raise_deck",
  label: "Deck or lender pack",
  authorDraft: (args) => authorRaiseDeck(args),
};
