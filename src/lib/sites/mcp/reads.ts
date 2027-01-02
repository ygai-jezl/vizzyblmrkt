import { z } from "zod";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { readIdeaAudience } from "@/lib/ideas/audience";
import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { offerOf, offerToTell } from "@/lib/ideas/offer";
import { GOAL_WORDS, TONE_WORDS } from "@/lib/ideas/strategyWords";
import { IDEA_STATUS_LABEL } from "@/lib/ideas/words";
import { ideaSignals } from "@/lib/ideas/signalsView";
import { isUnchecked } from "@/lib/ideas/wordsKey";
import { lookViewOf } from "@/lib/looks/view";
import { pageLookOf } from "@/lib/looks/looks";
import { NO_LOOK_YET } from "@/lib/looks/words";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import { platformOrigin } from "@/lib/platform/origin";
import { loadThemeInput } from "@/lib/raise/docs/theme";
import { readBrandMap, type BrandMapRead } from "@/lib/brandMap/store";
import { searchBrand, type SearchHit } from "@/lib/search/query";
import type { SearchKind } from "@/lib/search/types";
import { forTenant, getPageTakedown } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { resolveProductName, STARTING_TARGET, strategyPicks, type Campaign } from "@/lib/types/campaign";
import type { LaunchPage } from "@/lib/types/launchPage";
import { isClosed } from "@/lib/waitlist/closed";
import { isSearchEnabled } from "@/lib/search/flags";
import { isBlockShown, type Block } from "../blocks/schema";
import { isSitesBlocksEnabled, isSitesFullEditorEnabled, isSitesLooksEnabled, isSitesPagesEnabled, isSitesPublishEnabled } from "../flags";
import { getSitePageVersion } from "../pages/service";
import { pageAddress } from "../pages/paths";
import { pageOrigins } from "../origins";
import { pageStatus } from "../launchPages";
import { currentPageKey } from "../pageKeys";
import { pageResults } from "../pageResults";
import { sitesDone, sitesRefuse, sitesTool, type SitesAnswer, type SitesCall, type SitesTool } from "./tools";
import { SITES_AUDIENCE_FROM, SITES_READ_WORDS as W, SITES_TONE_FROM } from "./words";
import { brandPageAddresses } from "../tagVerify";

/**
 * The Sites read tools (slice 4): the brand, its look, its ideas, an idea's waitlist and its
 * page's results, and search over what the brand wrote, for the key's brand only. Brand content
 * and totals: never a person's name, contact details or answers, and never the idea's sender
 * addresses. Each says plainly when its own switch is off.
 */

/**
 * The search kinds an editor may read: what the brand wrote, and the pages and files its programmes
 * read (knowledge, but never a file read from Google Drive: siteMayShow), never people, private
 * papers, competitors' articles or research from outside (Google results, imported files, Search
 * Console terms), so a page never takes another business's words or figures as the brand's own.
 */
export const SITE_SEARCH_KINDS = [
  "article",
  "newsletter",
  "ebook",
  "post",
  "idea_board",
  "brand_kit",
  "subject",
  "situation",
  "question",
  "note",
  "knowledge",
  "image",
  // The idea pages' live words (SITES_BLOCKS_ENABLED): what visitors already read on the brand's pages.
  "page",
] as const satisfies readonly SearchKind[];

/** Kinds that hold what the brand's programmes read rather than what the brand wrote: marked so in each hit. */
const READ_KINDS: ReadonlySet<string> = new Set(["knowledge"]);

/**
 * Hits asked of search: as many as it ranks anyway (it reranks its first 20 whatever the limit), so
 * leaving some out still fills the answer, in the same order.
 */
const SITE_SEARCH_POOL = 20;

/**
 * Whether an outside editor may see a hit. Knowledge read from Google Drive stays in the app: Vizzy
 * and drafts use its text, a site never does. Told by the source's own ticket (a knowledge hit's ref),
 * so a hit whose source is gone is left out too.
 */
async function siteMayShow(call: SitesCall, hit: SearchHit): Promise<boolean> {
  if (hit.kind !== "knowledge") return true;
  const source = await forTenant(call.ctx, dbOf(call)).ingestionTickets.getById(hit.ref);
  return Boolean(source) && source!.source !== "google_drive";
}

const IdeaId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "an idea's id, from list_ideas");

const dbOf = (call: SitesCall): FirestoreLike | undefined => call.deps.regionDb?.(call.ctx.region);
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const cap = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);

/** An idea the key's brand has, that pages are for (a link only list has none). Null otherwise. */
export async function ideaOf(call: SitesCall, id: string): Promise<Campaign | null> {
  if (id === "." || id === ".." || /^__.*__$/.test(id)) return null;
  const c = await forTenant(call.ctx, dbOf(call)).campaigns.getById(id);
  return c && !c.linkOnly ? c : null;
}

/** The brand as the key read it, its uploaded fonts, and no logo (the tools never send one). */
const themeDeps = (call: SitesCall) => ({ loadTenant: async () => call.brand, logos: async () => [], ...(call.deps.brandFonts ? { fonts: call.deps.brandFonts } : {}) });

const missing = (): SitesAnswer => sitesRefuse(404, "not_found", W.ideaMissing);

export async function pagesOf(call: SitesCall, campaignId: string): Promise<LaunchPage[]> {
  return forTenant(call.ctx, dbOf(call))
    .launchPages.find({ where: [["campaignId", "==", campaignId]], limit: 80 })
    .catch(() => [] as LaunchPage[]);
}

export const pageLine = (p: LaunchPage) => ({ url: p.url, connected: p.connected, status: pageStatus(p), checkedOn: day(p.lastCheck?.at), lastVisitOn: day(p.lastVisitAt) });

/**
 * An idea as an editor reads it: its words and plan, never its sender addresses or who set what.
 * `hasPage` (SITES_BLOCKS_ENABLED): whether a page made from blocks is live at its address.
 */
function ideaLine(c: Campaign, hasPage?: boolean) {
  return {
    id: c.id,
    name: c.waitlistName,
    product: c.productName ?? null,
    kind: c.idea?.justAList ? "list" : "idea",
    status: c.idea?.status ? IDEA_STATUS_LABEL[c.idea.status] : null,
    closed: isClosed(c),
    startedOn: day(c.createdAt),
    ...(hasPage === undefined ? {} : { hasPage }),
  };
}

/**
 * The idea's page made from blocks at its own address (SITES_BLOCKS_ENABLED; off: undefined, so the
 * answer is as before): its live version, look and address, whether the draft has changes since,
 * and what visitors see there now. Null before Make a page. Never the draft's words: get the live
 * words from search_brand (kind page). With SITES_FULL_EDITOR_ENABLED, also `blocks`: the live
 * page's blocks in order, each with its kind and whether it shows (null before the first publish),
 * so an agent knows what the page holds without its words. A block shows when it is on and has its
 * words, Count when the idea shows counts, and a Leaderboard when the idea has a leaderboard; Count
 * and a Leaderboard still wait for someone to join or bring someone in.
 */
function blockShows(b: Block, c: Campaign): boolean {
  if (!isBlockShown(b)) return false;
  if (b.kind === "count") return !c.hideCounts;
  if (b.kind === "leaderboard") return c.usesLeaderboard && c.leaderboardLength > 0;
  return true;
}

async function hostedPageOf(call: SitesCall, c: Campaign) {
  if (!isSitesBlocksEnabled()) return undefined;
  const page = await forTenant(call.ctx, dbOf(call)).sitePages.getById(c.id).catch(() => null);
  if (!page) return null;
  const takenDown = isSitesPublishEnabled() && Boolean(await getPageTakedown(call.ctx.tenantId, c.id, call.deps.controlDb).catch(() => null));
  // The address shows the live page for every status but Exploring, which keeps the sign up page.
  const visitorsSee = takenDown ? "not_available" : page.liveVersion && c.idea?.status !== "exploring" ? "this_page" : "signup_page";
  const live = isSitesFullEditorEnabled() && page.liveVersion ? await getSitePageVersion(call.ctx, c.id, page.liveVersion, { db: dbOf(call) }).catch(() => null) : null;
  return {
    liveVersion: page.liveVersion,
    liveSince: day(page.liveSince),
    look: page.draft.look,
    address: pageAddress(platformOrigin() || call.origin, call.ctx.tenantId, c.id),
    draftChanged: page.draftChanged,
    visitorsSee,
    takenDown,
    ...(isSitesFullEditorEnabled() ? { blocks: live ? live.draft.blocks.map((b) => ({ kind: b.kind, shows: blockShows(b, c) })) : null } : {}),
  };
}

// get_brand -------------------------------------------------------------------------------------

const getBrand = sitesTool({
  name: "get_brand",
  title: "Read the brand",
  description: "The brand's name, its voice, its colours and fonts, what it is and isn't from its brand map, the words it avoids, and its privacy policy address. Read it before writing a page.",
  kind: "read",
  input: z.object({}).strict(),
  run: async (call) => {
    const brand = call.brand;
    const { tenant: _t, ...theme } = await loadThemeInput(call.ctx, themeDeps(call));
    const view = lookViewOf(theme, brand, call.origin);
    const map = await readBrandMap(call.ctx, dbOf(call)).catch((): BrandMapRead => ({ state: "unreadable" }));
    const identity = map.state === "ok" ? map.map.identity : null;
    const palette = (brand.brandKit?.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c.hex ?? "")).slice(0, 12);
    return sitesDone({
      name: brand.tenantName,
      voice: cap(resolveBrandVoiceText({ tenantBrandVoice: brand.brandVoice }), 4000) ?? W.noVoice,
      colour: view.colour,
      palette: palette.map((c) => ({ hex: c.hex, name: c.name?.trim().slice(0, 60) || null })),
      fonts: view.fonts,
      map: identity
        ? {
            name: identity.name || brand.tenantName,
            category: identity.category || null,
            statement: identity.statement || null,
            isNot: identity.isNot,
            avoid: identity.avoid.map((a) => ({ term: a.term, useInstead: a.useInstead })),
            site: identity.site || null,
            subjects: map.state === "ok" ? map.map.subjects.slice(0, 12).map((s) => s.name) : [],
          }
        : null,
      ...(identity ? {} : { noMap: W.noMap }),
      privacyPolicy: brand.emailSenderConfig?.privacyPolicyUrl?.trim() || null,
    });
  },
});

// get_look --------------------------------------------------------------------------------------

const getLook = sitesTool({
  name: "get_look",
  title: "Read the brand's look",
  description: "The look the brand picked for its pages (one of six), what each look is like, the colour and fonts they use, and the public links to its CSS and tokens once one is picked.",
  kind: "read",
  input: z.object({}).strict(),
  run: async (call) => {
    if (!isSitesLooksEnabled()) return sitesDone({ look: null, off: W.lookOff });
    const brand = call.brand;
    const { tenant: _t, ...theme } = await loadThemeInput(call.ctx, themeDeps(call));
    const view = lookViewOf(theme, brand, call.origin);
    const picked = view.key ? pageLookOf(view.key)! : null;
    return sitesDone({
      look: picked ? { key: picked.key, label: picked.label, line: picked.line } : null,
      ...(picked ? { use: W.lookUse } : { noLook: NO_LOOK_YET }),
      looks: view.choices.map((c) => ({ key: c.key, label: c.label, line: c.line })),
      colour: view.colour,
      fonts: view.fonts,
      links: view.links,
    });
  },
});

// list_ideas, get_idea --------------------------------------------------------------------------

const listIdeas = sitesTool({
  name: "list_ideas",
  title: "List the brand's ideas",
  description:
    "The brand's ideas and sign up lists, newest first, with their status, whether they still take sign ups, and whether a page made from blocks is live at the idea's address (hasPage). Closed ones only when asked.",
  kind: "read",
  input: z.object({ include_closed: z.boolean().optional().describe("Include ideas that take no new sign ups.") }).strict(),
  run: async (call, args) => {
    const rows = await forTenant(call.ctx, dbOf(call)).campaigns.find({ orderBy: [["createdAt", "desc"]], limit: 100 });
    const shown = rows.filter((c) => !c.linkOnly && (args.include_closed || !isClosed(c))).slice(0, 50);
    // Which have a live page from blocks, in one read (SITES_BLOCKS_ENABLED).
    const live = isSitesBlocksEnabled()
      ? new Set((await forTenant(call.ctx, dbOf(call)).sitePages.find({ limit: 200 }).catch(() => [])).filter((p) => p.liveVersion).map((p) => p.campaignId))
      : null;
    return sitesDone({ ideas: shown.map((c) => ideaLine(c, live ? live.has(c.id) : undefined)), count: shown.length });
  },
});

const getIdea = sitesTool({
  name: "get_idea",
  title: "Read an idea",
  description:
    "One idea in full: what the team expects and for whom, what it is, its price and the claims it can and can't prove (lines, where the idea says), its goal, who it's for and its tone in plain words with where each came from, its languages, the pages connected to it with their last check, and its page made from blocks (hostedPage): the live version, its look and address, whether the draft has changes, what visitors see there now, and, where it has them, the live page's blocks in order (each one's kind and whether it shows: Count only when the idea shows counts, a Leaderboard only when the idea has a leaderboard). Where this copy counts what happens after people join, signals has how many took each of the idea's own steps, how its yes is going and the answers to its questions added up, each number with its meaning: how many, never who.",
  kind: "read",
  input: z.object({ idea: IdeaId.describe("The idea's id, from list_ideas.") }).strict(),
  run: async (call, args) => {
    const c = await ideaOf(call, args.idea);
    if (!c) return missing();
    const [pages, hostedPage, { audience, unread }, signals] = await Promise.all([
      pagesOf(call, c.id),
      hostedPageOf(call, c),
      readIdeaAudience(call.ctx, c, dbOf(call)),
      ideaSignals(call.ctx, c, dbOf(call)),
    ]);
    const s = c.strategy;
    const tone = strategyPicks(s).brandTone;
    // An idea's own lines (IDEA_OFFER_ENABLED). Its yes comes before the target Settings had: one somebody
    // typed there stands until it says, and the one every idea started with is nobody's. A plain list keeps its target.
    const saysYes = isIdeaOfferEnabled() && !c.idea?.justAList;
    const typed = s?.targetCount ?? null;
    const target = saysYes ? (offerOf(c)?.yes?.count ?? (typed === STARTING_TARGET ? null : typed)) : typed;
    // Lines that say only who it's for still say when nobody has looked at them.
    const unchecked = isUnchecked(offerOf(c), resolveProductName(c));
    const lines = offerToTell(c) ?? (unchecked ? { what: null, price: null, proven: [], unproven: [] } : null);
    return sitesDone({
      ...ideaLine(c, hostedPage === undefined ? undefined : Boolean(hostedPage?.liveVersion)),
      hypothesis: c.idea?.hypothesis ?? null,
      outcome: c.idea?.outcome ?? null,
      ...(lines
        ? {
            lines: {
              what: lines.what,
              price: lines.price,
              proven: lines.proven,
              notProven: lines.unproven,
              use: W.linesUse,
              ...(lines.unproven.length ? { notProvenUse: W.notProvenUse } : {}),
              ...(unchecked ? { notChecked: W.notChecked } : {}),
            },
          }
        : {}),
      plan: {
        goal: s ? GOAL_WORDS[s.campaignGoal] : null,
        target,
        ...(saysYes && target !== null ? { targetUse: W.targetUse } : {}),
        audience: audience?.words.join("; ") ?? null,
        audienceFrom: SITES_AUDIENCE_FROM[unread ? "unread" : (audience?.from ?? "nobody")],
        tone: tone ? TONE_WORDS[tone] : null,
        toneFrom: SITES_TONE_FROM[tone ? "idea" : "brand"],
        toneNotes: cap(s?.customToneInstructions, 1000),
        language: s?.defaultLocale ?? null,
        languages: s?.supportedLocales ?? [],
      },
      pages: pages.map(pageLine),
      ...(hostedPage === undefined ? {} : { hostedPage }),
      ...(signals ? { signals } : {}),
    });
  },
});

// get_waitlist ----------------------------------------------------------------------------------

const getWaitlist = sitesTool({
  name: "get_waitlist",
  title: "Read an idea's waitlist",
  description: "What the idea's waitlist asks for (email, phone, names, its questions), whether it is open, its page key if it has one, and the sites it takes sign ups from. get_page_kit gives the code to put it on a page.",
  kind: "read",
  input: z.object({ idea: IdeaId.describe("The idea's id, from list_ideas.") }).strict(),
  run: async (call, args) => {
    const c = await ideaOf(call, args.idea);
    if (!c) return missing();
    const key = await currentPageKey(call.ctx, c.id, { db: dbOf(call) }).catch(() => null);
    const origins = pageOrigins(brandPageAddresses(call.brand), [platformOrigin(), call.origin]);
    return sitesDone({
      idea: c.id,
      name: c.waitlistName,
      open: !isClosed(c),
      asks: c.requiredContactDetail,
      names: c.usesFirstnameLastname,
      questions: c.questions.map((q) => ({
        question: q.question_value,
        options: q.answer_value ?? null,
        optional: q.optional,
        ...(q.ask && q.answer_value ? { answeredWith: q.ask === "price" ? W.askPrice : W.askSeveral } : {}),
      })),
      leaderboard: c.usesLeaderboard,
      pageKey: key ? key.keyId : null,
      ...(key ? {} : { noPageKey: W.noPageKey }),
      sites: origins,
      ...(origins.length ? {} : { noSites: W.noOrigins }),
    });
  },
});

// get_page_results ------------------------------------------------------------------------------

const getPageResults = sitesTool({
  name: "get_page_results",
  title: "Read how an idea's pages are doing",
  description: "Visits, sign ups and the sign up rate on the idea's pages over the last 7 or 30 days, per page and per source, each number explained. Totals only, never who signed up.",
  kind: "read",
  input: z.object({ idea: IdeaId.describe("The idea's id, from list_ideas."), days: z.union([z.literal(7), z.literal(30)]).default(7).describe("7 or 30.") }).strict(),
  run: async (call, args) => {
    if (!isSitesPagesEnabled()) return sitesDone({ results: null, off: W.pagesOff });
    const c = await ideaOf(call, args.idea);
    if (!c) return missing();
    const origins = pageOrigins(brandPageAddresses(call.brand), [platformOrigin(), call.origin]);
    const r = await pageResults(call.ctx, c.id, args.days, { db: dbOf(call), origins });
    const body: Record<string, unknown> = { ...r, name: c.waitlistName };
    return sitesDone({ ...body, meanings: meaningsOf(numberKeys(body)) });
  },
});

// search_brand ----------------------------------------------------------------------------------

const searchBrandTool = sitesTool({
  name: "search_brand",
  title: "Search what the brand wrote",
  description:
    "Search the brand's articles, posts, brand map and ideas, and the pages and files it reads from, for words or a meaning, for facts and phrases to use on a page. Never searches people, competitors or outside research.",
  kind: "read",
  input: z
    .object({
      query: z.string().trim().min(1).max(200).describe("Words or a question."),
      limit: z.number().int().min(1).max(10).optional().describe("At most 10; 5 when left out."),
    })
    .strict(),
  run: async (call, args) => {
    if (!isSearchEnabled()) return sitesDone({ hits: [], off: W.searchOff });
    // The kinds are fixed here, so no people kinds are ever asked for. No viewer: an outside editor
    // borrows no connection's grant (Vizzy's included), so no connection's searches come back.
    const out = await searchBrand(
      call.ctx,
      args.query,
      { kinds: [...SITE_SEARCH_KINDS], limit: SITE_SEARCH_POOL },
      { db: dbOf(call), controlDb: call.deps.controlDb, regionDb: call.deps.regionDb },
    );
    if (!out.ok) return sitesDone({ hits: [], off: out.error === "search_disabled" ? W.searchOff : W.searchNotGranted });
    // Only the kinds asked for, and never a file read from Google Drive: up to the limit, in rank order.
    // Each knowledge hit's source is read at once, not one after another. A source that can't be read
    // is left out, as a missing one is, and the other hits still come back.
    const asked = out.result.hits.filter((h) => (SITE_SEARCH_KINDS as readonly string[]).includes(h.kind));
    const shown = await Promise.all(asked.map((h) => siteMayShow(call, h).catch(() => false)));
    const hits: SearchHit[] = asked.filter((_, i) => shown[i]).slice(0, args.limit ?? 5);
    return sitesDone({
      hits: hits.map((h) => ({ kind: h.kind, by: READ_KINDS.has(h.kind) ? "read" : "brand", title: h.title, snippet: h.snippet, url: h.url })),
      about: W.searchRead,
    });
  },
});

/** The read tools, in the order tools/list gives them. */
export const SITES_READ_TOOLS: readonly SitesTool[] = [getBrand, getLook, listIdeas, getIdea, getWaitlist, getPageResults, searchBrandTool];
