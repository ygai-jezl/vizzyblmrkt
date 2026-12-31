import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import { emailEventId } from "@/lib/email/events";
import { isLinkCode } from "@/lib/linkTags/code";
import { linksOffYouGrow } from "@/lib/linkTags/load";
import { journeyEmailsWithCodes, sentWithCodes } from "@/lib/linkTags/names";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultPick } from "@/lib/types/brandResult";
import type { CountDeps, WeekCount } from "./count";
import { ACTIONS_SOURCE } from "./options";
import { investorLaunches } from "./signups";
import { askTool, covers, notUsed, type NotRead, type ToolOf } from "./tool";
import type { ResultWeek } from "./week";
import { broadcastOut, INVESTOR_UPDATES, journeysOf, pageAt, postOut, type WeekOut, type WentOut } from "./wentOut";

/**
 * What came from the things a brand put out (BRAND_RESULT_ENABLED): of a week's number, the part
 * whose way here can be seen.
 *
 * - Sign-ups: by the tag on the link somebody arrived by, else by the article they signed up on or
 *   came straight from. The tag goes first: a post that sent somebody to an article brought them. It is
 *   read from the page they signed up on, and from the one they came straight from.
 * - An app's own event: by a click in one of the brand's emails, by the same person, in the day before
 *   they did it. An app can't see which post or newsletter somebody came from, so those get no count.
 * - Something done on the brand's site: by the tag on the link its visit is put down to, else by the
 *   article that visit began on, as the tool that counts it says. A newsletter's readers and a journey's
 *   people do these too, so here a tag in an email counts as a post's does.
 * - Payments: the tool doesn't say how anybody got there, so none are traced.
 *
 * A click alone is never a result: only what the number itself counted is looked at, each thing once,
 * and in an app each person once, however often they did it. Whatever isn't traced is the rest of the
 * number, so the two always add up. It is a low count on purpose: somebody can come back later another
 * way, lose the tag by looking at other pages first, or join through the brand's own form, which says
 * nothing of how they got there. So beside what nobody was seen to come from it says none was traced,
 * never that it brought nobody.
 */
export interface WeekItem extends WentOut {
  /**
   * How many were traced to it: 0 is none we saw, never that it brought nobody. Null when nobody could
   * be, such as for a post with no tagged link in it or a journey whose clicks aren't tracked, and when
   * somebody was seen at it but is counted for something else.
   */
  came: number | null;
  /** It went out before the week, and still brought something in it. */
  earlier?: true;
}

export interface WeekTrace {
  /** The week's own in the order they went out, then its journeys, then what went out before and still brought something. */
  items: WeekItem[];
  /** How many of the number were traced to any of it. Null when this number can't be traced, or there is none. */
  traced: number | null;
  /** What there was no room for: how many things, and how many came from them. */
  more: { things: number; came: number } | null;
  /** There was more than is read here, so something may be missing. */
  capped: boolean;
  /** The number's own tool says that what brought them isn't exact, so something may be missing. */
  inexactTrace?: true;
}

/** What came from each thing, before it is laid out for a card. */
interface Traced {
  tally: Tally;
  /** There were more than is read here. */
  capped: boolean;
  /** The tool says its answer isn't exact. */
  inexact?: boolean;
  /** Whether somebody who came from this could be seen to have. */
  traceable: (item: WentOut) => boolean;
  /** What somebody counted for another thing was seen at too, by its key: with nobody of its own, none wouldn't be so of it. */
  also: ReadonlySet<string>;
}

/** The most kept with a week, so a card stays one somebody reads. */
export const ITEMS_MAX = 30;
export const ROWS_MAX = { signups: 10_000, events: 10_000, clicks: 10_000 } as const;
const DAY_MS = 86_400_000;

/** Each thing that went out, with how many came from it: the week's own from the start, the rest once something does. */
type Tally = Map<string, { item: WentOut; own: boolean; n: number }>;
const keyOf = (i: WentOut) => `${i.kind}|${i.id}`;
const tallyOf = (items: readonly WentOut[]): Tally => new Map(items.map((item) => [keyOf(item), { item, own: true, n: 0 }]));
function addTo(tally: Tally, item: WentOut, n = 1): void {
  const there = tally.get(keyOf(item));
  if (there) there.n += n;
  else tally.set(keyOf(item), { item, own: false, n });
}

// ── Sign-ups ─────────────────────────────────────────────────────────────────

/** What each of these codes was in: this week's things first, then anything the brand ever sent. */
async function behindCodes(ctx: TenantContext, codes: readonly string[], out: WeekOut, db?: FirestoreLike): Promise<Map<string, WentOut>> {
  const behind = new Map(out.items.flatMap((i) => (i.code && codes.includes(i.code) ? [[i.code, i] as const] : [])));
  let left = codes.filter((c) => !behind.has(c));
  if (!left.length) return behind;
  const { posts, broadcasts } = await sentWithCodes(ctx, left, db);
  for (const [code, post] of posts) {
    const item = await postOut(ctx, post, db);
    if (item) behind.set(code, item);
  }
  for (const [code, b] of broadcasts) behind.set(code, broadcastOut(b));
  left = left.filter((c) => !behind.has(c));
  if (!left.length) return behind;
  const { found } = await journeyEmailsWithCodes(ctx, left, db);
  const journeys = await journeysOf(ctx, [...new Set([...found.values()].map((s) => s.journeyId))], db);
  for (const [code, step] of found) behind.set(code, { kind: "journey", ...journeys.get(step.journeyId)!, at: null, sent: 0 });
  return behind;
}

/** The code in an address's own tag. */
const codeIn = (address: string | null | undefined): string => (address && URL.canParse(address) && new URL(address).searchParams.get("utm_content")?.trim()) || "";

async function traceSignups(ctx: TenantContext, week: ResultWeek, out: WeekOut, db?: FirestoreLike): Promise<Traced> {
  const [investors, rows] = await Promise.all([
    investorLaunches(ctx, db),
    forTenant(ctx, db).signups.findFields(["campaignId", "utm", "pageUrl", "referrerUrl"], {
      where: [["createdAt", ">=", week.start], ["createdAt", "<", week.end]],
      orderBy: [["createdAt", "asc"]],
      limit: ROWS_MAX.signups,
    }),
  ]);
  const signups = rows.filter((s) => !investors.has(s.campaignId)).map((s) => ({ ...s, codes: [s.utm?.content?.trim() ?? "", codeIn(s.referrerUrl)].filter(isLinkCode) }));
  const behind = await behindCodes(ctx, [...new Set(signups.flatMap((s) => s.codes))], out, db);
  const articleAt = (address: string | null | undefined) => out.articles.get(pageAt(address) ?? "");
  const tally = tallyOf(out.items);
  const also = new Set<string>();
  for (const s of signups) {
    const [from, ...others] = [...s.codes.map((c) => behind.get(c)), articleAt(s.pageUrl), articleAt(s.referrerUrl)].filter((i) => i !== undefined);
    if (from) addTo(tally, from);
    others.forEach((i) => also.add(keyOf(i)));
  }
  // A newsletter's readers and a journey's people have already joined, so of those none would say nothing.
  const pages = new Set([...out.articles.values()].map((a) => a.id));
  return { tally, capped: rows.length >= ROWS_MAX.signups, traceable: (i) => (i.kind === "article" ? pages.has(i.id) : !!i.code && (i.kind === "linkedin" || i.kind === "x")), also };
}

// ── An app's own event ───────────────────────────────────────────────────────

/** Whether anybody's opens or clicks have ever reached YouGrow. Until one has, nobody can be traced. */
async function clicksAreSeen(ctx: TenantContext, db?: FirestoreLike): Promise<boolean> {
  return (await forTenant(ctx, db).emailEvents.findFields(["type"], { where: [["type", "in", ["open", "click"]]], limit: 1 })).length > 0;
}

/** A click somebody made, with the id of the email's own send row. */
interface Click {
  at: number;
  journeyId: string;
  send: string;
}
/** The most send rows read at once. */
const SENDS_AT_ONCE = 100;

async function traceEvents(ctx: TenantContext, number: { connectionId: string; event: string }, week: ResultWeek, out: WeekOut, db?: FirestoreLike): Promise<Traced> {
  const repos = forTenant(ctx, db);
  const [start, end] = [Date.parse(week.start), Date.parse(week.end)];
  const [rows, clicks] = await Promise.all([
    repos.productEvents.findFields(["productUserId", "personId", "timestamp", "receivedAt"], {
      where: [["connectionId", "==", number.connectionId], ["event", "==", number.event], ["receivedAt", ">=", week.start], ["receivedAt", "<", week.end]],
      orderBy: [["receivedAt", "asc"]],
      limit: ROWS_MAX.events,
    }),
    // A day more is read than the week holds, as a click can reach YouGrow a while after it was made, and two days before
    // it: an app can tell of something the day after it was done, and the click behind that is up to a day older still.
    repos.emailEvents.findFields(["journeyId", "nodeId", "variantId", "enrolmentId", "recipientKind", "connectionId", "signupId", "personId", "ts"], {
      where: [["type", "==", "click"], ["createdAt", ">=", new Date(start - 2 * DAY_MS).toISOString()], ["createdAt", "<", new Date(end + DAY_MS).toISOString()]],
      orderBy: [["createdAt", "asc"]],
      limit: ROWS_MAX.clicks,
    }),
  ]);
  // The same person is the same record of the app's own user, or the same person in People.
  const user = (connectionId: string, id: string) => `user|${connectionId}|${id}`;
  const person = (id: string) => `person|${id}`;
  const events = rows.map((e) => {
    // When they did it, as the app says, and never after it told us.
    const told = Date.parse(e.receivedAt);
    return { who: [user(number.connectionId, e.productUserId), ...(e.personId ? [person(e.personId)] : [])], did: Math.min(Date.parse(e.timestamp) || told, told) };
  });
  const made = new Map<string, Click[]>();
  for (const c of clicks) {
    if (c.journeyId.startsWith(INVESTOR_UPDATES) || (c.connectionId && out.tests.has(c.connectionId))) continue;
    const who = [...(c.recipientKind === "product_user" && c.connectionId ? [user(c.connectionId, c.signupId)] : []), ...(c.personId ? [person(c.personId)] : [])];
    for (const key of who) {
      const theirs = made.get(key) ?? [];
      theirs.push({ at: Date.parse(c.ts), journeyId: c.journeyId, send: emailEventId({ ...c, type: "send" }) });
      made.set(key, theirs);
    }
  }
  /** The click behind each person who did it, and those behind what they did again, leaving out clicks in a test. */
  const behind = (tests: ReadonlySet<string>): { first: Click[]; again: Click[] } => {
    const counted = new Set<string>();
    const found = { first: [] as Click[], again: [] as Click[] };
    for (const { who, did } of events) {
      const again = who.some((key) => counted.has(key));
      const last = who.flatMap((key) => made.get(key) ?? []).filter((c) => !tests.has(c.send) && c.at <= did && c.at >= did - DAY_MS).sort((a, b) => b.at - a.at)[0];
      if (last) found[again ? "again" : "first"].push(last);
      // Every record of somebody already counted is theirs too.
      if (last || again) who.forEach((key) => counted.add(key));
    }
    return found;
  };
  // A click doesn't say it was in a journey's test, but the email's send row does. Only those that would count are looked up.
  const [tests, looked] = [new Set<string>(), new Set<string>()];
  let from = behind(tests);
  const all = () => [...from.first, ...from.again];
  for (let ask: string[]; (ask = [...new Set(all().map((c) => c.send))].filter((id) => !looked.has(id)).slice(0, SENDS_AT_ONCE)).length; from = behind(tests)) {
    const sends = await Promise.all(ask.map((id) => repos.emailEvents.getById(id)));
    ask.forEach((id, i) => {
      looked.add(id);
      if (sends[i]?.test) tests.add(id);
    });
  }
  const journeys = await journeysOf(ctx, [...new Set(all().map((c) => c.journeyId))], db);
  const itemOf = (c: Click): WentOut => ({ kind: "journey", ...journeys.get(c.journeyId)!, at: null, sent: 0 });
  const tally = tallyOf(out.items);
  for (const c of from.first) addTo(tally, itemOf(c));
  const clicksReachUs = clicks.length > 0 || (await clicksAreSeen(ctx, db));
  return {
    tally,
    capped: rows.length >= ROWS_MAX.events || clicks.length >= ROWS_MAX.clicks,
    traceable: (i) => clicksReachUs && i.kind === "journey" && out.tracked.get(i.id) === number.connectionId,
    also: new Set(from.again.map((c) => keyOf(itemOf(c)))),
  };
}

// ── Something done on the site ───────────────────────────────────────────────

/**
 * The path of a page, as pageAt writes it: a tool says which page a visit began on without its host. Empty for a
 * front page. One way of writing it, as a site can give one page by several: capitals, codes for its letters, a slash twice.
 */
function pathOf(page: string | null): string {
  const path = /\/.*$/.exec(page ?? "")?.[0] ?? "";
  let read = path;
  try {
    read = decodeURIComponent(path);
  } catch {
    // Codes that make no letter: compared as they are.
  }
  return read.normalize("NFC").toLowerCase().replace(/\/{2,}/g, "/");
}

/** Everything in something sent that can hold a link. */
async function writtenIn(ctx: TenantContext, { kind, id }: WentOut, db?: FirestoreLike): Promise<Array<string | null | undefined>> {
  const repos = forTenant(ctx, db);
  if (kind !== "linkedin" && kind !== "x") return [(await repos.broadcasts.getById(id))?.body];
  const post = await repos.scheduledPosts.getById(id);
  return [post?.body, post?.renderedVariant, ...(post?.threadParts ?? []), post?.autoPlug?.commentBody];
}

async function traceActions(ctx: TenantContext, tool: ToolOf, action: string, value: number, week: ResultWeek, out: WeekOut, deps: CountDeps): Promise<Traced | NotRead> {
  const answer = value ? await askTool(ctx, tool, ACTIONS_SOURCE.use, { measures: ACTIONS_SOURCE.measures, by: "tag", action, period: week, limit: LIVE_LIMITS.maxRows }, deps) : null;
  if (answer && "missing" in answer) return answer;
  if (answer && !covers(answer.read, week)) return notUsed(tool, "partial");
  const rows = (answer?.read.rows ?? []).map(({ keys, m }) => ({ code: keys.tag && isLinkCode(keys.tag) ? keys.tag : null, page: keys.page, n: m.ga4Actions ?? 0 })).filter((r) => r.n > 0);
  // Two answers of one thing: where the parts come to more than the whole, neither says what brought it.
  if (rows.reduce((all, r) => all + r.n, 0) > value) return notUsed(tool, "failed");
  const behind = await behindCodes(ctx, [...new Set(rows.flatMap((r) => r.code ?? []))], out, deps.db);
  // Two articles of one path, on two of the brand's hosts, can't be told apart by it.
  const byPath = new Map<string, WentOut | null>();
  for (const [page, item] of out.articles) byPath.set(pathOf(page), byPath.has(pathOf(page)) ? null : item);
  const articleOn = (path: string | null | undefined) => byPath.get(pathOf(pageAt(`https://site.invalid${path ?? ""}`))) ?? undefined;
  const tally = tallyOf(out.items);
  const also = new Set<string>();
  for (const { code, page, n } of rows) {
    const [from, ...others] = [code ? behind.get(code) : undefined, articleOn(page)].filter((i) => i !== undefined);
    if (from) addTo(tally, from, n);
    others.forEach((i) => also.add(keyOf(i)));
  }
  const pages = new Set([...byPath.values()].flatMap((a) => (a ? [a.id] : [])));
  return { tally, capped: answer?.read.more ?? false, inexact: answer?.read.inexact ?? false, traceable: (i) => (i.kind === "article" ? pages.has(i.id) : !!i.code), also };
}

/** The same things, with no count beside one whose links open only pages YouGrow serves: a tool on the brand's own site can't see who came by them. */
const whereSeen = (ctx: TenantContext, items: readonly WeekItem[], db?: FirestoreLike): Promise<WeekItem[]> =>
  Promise.all(items.map(async (i) => (i.came === 0 && i.code && !linksOffYouGrow(await writtenIn(ctx, i, db)) ? { ...i, came: null } : i)));

// ── The week ─────────────────────────────────────────────────────────────────

const time = (i: WentOut) => (i.at ? Date.parse(i.at) : 0);

/** The items as a card shows them, and what there was no room for. */
function arranged(items: WeekItem[]): Pick<WeekTrace, "items" | "more"> {
  const place = (i: WeekItem) => (i.earlier ? 2 : i.kind === "journey" ? 1 : 0);
  const inOrder = (a: WeekItem, b: WeekItem) => place(a) - place(b) || (place(a) === 0 ? time(a) - time(b) : (b.came ?? 0) - (a.came ?? 0) || (b.sent ?? 0) - (a.sent ?? 0)) || a.title.localeCompare(b.title);
  // With too many, what brought something stays first, then the newest.
  const kept = [...items].sort((a, b) => (b.came ?? 0) - (a.came ?? 0) || time(b) - time(a)).slice(0, ITEMS_MAX);
  const left = items.filter((i) => !kept.includes(i));
  return { items: kept.sort(inOrder), more: left.length ? { things: left.length, came: left.reduce((n, i) => n + (i.came ?? 0), 0) } : null };
}

/**
 * What went out in the week, with what came from each. `unread`: the number's own tool couldn't say what
 * brought it, so nothing here is traced. Throws when our own records couldn't be read, or changed under
 * the count.
 */
export async function cameFrom(ctx: TenantContext, { number, source }: Pick<ResultPick, "number" | "source">, count: WeekCount, week: ResultWeek, out: WeekOut, deps: CountDeps = {}): Promise<WeekTrace & { unread?: NotRead }> {
  const untraced: WeekTrace = { ...arranged(out.items.map((item) => ({ ...item, came: null }))), traced: null, capped: out.capped };
  if (count.state !== "counted" || number.kind === "payments") return untraced;
  const found =
    number.kind === "signups"
      ? await traceSignups(ctx, week, out, deps.db)
      : number.kind === "event"
        ? await traceEvents(ctx, number, week, out, deps.db)
        : await traceActions(ctx, { connectionId: number.connectionId, source }, number.action, count.value, week, out, deps);
  if ("missing" in found) return { ...untraced, unread: found };
  const { tally, capped, inexact = false, traceable, also } = found;
  const start = Date.parse(week.start);
  const items = [...tally].map(([key, { item, own, n }]): WeekItem => ({
    ...item,
    // Of a week with none at all, none is true of everything.
    came: n > 0 || count.value === 0 || (!capped && !inexact && traceable(item) && !also.has(key)) ? n : null,
    ...(own || time(item) >= start ? {} : { earlier: true as const }),
  }));
  const traced = items.reduce((n, i) => n + (i.came ?? 0), 0);
  // Somebody was removed between the two reads: counted again the next time.
  if (traced > count.value) throw new Error("the week's number changed while it was being traced");
  const laid = arranged(items);
  // Only those that are shown, so a brand that posts a lot asks for no more than a card holds.
  const shown = number.kind === "action" && count.value ? await whereSeen(ctx, laid.items, deps.db) : laid.items;
  return { items: shown, more: laid.more, traced, capped: out.capped || capped, ...(inexact ? { inexactTrace: true as const } : {}) };
}
