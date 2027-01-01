import { z } from "zod";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { pageLookOf } from "@/lib/looks/looks";
import { pageTokens } from "@/lib/looks/tokens";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { countAction } from "@/lib/plans/meter";
import { loadThemeInput, type ThemeInput } from "@/lib/raise/docs/theme";
import { BLOCK_KINDS, isBlockShown, isVizzyBlockKind, type Block, type BlockKind, type PageDraft } from "@/lib/sites/blocks/schema";
import { isVizzySitesEnabled } from "@/lib/sites/flags";
import { getSitePage } from "@/lib/sites/pages/service";
import { pageViewUrl } from "@/lib/sites/pages/search";
import { changeIdeaPage } from "@/lib/sites/vizzy/change";
import { planPage, type PagePlan } from "@/lib/sites/vizzy/plan";
import { gatherPageSources } from "@/lib/sites/vizzy/sources";
import { CARD_WORDS, OUTLINE_WORDS, SAY_WORDS } from "@/lib/sites/vizzy/words";
import { writeIdeaPage, type WriteDeps } from "@/lib/sites/vizzy/write";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import type { PageCheck, SitePage } from "@/lib/types/sitePage";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind, CanvasLookPreview, CanvasOutlineRow, CanvasSaved } from "../types";

/**
 * The `site_page` canvas kind (VIZZY_SITES_ENABLED): Vizzy plans an idea's page (`plan`, free:
 * no model call and nothing saved), writes it as the page's draft (`write`, one Vizzy build), and
 * changes one block's words or the look (`change`; a block is 2 credits, a look is free). Every
 * save is a draft: the live page changes only when a person publishes, and Vizzy never does.
 *
 * Admins only, as the editor is: a token without a role fails closed. Every call also asks the
 * brand's plan (brandCanUse site_build) and its limits, since writing and changing are model calls
 * and even a plan reads the brand's knowledge. The brand comes from the signed token, and the idea
 * is looked up through it, so another brand's idea is simply not found.
 */

/** Plans from one brand: each reads the brand's knowledge, with no model call. */
export const PAGE_PLAN_LIMIT: RateLimitConfig = { prefix: "sites_vizzy_plan", burstLimit: 6, hourlyLimit: 60 };
/** Whole drafts from one brand: each one model call, and a rewrite of fields that fail the floor. */
export const PAGE_WRITE_LIMIT: RateLimitConfig = { prefix: "sites_vizzy_write", burstLimit: 3, hourlyLimit: 10 };
/** Block or look changes from one brand. */
export const PAGE_CHANGE_LIMIT: RateLimitConfig = { prefix: "sites_vizzy_change", burstLimit: 6, hourlyLimit: 30 };

const CampaignId = z.string().trim().min(1).max(200);

const SitePageInput = z.object({
  scope: z.object({ kind: z.literal("site_page").optional(), campaignId: CampaignId }).optional(),
  /** The same idea, when the agent sends it beside the scope rather than in it. */
  campaignId: CampaignId.optional(),
  mode: z.enum(["plan", "write", "change"]),
  /** write: the look picked; change: a new look, with no model call. */
  look: z.enum(PAGE_LOOK_KEYS).optional(),
  /** The person's own words (a note on the plan, or what to change in a block): untrusted, fenced where used. */
  ask: z.string().trim().max(1000).optional(),
  /** write: the person pressed Replace the draft. */
  replace: z.boolean().optional(),
  /** change: the block to change: one of the six Vizzy writes (block_not_vizzy for the others). */
  block: z.enum(BLOCK_KINDS).optional(),
});

export interface SitePageDeps extends WriteDeps {
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  /** The readable check for a look in the brand's colours (tests pass their own). */
  readable?: (key: PageLookKey) => boolean;
  /** Counts a paid action once it finished (tests pass their own). */
  counted?: (ctx: TenantContext, action: "page_block_change") => Promise<void>;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });

const lookName = (key: PageLookKey) => pageLookOf(key)?.label ?? key;
const blockName = (kind: BlockKind) => SITE_EDITOR_WORDS.blocks[kind];
const clipNote = (ask: string | undefined) => (ask ? ask.replace(/\s+/g, " ").slice(0, 300).trim() : "");

/** What one block of a draft says, in a few words, for the drafted card. */
function blockSays(block: Block): string {
  if (!isBlockShown(block)) return OUTLINE_WORDS.hidden;
  switch (block.kind) {
    case "hero":
      return block.heading;
    case "waitlist":
      return block.heading || block.line;
    case "count":
      return block.line;
    case "proof":
      return OUTLINE_WORDS.quotes(block.quotes.filter((q) => q.quote).length);
    case "faq":
      return OUTLINE_WORDS.questions(block.items.filter((q) => q.question && q.answer).length);
    case "footer":
      return block.line;
    case "problem":
      return block.heading;
    case "how_it_works":
      return OUTLINE_WORDS.steps(block.steps.filter((s) => s.title).length);
    case "benefits":
      return OUTLINE_WORDS.items(block.items.filter((i) => i.title).length);
    case "leaderboard":
    case "status_check":
      return block.heading || block.line;
    case "image_band":
      return block.caption || OUTLINE_WORDS.picture;
  }
}

/**
 * Whether visitors see a block: as isBlockShown, and a Leaderboard not while the checks say its
 * idea has no leaderboard (the draft alone can't tell).
 */
const showsWith = (checks: readonly PageCheck[]) => (b: Block) =>
  isBlockShown(b) && !(b.kind === "leaderboard" && checks.some((c) => c.code === "leaderboard" && c.blockId === b.id));

export function draftOutline(draft: PageDraft, checks: readonly PageCheck[] = []): CanvasOutlineRow[] {
  const shows = showsWith(checks);
  return draft.blocks.map((b) => ({ name: blockName(b.kind), says: (shows(b) ? blockSays(b) : OUTLINE_WORDS.hidden).slice(0, 120), shown: shows(b) }));
}

/** A look drawn small in the brand's colours, or nothing when it can't be worked out. */
export function lookPreview(theme: ThemeInput, key: PageLookKey): CanvasLookPreview | undefined {
  const t = pageTokens(theme, key);
  if (!t) return undefined;
  const { ground, surface, ink, muted, link, button, band, border, hairline, radius, buttonRadius, headingFont, bodyFont, headingWeight, headlineUpper } = t;
  return { ground, surface, ink, muted, link, button: { ...button }, band: { ...band }, border, hairline, radius, buttonRadius, headingFont, bodyFont, headingWeight, headlineUpper };
}

/** The plan's card: the six blocks with what each will say, and the looks dealt, each drawn small. */
export function planCard(plan: PagePlan, note: string, preview: (key: PageLookKey) => CanvasLookPreview | undefined = () => undefined): CanvasCard {
  return {
    kind: "site_page",
    id: plan.campaignId,
    title: CARD_WORDS.planTitle(plan.idea),
    url: pageViewUrl(plan.campaignId),
    stats: [],
    warnings: 0,
    note: plan.replaces ? CARD_WORDS.replaceNote : CARD_WORDS.cost,
    cta: CARD_WORDS.open,
    outline: plan.blocks.map((b) => ({ name: b.name, says: b.says, shown: b.shown })),
    choice: {
      idea: plan.idea,
      looks: plan.looks.map((l) => {
        const drawn = preview(l.key);
        return { key: l.key, label: l.label, reason: l.reason, ...(drawn ? { preview: drawn } : {}) };
      }),
      replaces: plan.replaces,
      ...(note ? { note } : {}),
    },
  };
}

/** A drafted or changed page's card: its look, its blocks and the checks it needs. */
export function pageCard(page: SitePage, title: string, checks: readonly PageCheck[]): CanvasCard {
  return {
    kind: "site_page",
    id: page.campaignId,
    title,
    subtitle: `${lookName(page.draft.look)} look`,
    url: pageViewUrl(page.campaignId),
    // The checks are read as words ("1 check to fix"), so the card's generic warning line stays off.
    stats: [
      { label: "blocks shown", value: page.draft.blocks.filter(showsWith(checks)).length },
      { label: "", value: checks.length ? CARD_WORDS.checks(checks.length) : CARD_WORDS.checksClear },
    ],
    warnings: 0,
    note: CARD_WORDS.draftNote,
    cta: CARD_WORDS.open,
    outline: draftOutline(page.draft, checks),
  };
}

function saved(page: SitePage, card: CanvasCard, summary: string, what: CanvasSaved): CanvasAuthorOutcome {
  return { ok: true, id: page.campaignId, status: "draft", url: pageViewUrl(page.campaignId), summary, warnings: [], card, saved: what };
}

export async function authorSitePage({ ctx, input }: CanvasAuthorArgs, deps: SitePageDeps = {}): Promise<CanvasAuthorOutcome> {
  if (!isVizzySitesEnabled()) return refused(503, "unavailable");
  // Writing and changing a page is for admins, from chat as in the editor.
  if (ctx.role !== "admin") return refused(403, "forbidden");
  const parsed = SitePageInput.safeParse(input);
  if (!parsed.success) return refused(400, "invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  const req = parsed.data;
  const campaignId = req.scope?.campaignId ?? req.campaignId;
  if (!campaignId) return refused(400, "invalid_input", ["scope.campaignId: the idea whose page this is"]);
  // A draft is written in a look someone named: the one picked on the plan, or asked for in the chat.
  if (req.mode === "write" && !req.look) return refused(400, "invalid_input", ["look: one of the plan's looks"]);
  if (req.mode === "change" && !req.block && !req.look) return refused(400, "invalid_input", ["block or look: what to change"]);
  if (req.mode === "change" && req.block && !req.ask) return refused(400, "invalid_input", ["ask: what should change in the block"]);
  // The blocks a person adds in the full editor are theirs to write: Vizzy changes the six it writes.
  const vizzyBlock = req.block && isVizzyBlockKind(req.block) ? req.block : null;
  if (req.mode === "change" && req.block && !vizzyBlock) return refused(400, "block_not_vizzy");
  if (!(await (deps.granted ?? ((c) => brandCanUse(c, "site_build")))(ctx))) return refused(403, "not_included");
  const limit = req.mode === "plan" ? PAGE_PLAN_LIMIT : req.mode === "write" ? PAGE_WRITE_LIMIT : PAGE_CHANGE_LIMIT;
  if (await (deps.limited ?? ((c, l) => isRateLimited(`tenant:${c.tenantId}`, l, { db: deps.db })))(ctx, limit)) return refused(429, "rate_limited");

  if (req.mode === "plan") {
    const gathered = await gatherPageSources(ctx, campaignId, deps);
    if (!gathered.ok) return refused(gathered.status, gathered.error);
    const sources = gathered.value;
    const page = await getSitePage(ctx, campaignId, deps);
    const theme = await (deps.theme ?? ((c, t) => loadThemeInput(c, { loadTenant: async () => t })))(ctx, sources.tenant);
    const plan = planPage(sources, page, theme, deps.readable);
    const note = clipNote(req.ask);
    const hidden = plan.blocks.filter((b) => !b.shown && !b.kept && b.kind !== "count").map((b) => b.name);
    const kept = plan.blocks.filter((b) => b.kept).map((b) => b.name);
    const summary = plan.looks.length
      ? [SAY_WORDS.planned(plan.idea, plan.looks.map((l) => l.label), hidden, kept), ...(plan.replaces ? [SAY_WORDS.plannedReplaces] : []), ...(note ? [SAY_WORDS.note(note)] : [])].join(" ")
      : SAY_WORDS.noLooks;
    return { ok: true, id: campaignId, status: "plan", url: pageViewUrl(campaignId), summary, warnings: [], card: planCard(plan, note, (key) => lookPreview(theme, key)), saved: "none" };
  }

  if (req.mode === "write") {
    const r = await writeIdeaPage(ctx, { campaignId, look: req.look!, ask: req.ask, replace: req.replace }, deps);
    if (!r.ok) return refused(r.status, r.error);
    const { page, idea, created, checks, floor, leftOut } = r.value;
    const summary = [
      SAY_WORDS.drafted(idea, lookName(page.draft.look), checks.length),
      ...(floor.droppedQuotes.length ? [SAY_WORDS.droppedQuotes(floor.droppedQuotes.length)] : []),
      ...(floor.fellBack.length ? [SAY_WORDS.fellBack] : []),
      ...(leftOut.length ? [SAY_WORDS.leftOut(leftOut)] : []),
    ].join(" ");
    // A new page is a new draft; a draft written over is Vizzy's new words on one already there.
    return saved(page, pageCard(page, CARD_WORDS.drafted(idea), checks), summary, created ? "created" : "rewritten");
  }

  const r = await changeIdeaPage(ctx, { campaignId, block: vizzyBlock, ask: req.ask, look: vizzyBlock ? null : req.look }, deps);
  if (!r.ok) return refused(r.status, r.error);
  const { page, idea, what, block, changed, checks, leftOut } = r.value;
  if (what === "look") {
    const look = lookName(page.draft.look);
    const card = pageCard(page, changed ? CARD_WORDS.lookChanged(look, idea) : CARD_WORDS.lookSame(look, idea), checks);
    return saved(page, card, changed ? SAY_WORDS.lookChanged(look, idea) : SAY_WORDS.lookSame(look, idea), changed ? "rewritten" : "none");
  }
  const name = blockName(block!);
  const but = leftOut.length ? ` ${SAY_WORDS.leftOut(leftOut)}` : "";
  if (!changed) return saved(page, pageCard(page, CARD_WORDS.unchanged(name, idea), checks), `${SAY_WORDS.unchanged(name)}${but}`, "none");
  // A block change is one paid action, counted once it saved: never for a refusal, a failure or the same words.
  await (deps.counted ?? ((c, a) => countAction(c, a, 1, { db: deps.db })))(ctx, "page_block_change").catch(() => undefined);
  return saved(page, pageCard(page, CARD_WORDS.changed(name, idea), checks), `${SAY_WORDS.changed(name, idea, checks.length)}${but}`, "rewritten");
}

export const sitePageCanvasKind: CanvasKind<"site_page"> = {
  kind: "site_page",
  label: "An idea's page",
  authorDraft: (args) => authorSitePage(args),
};
