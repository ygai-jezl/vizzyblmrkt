import { environmentOf } from "@/lib/connect/environments";
import { normalizeUrl } from "@/lib/content/blog/brief";
import { articlePageKey, liveArticles, type LiveArticle } from "@/lib/content/blog/freshnessPages";
import { outlineArticle } from "@/lib/content/blog/outline";
import { emailNames } from "@/lib/insights/names";
import { postTitle } from "@/lib/linkTags/load";
import { linksIn } from "@/lib/linkTags/tag";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Broadcast } from "@/lib/types/broadcast";
import type { ScheduledPost } from "@/lib/types/scheduledPost";
import type { ResultWeek } from "./week";
import { RESULT_WORDS as W } from "./words";

/**
 * What a brand put out in one week (BRAND_RESULT_ENABLED), in one list: its posts on LinkedIn and X,
 * its newsletters and broadcasts, the articles that went live, and its journeys' emails.
 *
 * Only what really went out. A post YouGrow can't make itself is marked done with nothing sent, and
 * somebody posts it by hand: nothing here can say they did, so it isn't listed. One that LinkedIn or
 * X never confirmed may have gone out: it is listed, and says so. Emails to a test copy or a made-up
 * app aren't listed, nor are a journey's tests. Nor are investor updates: they aren't there to bring in
 * customers.
 *
 * A read that fails throws. A list with a part missing would read as a quiet week, and it is kept.
 */
export type WentOutKind = "linkedin" | "x" | "newsletter" | "broadcast" | "article" | "journey";

export interface WentOut {
  kind: WentOutKind;
  /** The post, the newsletter or broadcast, the article's content plan, or the journey. */
  id: string;
  title: string;
  /** When it went out or went live, as a moment, or a day when nothing says more. A journey's is its last email of the week, null when it sent none. */
  at: string | null;
  /** How many a newsletter went to, or how many emails a journey sent in the week. Null when Mailchimp hasn't said. Only on those. */
  sent?: number | null;
  /** LinkedIn or X never confirmed it: it may not have gone out. */
  unconfirmed?: true;
  /** The code in its links (LINK_TAGS_ENABLED), when at least one carried it. */
  code?: string;
}

export interface WeekOut {
  /** In no order. */
  items: WentOut[];
  /** The articles that are live, whenever they went up, by their page: as many as the freshness watch looks at. One whose page can't be told from others isn't here. */
  articles: ReadonlyMap<string, WentOut>;
  /** The addresses each post's words hold, its comment's with them, by the code its tagged links carry. */
  links: ReadonlyMap<string, readonly string[]>;
  /** The connected apps that are a test copy or made up: what they sent, or somebody did with it, is a test. */
  tests: ReadonlySet<string>;
  /** The journeys whose clicks would all have reached YouGrow, each with the app whose users got every one of its emails that week. */
  tracked: ReadonlyMap<string, string>;
  /** There was more than is read here, so something may be missing. */
  capped: boolean;
}

const DAY_MS = 86_400_000;
/** A post goes out when it is due, or later when the queue was behind: this far back is looked at. */
const LATE_DAYS = 30;
/** Far more than a brand sends in a week, or has ever sent (newsletters: no index puts those in order of time). */
export const READ_MAX = { posts: 1_000, broadcasts: 5_000, emails: 10_000, apps: 200 } as const;
const TITLE_MAX = 200;

const titled = (title: string, fallback: string) => title.trim().slice(0, TITLE_MAX) || fallback;

/** Whether something happened in the week: a moment to the moment, a day alone by the day. */
function inWeek(at: string, week: ResultWeek): boolean {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at >= week.from && at <= week.to;
  const ms = Date.parse(at);
  return ms >= Date.parse(week.start) && ms < Date.parse(week.end);
}

// ── Posts ────────────────────────────────────────────────────────────────────

const POST_FIELDS = ["jobKind", "publishedRef", "workspaceId", "contentPlanId", "body", "linkTag"] as const satisfies ReadonlyArray<keyof ScheduledPost>;

/** A post that went out, or may have. Null for one that didn't, and for one that is posted by hand. */
export async function postOut(ctx: TenantContext, post: Pick<ScheduledPost, "id" | (typeof POST_FIELDS)[number]>, db?: FirestoreLike): Promise<WentOut | null> {
  const ref = post.publishedRef;
  const [, kind, unconfirmed] = /^(linkedin|x)(_unconfirmed)?$/.exec(ref?.platform ?? "") ?? [];
  if (!ref || !kind) return null;
  return {
    kind: kind as "linkedin" | "x",
    id: post.id,
    title: titled(await postTitle(ctx, post, db), W.untitled),
    at: ref.publishedAt,
    ...(unconfirmed ? { unconfirmed: true as const } : {}),
    ...(post.linkTag ? { code: post.linkTag } : {}),
  };
}

async function postsIn(ctx: TenantContext, week: ResultWeek, db?: FirestoreLike): Promise<Pick<WeekOut, "items" | "links" | "capped">> {
  const since = new Date(Date.parse(week.start) - LATE_DAYS * DAY_MS).toISOString();
  // One that may have gone out is kept as failed: only a person can say.
  const read = await Promise.all(
    (["done", "failed"] as const).map((status) =>
      forTenant(ctx, db).scheduledPosts.findFields(POST_FIELDS, {
        where: [["status", "==", status], ["scheduledAt", ">=", since], ["scheduledAt", "<", week.end]],
        orderBy: [["scheduledAt", "asc"]],
        limit: READ_MAX.posts,
      }),
    ),
  );
  // The queue also holds jobs about a post (the comment under it, its numbers): those aren't posts.
  const posts = read.flat().filter((p) => (p.jobKind ?? "publish") === "publish" && p.publishedRef && inWeek(p.publishedRef.publishedAt, week));
  const items = await Promise.all(posts.map((p) => postOut(ctx, p, db)));
  // The comment under a post carries the post's code, and can hold the only link.
  const links = new Map<string, string[]>();
  for (const p of read.flat()) if (p.linkTag) links.set(p.linkTag, [...(links.get(p.linkTag) ?? []), ...linksIn(p.body)]);
  return { items: items.filter((i): i is WentOut => i !== null), links, capped: read.some((r) => r.length >= READ_MAX.posts) };
}

// ── Newsletters and broadcasts ───────────────────────────────────────────────

const BROADCAST_FIELDS = ["subject", "audienceMode", "stats", "linkTag", "sentAt"] as const satisfies ReadonlyArray<keyof Broadcast>;

export function broadcastOut(b: Pick<Broadcast, "id" | (typeof BROADCAST_FIELDS)[number]>): WentOut {
  return {
    kind: b.audienceMode === "weekly" || b.audienceMode === "newsletter" ? "newsletter" : "broadcast",
    id: b.id,
    title: titled(b.subject, W.untitled),
    at: b.sentAt ?? null,
    // It was sent, so nobody yet means Mailchimp hasn't said yet.
    sent: b.stats?.emailsSent || null,
    ...(b.linkTag ? { code: b.linkTag } : {}),
  };
}

async function broadcastsIn(ctx: TenantContext, week: ResultWeek, db?: FirestoreLike): Promise<{ items: WentOut[]; capped: boolean }> {
  const sent = await forTenant(ctx, db).broadcasts.findFields(BROADCAST_FIELDS, { where: [["status", "==", "sent"]], limit: READ_MAX.broadcasts });
  return { items: sent.filter((b) => b.sentAt && inWeek(b.sentAt, week)).map(broadcastOut), capped: sent.length >= READ_MAX.broadcasts };
}

// ── Articles ─────────────────────────────────────────────────────────────────

/** A page as two addresses of it are compared: its host without www., and its path. Null when it isn't an address. */
export const pageAt = (address: string | null | undefined): string | null => (address && articlePageKey(address)?.replace(/\/+$/, "")) || null;

/** An article's own page. Null when its path doesn't say which it is: on the front page, or told apart by its query (?p=12). */
function articlePage(url: string): string | null {
  const page = pageAt(url);
  return normalizeUrl(url).includes("?") || !page?.includes("/") ? null : page;
}

/** The live articles, one for each address: two plans live at one are one article, the newer plan's, whichever programmes they are in. */
function articlesOf(live: readonly LiveArticle[]): Array<{ page: string | null; item: WentOut }> {
  const found = new Map<string, { page: string | null; item: WentOut }>();
  for (const a of [...live].sort((x, y) => y.plan.createdAt.localeCompare(x.plan.createdAt))) {
    const page = articlePage(a.url);
    if (found.has(page ?? a.url)) continue;
    const title = titled(outlineArticle(a.hub.body).title || a.plan.name, W.untitled);
    found.set(page ?? a.url, { page, item: { kind: "article", id: a.plan.id, title, at: a.hub.blog?.dates?.published?.at ?? null } });
  }
  return [...found.values()];
}

// ── Journeys' emails ─────────────────────────────────────────────────────────

/** What an investor update's emails are kept under, in a journey's place (raise/updates/send.ts). */
export const INVESTOR_UPDATES = "raise_update_";

/** The apps whose emails are tests: a test copy of a product, and the made-up one. */
async function testApps(ctx: TenantContext, db?: FirestoreLike): Promise<Set<string>> {
  const apps = await forTenant(ctx, db).productConnections.findFields(["kind", "name", "environment"], { limit: READ_MAX.apps });
  return new Set(apps.filter((a) => a.kind === "sandbox" || environmentOf(a) === "staging").map((a) => a.id));
}

/**
 * The journeys some emails belong to, as Insights shows them: a launch's welcome emails are one
 * journey, whichever engine sent them. By the id each email carries.
 */
export async function journeysOf(ctx: TenantContext, ids: readonly string[], db?: FirestoreLike): Promise<Map<string, { id: string; title: string }>> {
  const repo = forTenant(ctx, db).lifecycleJourneys;
  const belongs = await Promise.all(
    ids.map(async (id) => {
      const journey = id.startsWith("lcj") ? await repo.getById(id) : null;
      return [id, journey?.audience?.kind === "waitlist" ? `journey_${journey.audience.campaignId}` : id] as const;
    }),
  );
  const names = await emailNames(ctx, [...new Set(belongs.map(([, id]) => id))], db, { strict: true });
  return new Map(belongs.map(([from, id]) => [from, { id, title: titled(names.get(id) ?? "", W.goneJourney) }]));
}

async function journeyEmailsIn(ctx: TenantContext, week: ResultWeek, tests: ReadonlySet<string>, db?: FirestoreLike): Promise<Pick<WeekOut, "items" | "tracked" | "capped">> {
  const sends = await forTenant(ctx, db).emailEvents.findFields(["journeyId", "recipientKind", "connectionId", "test", "clicksTracked", "createdAt"], {
    where: [["type", "==", "send"], ["createdAt", ">=", week.start], ["createdAt", "<", week.end]],
    orderBy: [["createdAt", "asc"]],
    limit: READ_MAX.emails,
  });
  const real = sends.filter((s) => !s.test && !s.journeyId.startsWith(INVESTOR_UPDATES) && !(s.connectionId && tests.has(s.connectionId)));
  const journeys = await journeysOf(ctx, [...new Set(real.map((s) => s.journeyId))], db);
  const items = new Map<string, WentOut & { sent: number }>();
  const apps = new Map<string, string>();
  for (const s of real) {
    const journey = journeys.get(s.journeyId)!;
    // The app this email's reader uses, if a click in it would be known. One that isn't, or another app's, and nothing can be said of the journey.
    const app = (s.recipientKind === "product_user" && s.clicksTracked && s.connectionId) || "";
    apps.set(journey.id, items.has(journey.id) && apps.get(journey.id) !== app ? "" : app);
    items.set(journey.id, { kind: "journey", ...journey, at: s.createdAt, sent: (items.get(journey.id)?.sent ?? 0) + 1 });
  }
  return { items: [...items.values()], tracked: new Map([...apps].filter(([, app]) => app)), capped: sends.length >= READ_MAX.emails };
}

/** What went out in the week, and what is needed to say what came of it (cameFrom.ts). */
export async function wentOut(ctx: TenantContext, week: ResultWeek, db?: FirestoreLike): Promise<WeekOut> {
  const tests = await testApps(ctx, db);
  let moreArticles = false;
  const [posts, broadcasts, live, emails] = await Promise.all([
    postsIn(ctx, week, db),
    broadcastsIn(ctx, week, db),
    liveArticles(ctx, db, { strict: true, onMore: () => void (moreArticles = true) }),
    journeyEmailsIn(ctx, week, tests, db),
  ]);
  const articles = articlesOf(live);
  return {
    items: [...posts.items, ...broadcasts.items, ...articles.map((a) => a.item).filter((a) => a.at && inWeek(a.at, week)), ...emails.items],
    articles: new Map(articles.flatMap((a) => (a.page ? [[a.page, a.item] as const] : []))),
    links: posts.links,
    tests,
    tracked: emails.tracked,
    capped: posts.capped || broadcasts.capped || moreArticles || emails.capped,
  };
}
