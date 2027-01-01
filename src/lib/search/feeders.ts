import { forTenant } from "@/lib/tenant";
import { brandMapRecords, type BrandMapRecordStore } from "@/lib/tenant/brandMapRecords";
import { readKnowledgeChunkTexts } from "@/lib/tenant/knowledge";
import { getTenantById } from "@/lib/tenant/registry";
import { listContentPlans, listIdeaItems, listTemplates } from "@/lib/tenant/workspaceContent";
import type { TenantContext } from "@/lib/tenant/types";
import { listNotes } from "@/lib/brandNotes/store";
import { listImports } from "@/lib/brandMap/imports";
import { listCompetitors } from "@/lib/competitors/store";
import { listSearchableArticles } from "@/lib/competitors/articles";
import { readArticlesForSearch } from "@/lib/publishers/articleStore";
import { MAX_WATCHED } from "@/lib/plans/limits";
import { parsePublisher } from "@/lib/types/publisher";
import { isBrandSignalsEnabled } from "@/lib/signals/flags";
import { marketLabel } from "@/lib/signals/markets";
import { readySignals } from "@/lib/signals/store";
import type { BrandSignal } from "@/lib/types/brandSignal";
import type { LearnedEntry } from "@/lib/types/autopilot";
import { isAutopilotLearningEnabled } from "@/lib/autopilot/flags";
import { learnedLine, listLearned } from "@/lib/autopilot/learned";
import { listLifecycleJourneys } from "@/lib/lifecycle/service";
import { latestUsableMap } from "@/lib/connect/repoAnalysis";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { raiseDocStub } from "@/lib/raise/docs/search";
import { listDecksForSearch } from "@/lib/raise/docs/store";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { applicationStub } from "@/lib/raise/applications/search";
import { listApplications } from "@/lib/raise/applications/store";
import { isConnectorsSearchTextEnabled } from "@/lib/connectors/flags";
import { rolledId, searchTextRef, siteName } from "@/lib/connectors/keys";
import { searchConsoleManifest } from "@/lib/connectors/manifests/searchConsole";
import { daysIn, dayWords, isoWeekOf } from "@/lib/connectors/period";
import { compareRows, readSnapshot } from "@/lib/connectors/snapshots";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { MetricSnapshot, SnapshotRow } from "@/lib/types/metricSnapshot";
import type { Broadcast } from "@/lib/types/broadcast";
import type { BrandAuthor } from "@/lib/types/brandAuthor";
import type { BrandMapImport, BrandMapStoredRecord } from "@/lib/types/brandMapRecords";
import type { BrandNote } from "@/lib/types/brandNote";
import type { Competitor, CompetitorArticle } from "@/lib/types/competitor";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { IdeaItem } from "@/lib/types/ideaItem";
import type { ImageAsset } from "@/lib/types/imageAsset";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import type { LifecycleJourney } from "@/lib/types/lifecycle";
import type { RepoAnalysis } from "@/lib/types/repoAnalysis";
import type { Template } from "@/lib/types/template";
import type { Tenant } from "@/lib/types/tenant";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { readBrandPointers } from "@/lib/tenant/loops";
import { getPatternVersion } from "@/lib/tenant/patternVersions";
import { IMAGE_STYLE_SCOPES } from "@/lib/loops/registry";
import { BRAND_LOOK_SCOPE, lookName } from "@/lib/loops/learnedWords";
import { competitorArticleSource, isFamilyRecord, noteSearchSources, publisherArticleSource, situationBody, situationSearchSource, subjectSearchSource } from "./family";
import { isSearchFamilyIndexEnabled } from "./flags";
import { contentHash, sourceVersion } from "./text";
import type { IndexKind, SearchKind, SearchSource, SearchStub } from "./types";
import type { Signup } from "@/lib/types/signup";
import { personHref } from "@/lib/audience/paths";
import { personIdForSignup } from "@/lib/ontology/personRef";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isSearchKindVoiceChatEnabled } from "@/lib/voiceInsights/flags";
import { isListsEnabled } from "@/lib/lists/flags";
import { readableLists } from "@/lib/lists/definitions";
import { listStub } from "@/lib/lists/search";
import { isSitesBlocksEnabled, isSitesHostingEnabled } from "@/lib/sites/flags";
import { builtPageStub } from "@/lib/sites/built/search";
import { pageStub } from "@/lib/sites/pages/search";
import { getSitePageVersion } from "@/lib/sites/pages/service";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";
import { whatsNewStub } from "@/lib/whatsNew/search";
import { broadcastHref } from "@/lib/email/broadcastHref";
import { isOwnPost } from "@/lib/content/create/ownPost";
import { isRelease } from "@/lib/pressReleases/kind";
import { releaseToFind } from "@/lib/pressReleases/text";
import { carouselOf, wordsOn } from "@/lib/carousel/types";

/**
 * What a brand wrote, read through the tenant layer, as search sources. Each kind has a pure
 * mapper (tested without a database) and is read by readBrandStubs. People's words (sign-up
 * answers, AI conversations, social comments, person plans) are not read: they wait for the data
 * processing agreement. The one exception is a sign-up voice chat's AI summary, a people kind
 * found by admins only (voiceChatSource, ADR-0032). Notes that may name a real customer (canName) are left out for the same
 * reason, and so are competitor quotes and authors. Search Console's searches are Google's counts
 * over everyone who searched, not one person's words (decision 37, ADR-0013), so they are read.
 */

const SOCIAL_CHANNELS = new Set(["linkedin", "x", "instagram", "threads", "facebook", "bluesky"]);
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const lines = (...parts: Array<string | null | undefined | false>) => parts.filter((p): p is string => Boolean(p && p.trim())).join("\n\n");
const list = (label: string, items: unknown) =>
  Array.isArray(items) && items.length ? `${label}\n${items.map((i) => `- ${s(i)}`).filter((i) => i.length > 2).join("\n")}` : "";

/**
 * A stub whose record is already in memory: its version is sourceVersion's, the one write-through
 * keeps too, so a record saved since the last check is unchanged to it.
 */
export function stubOf(source: SearchSource): SearchStub {
  return {
    kind: source.kind,
    ref: source.ref,
    version: sourceVersion(source),
    ...(source.status ? { status: source.status } : {}),
    load: async () => source,
  };
}

// ── Mappers (pure) ──────────────────────────────────────────────────────────────────────────

const HUB_KIND: Record<string, SearchKind> = { blog: "article", newsletter: "newsletter", ebook: "ebook" };

/** Everything a post says: its words, then its carousel's slide by slide, and the comment under it. */
function postWords(post: ContentNode): string {
  const carousel = carouselOf(post);
  return lines(post.body, ...(carousel?.slides.map((slide) => wordsOn(slide).join("\n")) ?? []), carousel?.firstComment);
}

/** A content plan's hub (article, newsletter, ebook, or one post or press release on its own), its social posts and its email steps. */
export function contentPlanSources(plan: ContentPlan): SearchSource[] {
  const base = `/admin/workspace/${plan.workspaceId}/create/${plan.id}`;
  const out: SearchSource[] = [];
  const nodes = plan.graph?.nodes ?? [];
  const hub = nodes.find((n) => n.type === "hub");
  // One made as a post and moved to another channel is what that channel says.
  const hubKind = HUB_KIND[plan.topology?.hubChannel ?? ""] ?? HUB_KIND[hub?.channel ?? ""] ?? "newsletter";
  if (hubKind === "ebook") {
    const draft = plan.ebookDraft;
    const chapters = (draft?.chapters ?? []).map((c) => `<h2>${c.title}</h2>${c.bodyHtml ?? ""}`).join("\n");
    const body = chapters || hub?.body || "";
    if (body.trim() || draft?.title) out.push({ kind: "ebook", ref: plan.id, title: draft?.title || plan.name, body, format: chapters ? "html" : "markdown", url: `${base}/ebook` });
  } else if (hub && isRelease(plan, hub)) {
    // Never as the newsletter whose place it takes, and not while this copy of the app can't tell which quotes were agreed to.
    const body = hub.release ? releaseToFind(hub.release) : "";
    if (body) out.push({ kind: "press_release", ref: plan.id, title: hub.release!.headline || plan.name, body, format: "markdown", url: base });
  } else if (hub && isOwnPost(plan, hub)) {
    // A post on its own is found as a post, never as the newsletter whose place it takes.
    const body = postWords(hub);
    if (body) out.push({ kind: "post", ref: `${plan.id}/${hub.id}`, title: plan.name, body, format: "plain", url: base });
  } else if (hub?.body?.trim()) {
    const meta = (hub as { meta?: { metaTitle?: string } }).meta;
    out.push({ kind: hubKind, ref: plan.id, title: meta?.metaTitle || plan.name, body: hub.body, format: "markdown", url: base });
  }
  for (const n of nodes) {
    if (n.type === "email" && n.body?.trim()) {
      out.push({ kind: "journey_email", ref: `${plan.id}/${n.id}`, title: n.subject || `${plan.name}: ${n.role}`, body: lines(n.previewText, n.body), format: "plain", url: base });
    } else if ((n.type === "spoke" || n.type === "promo_pre" || n.type === "promo_post") && SOCIAL_CHANNELS.has(n.channel)) {
      const body = postWords(n);
      if (body) out.push({ kind: "post", ref: `${plan.id}/${n.id}`, title: `${plan.name}: ${n.role}`, body, format: "plain", url: base });
    }
  }
  return out;
}

/** An Idea Board item (a clipping). Written to the index as `idea` until SEARCH_KIND_IDEA_BOARD_ENABLED (storedKindOf). */
export function ideaSource(idea: IdeaItem): SearchSource {
  return {
    kind: "idea_board",
    ref: idea.id,
    title: idea.title,
    body: lines(idea.note, idea.text, idea.url ? `Link: ${idea.url}` : ""),
    url: `/admin/workspace/${idea.workspaceId}/curate/idea-board`,
  };
}

export function templateSource(t: Template): SearchSource {
  return { kind: "template", ref: t.id, title: t.title, body: t.body, format: "markdown", url: `/admin/workspace/${t.workspaceId}/templatize` };
}

export function broadcastSource(b: Broadcast): SearchSource {
  const html = /<[a-z][\s\S]*>/i.test(b.body);
  return { kind: "broadcast", ref: b.id, title: b.subject || b.name, body: lines(b.name !== b.subject ? b.name : "", b.body), format: html ? "html" : "plain", url: broadcastHref(b) };
}

/** Each email in a lifecycle journey's draft. */
export function lifecycleSources(j: LifecycleJourney): SearchSource[] {
  const out: SearchSource[] = [];
  for (const pool of j.draft?.pools ?? []) {
    for (const item of pool.items ?? []) {
      if (!item.body?.trim() && !item.subject?.trim()) continue;
      const html = /<[a-z][\s\S]*>/i.test(item.body ?? "");
      out.push({
        kind: "journey_email",
        ref: `${j.id}/${pool.id}/${item.id}`,
        title: item.subject || `${j.name}: ${item.label}`,
        body: lines(item.previewText, item.body),
        format: html ? "html" : "plain",
        url: `/admin/lifecycle/${j.id}`,
      });
    }
  }
  return out;
}

/** The brand's voice, its brand kit and its authors' bios, as one record. */
export function brandKitSource(tenant: Pick<Tenant, "brandVoice" | "brandKit">, authors: BrandAuthor[]): SearchSource | null {
  const v = tenant.brandVoice;
  const k = tenant.brandKit;
  const body = lines(
    v?.summary && `Voice: ${v.summary}`,
    v?.guidelines,
    list("Do", v?.dos),
    list("Don't", v?.donts),
    k?.summary,
    k?.voice && `Voice: ${k.voice}`,
    k?.tone && `Tone: ${k.tone}`,
    k?.imageryStyle && `Imagery: ${k.imageryStyle}`,
    k?.logoUsage && `Logo: ${k.logoUsage}`,
    list("Do", k?.dos),
    list("Don't", k?.donts),
    ...authors.map((a) => lines(`${a.name}${a.role ? `, ${a.role}` : ""}`, a.bio)),
  );
  return body ? { kind: "brand_kit", ref: "brand", title: "Brand voice and kit", body, url: "/admin/brand-kit/voice" } : null;
}

/** A brand map record that is on the map (decided), as people's search keeps it without the family. */
export function brandMapSource(kind: "subject" | "question" | "situation", r: BrandMapStoredRecord): SearchSource | null {
  if (r.status !== "decided") return null;
  if (kind === "subject") {
    const name = s(r.name);
    return name ? { kind, ref: r.ref, title: name, body: lines(name, s(r.description)), url: "/admin/brand-kit/map" } : null;
  }
  if (kind === "question") {
    const text = s(r.text);
    return text ? { kind, ref: r.ref, title: text, body: text, url: "/admin/brand-kit/map" } : null;
  }
  return situationBody(r);
}

/** A What we've seen note, or an open question asked of the team. Never one that may name a customer. */
export function noteSource(n: BrandNote): SearchSource | null {
  if (n.canName) return null;
  if (n.status === "asked") return { kind: "question", ref: `note_${n.id}`, title: n.question || n.text, body: lines(n.question, n.text), url: "/admin/brand-kit/notes" };
  if (n.status !== "kept") return null;
  return { kind: "note", ref: n.id, title: n.text.slice(0, 120), body: lines(n.question && `Asked: ${n.question}`, n.text), url: "/admin/brand-kit/notes" };
}

export function importSource(imp: BrandMapImport): SearchSource | null {
  const items = (imp.items ?? []).map((i) => s((i as { text?: unknown }).text)).filter(Boolean);
  return items.length ? { kind: "research", ref: imp.id, title: imp.fileName, body: items.join("\n\n"), url: "/admin/brand-kit/map" } : null;
}

/**
 * What Google showed for one of the brand's questions (BRAND_SIGNALS_ENABLED), as the brand's
 * research, like a PDF import: only what the judge (src/lib/signals/judge.ts) found on the brand's
 * topics, this article's or another's, never what it dropped as off topic. Before it is judged,
 * only the question, its market and the pages Google's AI Overview cited.
 */
export function signalSource(sig: BrandSignal): SearchSource | null {
  if (sig.status !== "ready" || !sig.results) return null;
  const r = sig.results;
  const kept = (sig.judged?.items ?? []).filter((i) => i.verdict !== "drop");
  const asks = kept.filter((i) => i.kind === "paa").map((i) => i.text);
  const also = kept.filter((i) => i.kind === "also").map((i) => i.text);
  const body = lines(
    `${marketLabel(sig.market)}, ${(sig.readyAt ?? "").slice(0, 10)}`,
    asks.length ? `People also ask:\n${asks.map((q) => `- ${q}`).join("\n")}` : "",
    also.length ? `Also searched: ${also.join("; ")}` : "",
    r.aiOverview?.cites.length ? `Google's AI Overview cites: ${r.aiOverview.cites.map((c) => c.title || c.domain).join("; ")}` : "",
  );
  return { kind: "research", ref: `serp:${sig.id}`, title: `Google: ${sig.about.query}`, body, url: "/admin/brand-kit/map" };
}

/** Searches a Search Console connection puts in brand search: the top ones of the 28 days. */
export const SEARCH_TEXT_TOP = 200;
/** The days they cover, to the last collected day: the rolled 28 day doc. */
export const SEARCH_TEXT_DAYS = 28;
const SEARCH_CONSOLE = searchConsoleManifest.id;
const SEARCH_CONSOLE_STREAM = searchConsoleManifest.produces[0]!.stream;

/** A Search Console site as people read it (src/lib/connectors/keys.ts). */
export { siteName } from "@/lib/connectors/keys";

const counted = (n: number, one: string, many: string) => `${Math.round(n).toLocaleString("en-US")} ${Math.round(n) === 1 ? one : many}`;

/** One search with its numbers: "repot a fig: 120 impressions, 4 clicks, position 8.2 in the 28 days to 20 Nov". */
export function searchLine(row: Pick<SnapshotRow, "key" | "m" | "cutDays">, window: { from: string; to: string }): string | null {
  const words = row.key.replace(/\s+/g, " ").trim();
  if (!words) return null;
  const m = row.m;
  // A search under a day's top 500 on some days counts only its kept days: at least these, and no
  // position, which would come from its best days alone.
  const cut = (row.cutDays ?? 0) > 0;
  const numbers = [
    typeof m.searchImpressions === "number" ? `${cut ? "at least " : ""}${counted(m.searchImpressions, "impression", "impressions")}` : "",
    typeof m.searchClicks === "number" ? `${cut ? "at least " : ""}${counted(m.searchClicks, "click", "clicks")}` : "",
    !cut && typeof m.searchPosition === "number" && m.searchPosition > 0 ? `position ${m.searchPosition.toFixed(1)}` : "",
  ].filter(Boolean);
  if (!numbers.length) return words;
  const days = daysIn(window.from, window.to);
  return `${words}: ${numbers.join(", ")} ${days === 1 ? "on" : `in the ${days} days to`} ${dayWords(window.to)}`;
}

/**
 * A Search Console connection's searches (CONNECTORS_SEARCH_TEXT_ENABLED, ADR-0013), as the brand's
 * research: Google's counts over everyone who searched, not one person's words (decision 37). The
 * top 200 searches of the rolled 28 day doc, by clicks then impressions, each a part with its
 * clicks, impressions and position, never a page. Only viewers who may read the connection find
 * them (searchBrand), and its link opens the connection on Connected.
 */
export function searchConsoleSource(conn: Pick<DataConnection, "id" | "account">, doc: Pick<MetricSnapshot, "rows" | "window">): SearchSource | null {
  if (!doc.window) return null;
  const title = `Google searches: ${siteName(conn.account)}`;
  const url = `/admin/account/connections/connected?c=${conn.id}`;
  const seen = new Set<string>();
  const parts: NonNullable<SearchSource["parts"]> = [];
  for (const row of [...doc.rows].sort(compareRows)) {
    if (parts.length >= SEARCH_TEXT_TOP) break;
    const key = row.key.replace(/\s+/g, " ").trim().toLowerCase();
    const text = key && !seen.has(key) ? searchLine(row, doc.window) : null;
    if (!text) continue;
    seen.add(key);
    parts.push({ title, text, url });
  }
  return parts.length ? { kind: "research", ref: searchTextRef(conn.id), title, body: "", url, parts } : null;
}

/**
 * A Search Console connection's searches as a stub: once 28 days are collected (or all the site
 * has), so the first week's text isn't a partial window, and only while it is connected. Its version
 * is the ISO week of the last collected day, so the searches are read and embedded again once a
 * week, not every day the numbers move.
 */
export function searchConsoleStub(ctx: TenantContext, conn: DataConnection, deps: { db?: FirestoreLike } = {}): SearchStub | null {
  const c = conn.collect;
  if (conn.connectorId !== SEARCH_CONSOLE || conn.status !== "connected" || !conn.account) return null;
  if (!c?.lastDay || !c.backfilledTo || !c.rolledOn) return null;
  if (!c.filled && daysIn(c.backfilledTo, c.lastDay) < SEARCH_TEXT_DAYS) return null;
  const gen = c.gen;
  return {
    kind: "research",
    ref: searchTextRef(conn.id),
    version: isoWeekOf(c.lastDay),
    async load() {
      const doc = await readSnapshot(ctx, rolledId(conn.id, gen, SEARCH_CONSOLE_STREAM, "topic", "r28"), deps);
      return doc ? searchConsoleSource(conn, doc) : null;
    },
  };
}

/** Every Search Console connection's searches the brand keeps, while CONNECTORS_SEARCH_TEXT_ENABLED is on. */
export async function searchConsoleStubs(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<SearchStub[]> {
  if (!isConnectorsSearchTextEnabled()) return [];
  const conns = await forTenant(ctx, deps.db).dataConnections.find({ where: [["connectorId", "==", SEARCH_CONSOLE]], limit: 50 });
  return conns.map((c) => searchConsoleStub(ctx, c, deps)).filter((x): x is SearchStub => x !== null);
}

/**
 * One image look in use (IMAGE_STYLE_VERSIONS_ENABLED, learning loops step 4, 3.10): ref
 * `image_style.<style>@<version>`, as Forget removes it, so a look Forget drops leaves search at once
 * and a replaced version leaves it on the next sweep.
 */
export function imageLookSource(scope: string, v: number, words: string): SearchSource {
  const name = scope === BRAND_LOOK_SCOPE ? "Your brand's image look" : `${lookName(scope)} image look`;
  return {
    kind: "learned",
    ref: `${scope}@${v}`,
    title: `${name}, version ${v}`,
    body: lines(`What YouGrow learned from your votes for ${scope === BRAND_LOOK_SCOPE ? "your brand's images" : `${lookName(scope)} images`}:`, words),
    url: "/admin/brand-kit/image-style#learned",
  };
}

/** The image looks in use, read in the brand's region: none while versions are off. */
export async function imageLookStubs(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<SearchStub[]> {
  if (!isImageStyleVersionsOn()) return [];
  const pointers = await readBrandPointers(ctx, deps.db);
  const inUse = IMAGE_STYLE_SCOPES.map((scope) => ({ scope, v: pointers.scopes[scope]?.v ?? 0 })).filter((x) => x.v > 0);
  const rows = await Promise.all(inUse.map((x) => getPatternVersion(ctx, x.scope, x.v, deps.db)));
  const out: SearchStub[] = [];
  rows.forEach((row, i) => {
    const words = row?.items?.find((it) => it.type === "rule" && typeof it.text === "string" && it.text.trim())?.text?.trim();
    if (words) out.push(stubOf(imageLookSource(inUse[i]!.scope, inUse[i]!.v, words)));
  });
  return out;
}

/** One thing the autopilot learned from the brand's people (CREATE_AUTOPILOT_LEARNING_ENABLED). */
export function learnedSource(e: LearnedEntry): SearchSource {
  return { kind: "learned", ref: e.id, title: learnedLine(e).slice(0, 160), body: lines(learnedLine(e), e.at.slice(0, 10)), url: "/admin/brand-kit/map" };
}

/**
 * A competitor's site summary, and what each of its articles covers (never their quotes or
 * authors). With the family (`family`, SEARCH_FAMILY_INDEX_ENABLED) each article is `kept`; the
 * summary never has a status.
 */
export function competitorSources(c: Competitor, articles: CompetitorArticle[], opts: { family?: boolean } = {}): SearchSource[] {
  const url = `/admin/brand-kit/competitors/${c.id}`;
  const out: SearchSource[] = [];
  const summary = (c as { analysis?: { summary?: string } | null }).analysis?.summary;
  if (summary?.trim()) out.push({ kind: "competitor", ref: c.id, title: c.name, body: summary, url });
  for (const a of articles) {
    if (a.competitorId !== c.id) continue;
    const src = competitorArticleSource(c, a, opts);
    if (src) out.push(src);
  }
  return out;
}

/**
 * The publisher articles a brand has read (kind `publisher`, PUBLISHER_ARTICLES_ENABLED), each with
 * its publisher's name as write-through titles it (indexPublisherArticle, given the publisher as
 * parsePublisher reads it: no name, its site), so the family's turn puts right a write that was
 * missed and finds a written one unchanged. An article whose publisher is gone (its records left for
 * the daily clean up) has no stub, so its entry goes. More publishers than any plan watches: not
 * read in full.
 */
export async function publisherArticleStubs(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<SearchStub[]> {
  const most = MAX_WATCHED.publishers + 10;
  const [publishers, articles] = await Promise.all([forTenant(ctx, deps.db).publishers.findFields(["name", "site"], { limit: most }), readArticlesForSearch(ctx, deps)]);
  if (publishers.length >= most) throw new Error("publishers_too_many");
  const names = new Map(publishers.flatMap((row) => {
    const p = parsePublisher({ ...row, tenantId: ctx.tenantId });
    return p ? [[p.id, p.name] as const] : [];
  }));
  return articles.flatMap((a) => {
    const name = names.get(a.publisherId);
    const src = name === undefined ? null : publisherArticleSource({ id: a.publisherId, name }, a);
    return src ? [stubOf(src)] : [];
  });
}

/** The latest finished map of a connected product's repo. */
export function repoMapSource(a: RepoAnalysis): SearchSource | null {
  const map = a.map as { summary?: string; facts?: Array<{ label?: string; description?: string }>; glossary?: Array<{ term?: string; definition?: string }>; events?: Array<{ label?: string; description?: string }> } | null | undefined;
  if (!map) return null;
  const body = lines(
    map.summary,
    list("Facts", (map.facts ?? []).map((f) => lines(f.label, f.description).replace(/\n\n/g, ": "))),
    list("Events", (map.events ?? []).map((e) => lines(e.label, e.description).replace(/\n\n/g, ": "))),
    list("Glossary", (map.glossary ?? []).map((g) => `${s(g.term)}: ${s(g.definition)}`)),
  );
  return body ? { kind: "repo_map", ref: a.connectionId, title: a.productName || "Product map", body, url: `/admin/products/${a.connectionId}` } : null;
}

export function imageSource(img: ImageAsset): SearchSource | null {
  const body = lines(img.prompt, img.brief);
  return body || img.title ? { kind: "image", ref: img.id, title: img.title || (img.prompt ?? "").slice(0, 80), body, url: "/admin/brand-kit/images" } : null;
}

/**
 * A sign-up voice chat as a people kind (`voice_chat`, SEARCH_KIND_VOICE_CHAT_ENABLED, ADR-0032):
 * AI's summary and the launch's topics that came up, scrubbed of the person's name and address
 * when it was made, never what was said. Only a chat held under the notice with its summary done.
 * Titled by its launch, never by the person; it opens the person's page.
 */
export function voiceChatSource(tenantId: string, signup: Pick<Signup, "id" | "email" | "phone" | "aiConversation">, launchName: string | null): SearchSource | null {
  const chat = signup.aiConversation;
  const insight = chat?.insight;
  if (!chat?.notice || insight?.state !== "done" || !insight.summary.trim()) return null;
  const personId = personIdForSignup(tenantId, signup);
  return {
    kind: "voice_chat",
    ref: signup.id,
    title: launchName?.trim() ? `Voice chat on the ${launchName.trim()} sign-up page` : "Voice chat on a sign-up page",
    body: lines(insight.summary, insight.topics.length ? `Topics: ${insight.topics.join(", ")}` : null),
    url: personId ? personHref(personId) : "",
  };
}

/** The most sign-ups one check reads for their voice chats, a page at a time. */
const VOICE_CHAT_PAGE = 500;
const VOICE_CHAT_PAGES = 40;

/**
 * Every summed up voice chat of the brand, as stubs: by equality on the brand and the summary's
 * state, paged by id, so no composite index. None while SEARCH_KIND_VOICE_CHAT_ENABLED is off or the
 * brand may not use voice_insights, so the check removes what was indexed. Read on the brand's turn
 * only (`peopleNow`), and each stub reads its sign-up again when it loads.
 */
export async function voiceChatStubs(ctx: TenantContext, deps: { db?: FirestoreLike; load?: (id: string) => Promise<Tenant | null> } = {}): Promise<SearchStub[]> {
  if (!isSearchKindVoiceChatEnabled() || !(await (deps.load ? brandCanUse(ctx, "voice_insights", deps.load) : brandCanUse(ctx, "voice_insights")))) return [];
  const repo = forTenant(ctx, deps.db);
  const launches = new Map((await repo.campaigns.find({ limit: 1000 })).map((c) => [c.id, c.waitlistName ?? null] as const));
  const out: SearchStub[] = [];
  let after: string | null = null;
  for (let page = 0; page < VOICE_CHAT_PAGES; page += 1) {
    const rows: Array<Pick<Signup, "id" | "campaignId" | "email" | "phone" | "aiConversation">> = await repo.signups.find({
      where: [["aiConversation.insight.state", "==", "done"]],
      orderBy: [["__name__", "asc"]],
      ...(after ? { startAfter: [after] } : {}),
      limit: VOICE_CHAT_PAGE,
      select: ["tenantId", "campaignId", "email", "phone", "aiConversation.notice", "aiConversation.insight"],
    });
    for (const s of rows) {
      const src = voiceChatSource(ctx.tenantId, s, launches.get(s.campaignId) ?? null);
      if (!src) continue;
      // Read again when it is indexed: a sign-up erased since this read gives nothing, so the check
      // never puts its summary back (and takes it out again, if one was written meanwhile).
      const load = async () => {
        const now = await repo.signups.getById(s.id);
        return now ? voiceChatSource(ctx.tenantId, now, launches.get(now.campaignId) ?? null) : null;
      };
      out.push({ ...stubOf(src), load });
    }
    if (rows.length < VOICE_CHAT_PAGE) return out;
    after = rows[rows.length - 1]!.id;
  }
  // More than the check reads: the kind isn't read in full, so nothing of it is removed.
  throw new Error("voice_chat_too_many");
}

// ── Reading a brand ─────────────────────────────────────────────────────────────────────────

/** Most knowledge chunks read from one source. */
const KNOWLEDGE_MAX_PER_SOURCE = 3000;

export interface BrandStubs {
  stubs: SearchStub[];
  /** The kinds read in full: only these may have records removed from the index. */
  complete: Set<IndexKind>;
  /** The kinds whose read failed (logged): nothing of them was indexed or removed. */
  failed?: Set<IndexKind>;
}

/** Which records readBrandStubs reads (SEARCH_FAMILY_INDEX_ENABLED, ADR-0025). */
export interface StubsOptions {
  /** Only the brand map family: a brand without brand_search, on its family turn. */
  familyOnly?: boolean;
  /**
   * Read the family's kinds (the brand map, notes and competitors) now. False leaves them for the
   * brand's family turn: they are neither read nor removed. Default true.
   */
  familyNow?: boolean;
  /** Only these kinds (scripts/search-backfill.ts --kinds); the others are neither read nor removed. */
  kinds?: ReadonlySet<IndexKind>;
  /**
   * Read the people kinds (voice chats, ADR-0032) now. False leaves them for the brand's turn, about
   * every 6 hours: they are neither read nor removed meanwhile, since a summary is written through
   * when it is done and an erase or a launch's deletion takes it out at once. Default true.
   */
  peopleNow?: boolean;
}

/** The reads that feed the brand map family's kinds, and publisher articles beside them: read on the family turn. */
const FAMILY_READS: ReadonlyArray<readonly IndexKind[]> = [["subject", "question", "situation", "note"], ["competitor"], ["publisher"]];
/** The kinds a family turn reads: a turn that ran out of time is carried on only when one of these was left. */
export const FAMILY_TURN_KINDS: ReadonlySet<IndexKind> = new Set(FAMILY_READS.flat());
const isFamilyRead = (kinds: readonly IndexKind[]) => FAMILY_READS.some((f) => f.length === kinds.length && f.every((k) => kinds.includes(k)));

/**
 * Every record the brand has, as stubs. A kind whose read fails is left out of `complete`, so
 * nothing of that kind is removed from the index on a bad read. With the family switch on, the
 * family's reads can wait for the brand's turn (`familyNow`), and a brand without brand_search
 * reads only the family (`familyOnly`); a kind not read is not complete.
 */
export async function readBrandStubs(ctx: TenantContext, opts: StubsOptions = {}): Promise<BrandStubs> {
  const stubs: SearchStub[] = [];
  const readOk = new Set<IndexKind>();
  const failed = new Set<IndexKind>();
  const repo = forTenant(ctx);
  const family = isSearchFamilyIndexEnabled();
  const familyOnly = family && Boolean(opts.familyOnly);
  const familyNow = !family || opts.familyNow !== false;
  const wanted = (k: IndexKind) => !opts.kinds || opts.kinds.has(k);
  // A kind fed by two reads is complete only when both worked.
  const read = async (kinds: IndexKind[], fn: () => Promise<SearchStub[]>) => {
    const familyKinds = isFamilyRead(kinds);
    if ((familyOnly && !familyKinds) || (familyKinds && !familyNow) || !kinds.some(wanted)) return;
    try {
      // Only what was asked for: a kind left out is not complete, so nothing of it is removed.
      const got = (await fn()).filter((st) => wanted(st.kind) && (!familyOnly || isFamilyRecord(st.kind, st.ref)));
      stubs.push(...got);
      for (const k of kinds) if (wanted(k)) readOk.add(k);
    } catch (err) {
      for (const k of kinds) failed.add(k);
      console.warn(`[search] reading ${kinds.join(", ")} failed for ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  };
  const workspaces = familyOnly ? [] : await repo.workspaces.find({ limit: 200 });

  await read(["article", "newsletter", "ebook", "post", "journey_email", "press_release"], async () => {
    const out: SearchStub[] = [];
    for (const ws of workspaces) for (const plan of await listContentPlans(ctx, ws.id, 500)) out.push(...contentPlanSources(plan).map(stubOf));
    return out;
  });
  await read(["idea_board", "template"], async () => {
    const out: SearchStub[] = [];
    for (const ws of workspaces) {
      for (const i of await listIdeaItems(ctx, ws.id, 500)) out.push(stubOf(ideaSource(i)));
      for (const t of await listTemplates(ctx, ws.id, 1000)) out.push(stubOf(templateSource(t)));
    }
    return out;
  });
  await read(["broadcast"], async () => (await repo.broadcasts.find({ limit: 1000 })).map((b) => stubOf(broadcastSource(b))));
  await read(["journey_email"], async () => (await listLifecycleJourneys(ctx)).flatMap(lifecycleSources).map(stubOf));
  await read(["brand_kit"], async () => {
    const tenant = await getTenantById(ctx.tenantId);
    const src = tenant ? brandKitSource(tenant, await repo.brandAuthors.find({ limit: 50 })) : null;
    return src ? [stubOf(src)] : [];
  });
  // Open questions come from the brand map and from the notes, so both are read together.
  await read(["subject", "question", "situation", "note"], async () => brandMapStubs(brandMapRecords(ctx), await listNotes(ctx), { family }));
  await read(["research"], async () => {
    const imports = (await listImports(ctx)).map(importSource);
    const google = isBrandSignalsEnabled() ? (await readySignals(ctx, 1000)).map(signalSource) : [];
    // Off, none are listed, so the sweep removes what was indexed (research is read in full).
    const searches = await searchConsoleStubs(ctx);
    return [...[...imports, ...google].filter((x): x is SearchSource => x !== null).map(stubOf), ...searches];
  });
  await read(["learned"], async () => [
    ...(isAutopilotLearningEnabled() ? (await listLearned(ctx)).map((e) => stubOf(learnedSource(e))) : []),
    ...(await imageLookStubs(ctx)),
  ]);
  await read(["competitor"], async () => {
    // An article being read again is still there: its entry stays while it is read.
    const [competitors, articles] = await Promise.all([listCompetitors(ctx), listSearchableArticles(ctx)]);
    return competitors.flatMap((c) => competitorSources(c, articles, { family })).map(stubOf);
  });
  // Publisher articles read, with the family switch on only, as write-through writes them, and on
  // the family's turn like competitor articles. Off, they are neither read nor removed.
  if (family) await read(["publisher"], async () => publisherArticleStubs(ctx));
  await read(["repo_map"], async () => {
    const out: SearchStub[] = [];
    for (const conn of await repo.productConnections.find({ limit: 50 })) {
      // Never a proposal from an app builder's AI that no one reviewed (mapIsUsable).
      const latest = await latestUsableMap(ctx, conn.id);
      const src = latest ? repoMapSource(latest) : null;
      if (src) out.push(stubOf(src));
    }
    return out;
  });
  await read(["image"], async () => (await repo.imageAssets.find({ limit: 1000 })).map(imageSource).filter((x): x is SearchSource => x !== null).map(stubOf));
  await read(["knowledge"], async () => (await repo.ingestionTickets.find({ limit: 500 })).filter(isReadTicket).map((t) => knowledgeStub(ctx, t)));
  // Decks through a projection (never their versions). Off, none are listed, so the sweep removes them.
  await read(["raise_doc"], async () => (isRaiseKitEnabled() ? (await listDecksForSearch(ctx)).map(raiseDocStub) : []));
  // Applications' questions and answers (RAISE_APPLICATIONS_ENABLED). Off, none are listed, so the sweep removes them.
  await read(["raise_application"], async () => (isRaiseApplicationsEnabled() ? (await listApplications(ctx)).map(applicationStub) : []));
  // Lists in use (LISTS_ENABLED, piece E): their names, purposes, stages and field labels, never who is
  // in them. Off, none are listed, so the sweep removes them.
  await read(["list"], async () => (isListsEnabled() ? (await readableLists(ctx)).map(listStub) : []));
  // Idea pages' live versions (SITES_BLOCKS_ENABLED): the words visitors read, loaded only when a page
  // changed. Off, none are listed, so the sweep removes them.
  // Pages from an editor that are live too (SITES_HOSTING_ENABLED).
  await read(["page"], async () => [
    ...(isSitesBlocksEnabled()
      ? (await repo.sitePages.find({ limit: 500 })).map((p) => pageStub(p, (id, n) => getSitePageVersion(ctx, id, n))).filter((x): x is SearchStub => x !== null)
      : []),
    ...(isSitesHostingEnabled() ? (await repo.builtPages.findFields(["live", "versions", "isLive"], { where: [["isLive", "==", true]], limit: 500 })).map((p) => builtPageStub(ctx, p)).filter((x): x is SearchStub => x !== null) : []),
  ]);
  // Products' approved What's new sections (NEWSLETTER_WHATS_NEW_ENABLED): their lines only. Off, none
  // are listed, so the sweep removes them.
  await read(["whats_new"], async () => {
    if (!isWhatsNewEnabled()) return [];
    const approved = await repo.whatsNewDrafts.find({ where: [["status", "==", "approved"]], limit: 500 });
    if (!approved.length) return [];
    const names = new Map((await repo.productConnections.find({ limit: 50 })).map((c) => [c.id, c.name]));
    return approved.map((d) => whatsNewStub(d, names.get(d.connectionId) ?? "")).filter((x): x is SearchStub => x !== null);
  });
  // Sign-up voice chats' summaries (ADR-0032), a people kind, on the brand's turn only: a read of
  // every summed up chat each check would cost one read a chat every 10 minutes. Off, none are
  // listed, so the check on that turn removes them.
  if (opts.peopleNow !== false) await read(["voice_chat"], async () => voiceChatStubs(ctx));
  const complete = new Set([...readOk].filter((k) => !failed.has(k)));
  return { stubs, complete, failed: new Set([...failed].filter(wanted)) };
}

/**
 * The brand map's records on the map, and the notes and open questions. Without the family, reads
 * only decided records: that is all people's search keeps, and the brand-and-status query has an
 * index on all three record kinds (questions have none for the brand alone sorted by ref).
 *
 * With the family (`family`, SEARCH_FAMILY_INDEX_ENABLED): subjects and situations decided or
 * proposed, with their statuses, and each subject with its first questions. Questions are read once
 * with status in [decided, proposed] (the same brand-and-status index) and grouped by subject; the
 * brand map's own questions still go in decided only. Notes are kept with their statuses, and an
 * answered question keeps a question entry beside its note (noteSearchSources).
 */
export async function brandMapStubs(records: Pick<BrandMapRecordStore, "pageAll">, notes: BrandNote[], opts: { family?: boolean } = {}): Promise<SearchStub[]> {
  const out: SearchStub[] = [];
  if (opts.family) {
    const onMap = ["decided", "proposed"];
    const [subjects, questions, situations] = await Promise.all([
      records.pageAll("sub", { where: [["status", "in", onMap]] }),
      records.pageAll("q", { where: [["status", "in", onMap]] }),
      records.pageAll("sit", { where: [["status", "in", onMap]] }),
    ]);
    const bySubject = new Map<string, BrandMapStoredRecord[]>();
    for (const q of questions) {
      const id = s(q.subjectId);
      if (id) bySubject.set(id, [...(bySubject.get(id) ?? []), q]);
    }
    for (const r of subjects) {
      const src = subjectSearchSource(r, bySubject.get(r.ref) ?? []);
      if (src) out.push(stubOf(src));
    }
    for (const q of questions) {
      const src = brandMapSource("question", q);
      if (src) out.push(stubOf(src));
    }
    for (const r of situations) {
      const src = situationSearchSource(r);
      if (src) out.push(stubOf(src));
    }
  } else {
    for (const [kind, rk] of [["subject", "sub"], ["question", "q"], ["situation", "sit"]] as const) {
      for (const r of await records.pageAll(rk, { where: [["status", "==", "decided"]] })) {
        const src = brandMapSource(kind, r);
        if (src) out.push(stubOf(src));
      }
    }
  }
  for (const n of notes) {
    // With the family, kept notes and the questions asked of the team carry their statuses.
    for (const src of opts.family ? noteSearchSources(n) : [noteSource(n)].filter((x): x is SearchSource => x !== null)) out.push(stubOf(src));
  }
  return out;
}

function isReadTicket(t: IngestionTicket): boolean {
  return t.status === "done" || t.status === "partial";
}

/**
 * One knowledge source: its chunks are read only when the source changed (a new crawl). A file
 * from Google Drive is found by its name, so its name is its title and a part of its version (only
 * for one, so no other source's version moves). Its address never goes in: a result links to the
 * programme's Knowledge tab instead, since Vizzy's search reply hands the link to the model.
 */
export function knowledgeStub(ctx: TenantContext, t: IngestionTicket): SearchStub {
  const drive = t.source === "google_drive";
  const driveName = drive && t.driveFile?.name ? t.driveFile.name : null;
  const link = drive ? (t.ownerKind === "workspace" ? `/admin/workspace/${encodeURIComponent(t.ownerId)}/curate/grounding` : undefined) : t.sourceUri;
  return {
    kind: "knowledge",
    ref: t.id,
    version: contentHash("knowledge", t.status, t.finishedAt ?? "", String(t.chunksWritten), t.sourceUri, ...(driveName ? [`drive:${driveName}`] : [])),
    async load() {
      const chunks = await readKnowledgeChunkTexts(ctx, t.ownerKind, t.ownerId, { ticketId: t.id, max: KNOWLEDGE_MAX_PER_SOURCE });
      if (!chunks.length) return null;
      return {
        kind: "knowledge",
        ref: t.id,
        title: driveName ?? (drive ? "A file from Drive" : t.sourceUri),
        body: "",
        url: link,
        parts: chunks.map((c) => ({ title: [c.title, c.heading].filter(Boolean).join(": "), text: c.content, url: drive ? link : c.sourceUri || t.sourceUri })),
      };
    },
  };
}
