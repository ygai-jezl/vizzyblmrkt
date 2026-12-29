import { emailEventId } from "@/lib/email/events";
import { siteOf, sitesOf } from "@/lib/knowledge/site";
import { isLinkCode } from "@/lib/linkTags/code";
import { journeyEmailsWithCodes, sentWithCodes } from "@/lib/linkTags/names";
import { IDEA_PAGE_RE } from "@/lib/linkTags/tag";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultNumber } from "@/lib/types/brandResult";
import type { WeekCount } from "./count";
import { investorLaunches } from "./signups";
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
 * - Payments: the tool doesn't say how anybody got there, so none are traced.
 *
 * A click alone is never a result: only what the number itself counted is looked at, each thing once,
 * and in an app each person once, however often they did it. Whatever isn't traced is the rest of the
 * number, so the two always add up. It is a low count on purpose: somebody who came back later
 * another way isn't in it.
 */
export interface WeekItem extends WentOut {
  /**
   * How many came from it. Null when that can't be seen, or when none seen wouldn't mean none, such as
   * a post with no tagged link in it, a journey whose clicks aren't tracked, or an article, or a post
   * that links to one: people can leave it for a page on another site.
   */
  came: number | null;
  /** It went out before the week, and still brought something in it. */
  earlier?: true;
}

export interface WeekTrace {
  /** The week's own in the order they went out, then its journeys, then what went out before and still brought something. */
  items: WeekItem[];
  /** How many of the number came from all of it. Null when this number can't be traced, or nobody any of it brought would have been seen. */
  traced: number | null;
  /** What there was no room for: how many things, and how many came from them. */
  more: { things: number; came: number } | null;
  /** There was more than is read here, so something may be missing. */
  capped: boolean;
}

/** What came from each thing, before it is laid out for a card. */
interface Traced {
  tally: Tally;
  /** There were more than is read here. */
  capped: boolean;
  /** Whether whoever came from this would have been seen, so with none seen the card may say none. */
  sees: (item: WentOut) => boolean;
}

/** The most kept with a week, so a card stays one somebody reads. */
export const ITEMS_MAX = 30;
export const ROWS_MAX = { signups: 10_000, events: 10_000, clicks: 10_000 } as const;
const DAY_MS = 86_400_000;

/** Each thing that went out, with how many came from it: the week's own from the start, the rest once something does. */
type Tally = Map<string, { item: WentOut; own: boolean; n: number }>;
const keyOf = (i: WentOut) => `${i.kind}|${i.id}`;
const tallyOf = (items: readonly WentOut[]): Tally => new Map(items.map((item) => [keyOf(item), { item, own: true, n: 0 }]));
function addTo(tally: Tally, item: WentOut): void {
  const there = tally.get(keyOf(item));
  if (there) there.n += 1;
  else tally.set(keyOf(item), { item, own: false, n: 1 });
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
    forTenant(ctx, db).signups.findFields(["campaignId", "utm", "pageUrl", "referrerUrl", "joinedVia"], {
      where: [["createdAt", ">=", week.start], ["createdAt", "<", week.end]],
      orderBy: [["createdAt", "asc"]],
      limit: ROWS_MAX.signups,
    }),
  ]);
  const signups = rows.filter((s) => !investors.has(s.campaignId)).map((s) => ({ ...s, codes: [s.utm?.content?.trim() ?? "", codeIn(s.referrerUrl)].filter(isLinkCode) }));
  const behind = await behindCodes(ctx, [...new Set(signups.flatMap((s) => s.codes))], out, db);
  const articleAt = (address: string | null | undefined) => out.articles.get(pageAt(address) ?? "");
  const tally = tallyOf(out.items);
  const left: typeof signups = [];
  for (const s of signups) {
    const from = s.codes.map((c) => behind.get(c)).find(Boolean) ?? articleAt(s.pageUrl) ?? articleAt(s.referrerUrl);
    if (from) addTo(tally, from);
    else left.push(s);
  }
  // Whoever opens a tagged link and signs up there says so. Going on to another page first can lose the tag, so none
  // is said only of a post whose every link opens a page people sign up on (our own hosted one, or one somebody did
  // that week), and while nobody is left who may have been its own: one the brand's own form sent, which says nothing
  // of how they got there, or one who came over from another page of that site. Never of anything else: a newsletter's
  // readers and a journey's people have already joined, and an article's can sign up anywhere.
  const forms = new Set(signups.flatMap((s) => pageAt(s.pageUrl) ?? []));
  const cameOver = sitesOf(left.map((s) => s.referrerUrl));
  const allSay = !left.some((s) => s.joinedVia === "site");
  const opensForm = (a: string) => URL.canParse(a) && (IDEA_PAGE_RE.test(new URL(a).pathname) || forms.has(pageAt(a) ?? "")) && !cameOver.has(siteOf(a));
  return {
    tally,
    capped: rows.length >= ROWS_MAX.signups,
    sees: (i) => {
      const links = i.kind === "linkedin" || i.kind === "x" ? (out.links.get(i.code ?? "") ?? []) : [];
      return allSay && links.length > 0 && links.every(opensForm);
    },
  };
}

// ── An app's own event ───────────────────────────────────────────────────────

/** Whether anybody's opens or clicks have ever reached YouGrow. With none, no click seen says nothing. */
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
  /** The click behind each person who did it, leaving out those in a test. */
  const behind = (tests: ReadonlySet<string>): Click[] => {
    const counted = new Set<string>();
    const found: Click[] = [];
    for (const { who, did } of events) {
      const again = who.some((key) => counted.has(key));
      const last = again ? undefined : who.flatMap((key) => made.get(key) ?? []).filter((c) => !tests.has(c.send) && c.at <= did && c.at >= did - DAY_MS).sort((a, b) => b.at - a.at)[0];
      if (last) found.push(last);
      // Every record of somebody already counted is theirs too.
      if (last || again) who.forEach((key) => counted.add(key));
    }
    return found;
  };
  // A click doesn't say it was in a journey's test, but the email's send row does. Only those that would count are looked up.
  const [tests, looked] = [new Set<string>(), new Set<string>()];
  let from = behind(tests);
  for (let ask: string[]; (ask = [...new Set(from.map((c) => c.send))].filter((id) => !looked.has(id)).slice(0, SENDS_AT_ONCE)).length; from = behind(tests)) {
    const sends = await Promise.all(ask.map((id) => repos.emailEvents.getById(id)));
    ask.forEach((id, i) => {
      looked.add(id);
      if (sends[i]?.test) tests.add(id);
    });
  }
  const journeys = await journeysOf(ctx, [...new Set(from.map((c) => c.journeyId))], db);
  const tally = tallyOf(out.items);
  for (const { journeyId } of from) addTo(tally, { kind: "journey", ...journeys.get(journeyId)!, at: null, sent: 0 });
  const clicksReachUs = clicks.length > 0 || (await clicksAreSeen(ctx, db));
  // The click behind something done longer ago may be older than those read.
  const allRead = !events.some((e) => e.did < start - DAY_MS);
  return {
    tally,
    capped: rows.length >= ROWS_MAX.events || clicks.length >= ROWS_MAX.clicks,
    sees: (i) => clicksReachUs && allRead && i.kind === "journey" && out.tracked.get(i.id) === number.connectionId,
  };
}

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

/** What went out in the week, with what came from each. Throws when our own records couldn't be read, or changed under the count. */
export async function cameFrom(ctx: TenantContext, number: ResultNumber, count: WeekCount, week: ResultWeek, out: WeekOut, db?: FirestoreLike): Promise<WeekTrace> {
  if (count.state !== "counted" || number.kind === "payments") return { ...arranged(out.items.map((item) => ({ ...item, came: null }))), traced: null, capped: out.capped };
  const { tally, capped, sees } = number.kind === "signups" ? await traceSignups(ctx, week, out, db) : await traceEvents(ctx, number, week, out, db);
  const start = Date.parse(week.start);
  const items = [...tally.values()].map(({ item, own, n }): WeekItem => ({
    ...item,
    // Of a week with none at all, none is true of everything.
    came: n > 0 || count.value === 0 || (!capped && sees(item)) ? n : null,
    ...(own || time(item) >= start ? {} : { earlier: true as const }),
  }));
  const total = items.reduce((n, i) => n + (i.came ?? 0), 0);
  // Somebody was removed between the two reads: counted again the next time.
  if (total > count.value) throw new Error("the week's number changed while it was being traced");
  return { ...arranged(items), traced: items.some((i) => i.came !== null) ? total : null, capped: out.capped || capped };
}
