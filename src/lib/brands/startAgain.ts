import { AUTO_PLUG_WINDOW_MS } from "@/lib/distribute/autoPlug";
import { LEASE_MS as POST_LEASE_MS, reflectNodeDistribution } from "@/lib/distribute/scheduler";
import { LEASE_MS as EMAIL_LEASE_MS } from "@/lib/email/delivery";
import { heldBackByStop } from "@/lib/invites/waves";
import { pauseAndHoldEveryone } from "@/lib/journey/hold";
import { setLifecycleJourneyStatus } from "@/lib/lifecycle/service";
import { setUnsent } from "@/lib/raise/updates/store";
import { forTenant, googleNow, type TenantContext } from "@/lib/tenant";
import type { TenantCollection } from "@/lib/tenant/repository";
import type { EmailJob } from "@/lib/types/emailJob";
import type { ScheduledPost, ScheduledPostJobKind } from "@/lib/types/scheduledPost";
import { mapLimit } from "@/lib/work/scope";
import { STOPPED_AS_IT_WENT, STOPPED_WHEN_DUE } from "./notSent";

/**
 * What Start again does before it opens a stopped brand (src/lib/brands/stop.ts), so nothing goes out
 * late (Work task 81). Jobs don't run while a brand is stopped, so its queues hold everything that
 * came due meanwhile, and the first run after it opens would send the lot.
 *
 * - A post, a newsletter, an invite or an investor update that is overdue is marked not sent, with
 *   the reason, for a person to send again if it is still wanted. One due later goes at its time.
 * - An overdue offboarding email is dropped, and so is a comment waiting under a post that has had its
 *   three days: nothing can send either again. A post still in them is looked at as before, and
 *   gets its comment only if it earns it.
 * - Something a worker was on when the brand stopped may have gone out: it says so.
 * - Its running journeys come back paused, with everyone's place kept, for a person to turn on.
 *
 * Its app's changes were refused meanwhile, so what it knows of the app's users is as old as the stop.
 * It says so, and what the app has to send again: once before a journey is turned on, since one for
 * people who went quiet would take in the busy ones, and once after, since a journey takes in only
 * the new users it hears of while it is on. Where going live looks for them by itself
 * (src/lib/lifecycle/goLive.ts), each journey looks once more when it is turned on.
 *
 * What sends nothing is left alone: reading a post's numbers, looking up a company, erasing or
 * moving a person. Each part can run again and does only what is left, so when one fails the brand
 * stays stopped and Start again carries on from there. The next run doesn't find what this one held
 * back, so a run that fails says how much that was (StartCutShort).
 */

/** What Start again holds back, by kind. */
export interface HeldBack {
  /** Posts, on any channel. */
  posts: number;
  /** Newsletters and other emails to a whole list. */
  newsletters: number;
  invites: number;
  /** Investor update emails, one for each person. */
  updates: number;
  /** How many of those a worker was on as the brand stopped, so they may have gone out. */
  unsure: number;
  /** Comments that waited under a post for it to do well, whose time is over. Nothing sends them again. */
  comments: number;
  /** Emails telling someone they were taken off a waitlist. Nothing sends them again. */
  offboarding: number;
  /** Running journeys, on either engine, that come back paused. */
  journeys: number;
  /** Apps of its own connected to it, one paused there too, whose changes were refused meanwhile. A Sandbox isn't one. */
  apps: number;
}

const NOTHING: Readonly<HeldBack> = { posts: 0, newsletters: 0, invites: 0, updates: 0, unsure: 0, comments: 0, offboarding: 0, journeys: 0, apps: 0 };

/** Start again failed part way, with the brand still stopped. */
export class StartCutShort extends Error {
  constructor(
    /** What it had held back by then. Another run finds only the rest. */
    readonly held: HeldBack,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "StartCutShort";
  }
}

/** Rows read at a time, and changed at a time. */
const PAGE = 300;
const AT_ONCE = 20;

/** `fn` for each, some at a time. When one fails no more are begun, and those under way finish first, so each is counted or left. */
async function forEach<T>(items: readonly T[], fn: (item: T) => Promise<unknown>): Promise<void> {
  const failed: unknown[] = [];
  await mapLimit(items, AT_ONCE, async (item) => {
    if (failed.length) return;
    await fn(item).catch((err: unknown) => failed.push(err));
  });
  if (failed.length) throw failed[0];
}

type Queued = { id: string; tenantId: string; status: string; scheduledAt: string; claimedAt?: string | null };

/**
 * Whether a job would run now, by the workers' own rule: due, or claimed by a worker that never
 * finished it. One a worker is on is neither.
 */
function overdueAt(nowMs: number, leaseMs: number) {
  const now = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - leaseMs).toISOString();
  return (row: Pick<Queued, "status" | "scheduledAt" | "claimedAt">): boolean =>
    row.status === "pending" ? row.scheduledAt <= now : row.status === "processing" && typeof row.claimedAt === "string" && row.claimedAt <= staleBefore;
}

/** Every job in a queue that would run now, a page at a time, by id: one that changes on the way never moves the next page. */
async function eachOverdue<T extends Queued, K extends keyof T & string>(
  queue: TenantCollection<T>,
  fields: readonly K[],
  overdue: (row: Pick<Queued, "status" | "scheduledAt" | "claimedAt">) => boolean,
  visit: (rows: Array<Pick<T, K | "id">>) => Promise<unknown>,
): Promise<void> {
  const read = ["status", "scheduledAt", "claimedAt", ...fields] as K[];
  for (const status of ["pending", "processing"]) {
    let last: string | null = null;
    for (;;) {
      const rows: Array<Pick<T, K | "id">> = await queue.findFields(read, {
        where: [["status", "==", status]],
        orderBy: [["__name__", "asc"]],
        limit: PAGE,
        ...(last ? { startAfter: [last] } : {}),
      });
      const due = rows.filter((row) => overdue(row as unknown as Queued));
      if (due.length) await visit(due);
      if (rows.length < PAGE) break;
      last = rows[rows.length - 1]!.id;
    }
  }
}

interface Run {
  ctx: TenantContext;
  nowMs: number;
  /** False for a look at what it would do. */
  apply: boolean;
  held: HeldBack;
}

/** What each kind of job sends, or null when it sends nothing. A new kind doesn't compile until it says. */
const POST_SENDS: Record<ScheduledPostJobKind, "posts" | "comments" | null> = {
  publish: "posts",
  auto_plug_comment: "comments",
  performance_fetch: null,
  // Not built: their worker refuses them.
  auto_engage_draft: null,
  auto_dm: null,
  li_connection_request: null,
  li_dm_held: null,
  li_dm_release: null,
};

/** Where a post goes out for real, so one left half way may be out. */
const POSTS_FOR_REAL = new Set(["x", "linkedin"]);
const halfWay = (p: Pick<ScheduledPost, "jobKind" | "status" | "channel">) => p.jobKind === "publish" && p.status === "processing" && POSTS_FOR_REAL.has(p.channel);

async function holdBackPosts({ ctx, nowMs, apply, held }: Run): Promise<void> {
  const queue = forTenant(ctx).scheduledPosts;
  const overdue = overdueAt(nowMs, POST_LEASE_MS);
  const at = new Date(nowMs).toISOString();
  // A comment's job is only a look at how the post it waits under does, for three days from its publish.
  const stillLooks = (p: Pick<ScheduledPost, "jobKind" | "createdAt">) => p.jobKind === "auto_plug_comment" && nowMs <= Date.parse(p.createdAt) + AUTO_PLUG_WINDOW_MS;
  // One that is out already only needs marking so, which its worker does.
  const goes = (p: Pick<ScheduledPost, "jobKind" | "publishedRef" | "createdAt">) => POST_SENDS[p.jobKind] !== null && !p.publishedRef && !stillLooks(p);
  await eachOverdue(queue, ["jobKind", "publishedRef", "createdAt", "channel", "status"], overdue, async (rows) => {
    // One at a time: each also marks its place in its content plan, and a plan can hold many.
    for (const row of rows.filter(goes)) {
      if (apply) {
        const post = await queue.claim(row.id, (cur) =>
          overdue(cur) && goes(cur)
            ? { status: "failed" as const, lastError: halfWay(cur) ? STOPPED_AS_IT_WENT : STOPPED_WHEN_DUE, processedAt: at }
            : null,
        );
        if (!post) continue;
        await reflectNodeDistribution(ctx, post, "failed");
      }
      held[POST_SENDS[row.jobKind]!] += 1;
      if (halfWay(row)) held.unsure += 1;
    }
  });
}

async function holdBackEmails(run: Run): Promise<void> {
  const { ctx, nowMs, apply, held } = run;
  const repos = forTenant(ctx);
  const overdue = overdueAt(nowMs, EMAIL_LEASE_MS);
  const at = new Date(nowMs).toISOString();
  const goes = (j: Pick<EmailJob, "status" | "scheduledAt" | "claimedAt" | "emailSentAt">) => overdue(j) && !j.emailSentAt;
  const cancelledWaves = new Map<string, Promise<boolean>>();
  const waveCancelled = (id: string) => {
    if (!cancelledWaves.has(id)) cancelledWaves.set(id, repos.inviteWaves.getById(id).then((w) => !w || w.status === "cancelled"));
    return cancelledWaves.get(id)!;
  };
  /** Investor update emails, by update: each update is marked once, before its emails go. */
  const updates = new Map<string, Array<Pick<EmailJob, "id" | "status">>>();
  /** A worker was on it: the email may have left before it could say so. */
  const halfSent = (job: Pick<EmailJob, "status">) => Number(job.status === "processing");

  const one = async (job: Pick<EmailJob, "id" | "type" | "payload" | "status">): Promise<void> => {
    switch (job.type) {
      case "broadcast": {
        const id = String(job.payload.broadcastId ?? "");
        const b = id ? await repos.broadcasts.getById(id) : null;
        if (!b || b.status === "sent") return; // Out already, or gone: its worker only closes the job.
        if (apply) {
          const marked = await repos.broadcasts.claim(id, (cur) =>
            cur.status === "sent" ? null : { status: "failed" as const, lastError: cur.mailchimpCampaignId ? STOPPED_AS_IT_WENT : STOPPED_WHEN_DUE, scheduledAt: null },
          );
          if (!marked) return;
          await repos.emailJobs.claim(job.id, (cur) => (goes(cur) ? { status: "failed" as const, lastError: STOPPED_WHEN_DUE, processedAt: at } : null));
        }
        held.newsletters += 1;
        held.unsure += Number(Boolean(b.mailchimpCampaignId));
        return;
      }
      case "invite": {
        const id = String(job.payload.inviteId ?? "");
        const invite = id ? await repos.invites.getById(id) : null;
        // Cancelled, sent or skipped for another reason: its worker only closes the job.
        if (!invite || !(invite.status === "queued" || heldBackByStop(invite)) || (await waveCancelled(invite.waveId))) return;
        if (apply) {
          const skipReason = halfSent(job) ? STOPPED_AS_IT_WENT : STOPPED_WHEN_DUE;
          await repos.invites.claim(id, (cur) => (cur.status === "queued" ? { status: "skipped" as const, skipReason, updatedAt: at } : null));
          // Its job goes, so a later wave can queue the invite again.
          await repos.emailJobs.deleteUnless(job.id, (cur) => !goes(cur));
        }
        held.invites += 1;
        held.unsure += halfSent(job);
        return;
      }
      case "raise_update": {
        const id = String(job.payload.updateId ?? "");
        updates.set(id, [...(updates.get(id) ?? []), job]);
        return;
      }
      case "lifecycle":
        if (apply && !(await repos.emailJobs.claim(job.id, (cur) => (goes(cur) ? { status: "done" as const, endedReason: "brand_stopped" as const, processedAt: at } : null)))) return;
        held.offboarding += 1;
        return;
      // A journey's steps wait with their journey (holdBackJourneys). The rest send nothing.
      case "journey_step":
      case "contact_enrich":
      case "contact_erase":
      case "person_repoint":
        return;
      default: {
        const unhandled: never = job.type;
        throw new Error(`unknown job type: ${String(unhandled)}`);
      }
    }
  };
  await eachOverdue(repos.emailJobs, ["type", "payload", "emailSentAt", "status"], overdue, (rows) => forEach(rows.filter((j) => !j.emailSentAt), one));

  for (const [updateId, jobs] of updates) {
    if (apply) {
      const all = await repos.emailJobs.count([["payload.updateId", "==", updateId]]);
      const unsure = jobs.reduce((n, job) => n + halfSent(job), 0);
      // The update first: a run that fails after this finds the same emails, and its page says the same.
      if (!(await setUnsent(ctx, updateId, { left: jobs.length, unsure, jobs: all }))) continue; // No such update: its worker only closes the jobs.
    }
    await forEach(jobs, async (job) => {
      if (apply) await repos.emailJobs.deleteUnless(job.id, (cur) => !goes(cur));
      held.updates += 1;
      held.unsure += halfSent(job);
    });
  }
}

async function holdBackJourneys({ ctx, nowMs, apply, held }: Run): Promise<void> {
  const repos = forTenant(ctx);
  // The original engine's, one for each launch.
  const originals = await repos.journeys.find({ where: [["status", "==", "active"]] });
  const launches = new Set(originals.map((j) => j.campaignId));
  for (const journey of await repos.lifecycleJourneys.find({ where: [["status", "==", "active"]] })) {
    if (apply) {
      // Before it is paused: a run that fails in between finds it still running, and does both.
      if (journey.goLiveSweep) await repos.lifecycleJourneys.update(journey.id, { goLiveSweep: null });
      await setLifecycleJourneyStatus(ctx, journey.id, "paused", { nowMs, withLaunch: true });
    }
    // A launch that moved engines while people were still finishing on the first has both, as one
    // journey on its page. It counts once the original is paused too, which is why that goes last.
    if (!(journey.audience?.kind === "waitlist" && launches.has(journey.audience.campaignId))) held.journeys += 1;
  }
  for (const journey of originals) {
    if (apply) await pauseAndHoldEveryone(ctx, journey, { now: nowMs });
    held.journeys += 1;
  }
}

async function run(ctx: TenantContext, apply: boolean): Promise<HeldBack> {
  const held = { ...NOTHING };
  try {
    // What is overdue goes by the clock the brand's own jobs go by, whatever this computer's says.
    const one: Run = { ctx, nowMs: await googleNow(ctx.tenantId), apply, held };
    await holdBackPosts(one);
    await holdBackEmails(one);
    await holdBackJourneys(one);
    held.apps = await forTenant(ctx).productConnections.count([
      ["kind", "==", "custom"],
      ["status", "in", ["active", "paused"]],
    ]);
  } catch (err) {
    throw apply ? new StartCutShort(held, err) : err;
  }
  return held;
}

/** What Start again would hold back now. Reads only. */
export const whatIsOverdue = (ctx: TenantContext): Promise<HeldBack> => run(ctx, false);

/** Hold it back. Only for a stopped brand, just before it opens. Throws StartCutShort when it fails part way. */
export const holdBackOverdue = (ctx: TenantContext): Promise<HeldBack> => run(ctx, true);

type Kind = [keyof HeldBack, one: string, many: string];
/** What somebody in the brand can send again. */
const AGAIN: readonly Kind[] = [
  ["posts", "post", "posts"],
  ["newsletters", "newsletter or email to a list", "newsletters or emails to a list"],
  ["invites", "invite", "invites"],
  ["updates", "investor update email", "investor update emails"],
];
/** What nothing sends again. */
const DROPPED: readonly Kind[] = [
  ["comments", "comment waiting under a post", "comments waiting under posts"],
  ["offboarding", "offboarding email", "offboarding emails"],
];

const listed = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/**
 * What is held back, in words that read right before and after, and on a run that carries on from one
 * that failed: a line for what somebody can send again, one for what is dropped, one for the journeys,
 * and one for its apps. `cutShort` is for a run that failed: only what it did. Pure.
 */
export function heldBackWords(held: HeldBack, { cutShort = false }: { cutShort?: boolean } = {}): string[] {
  const of = (kinds: readonly Kind[]) => ({
    words: listed(kinds.filter(([kind]) => held[kind] > 0).map(([kind, one, many]) => `${held[kind].toLocaleString("en-GB")} ${held[kind] === 1 ? one : many}`)),
    n: kinds.reduce((sum, [kind]) => sum + held[kind], 0),
  });
  const [again, dropped] = [of(AGAIN), of(DROPPED)];
  const many = held.apps > 1;
  const unsure = held.unsure === 0 ? "" : again.n === 1 ? " It was on its way as the brand stopped, so check whether it went first." : ` ${held.unsure.toLocaleString("en-GB")} of them ${held.unsure === 1 ? "was on its" : "were on their"} way as the brand stopped, so check whether ${held.unsure === 1 ? "it" : "they"} went first.`;
  const queued = [
    ...(again.n
      ? [`Due while it was stopped, so marked not sent: ${again.words}. Someone in the brand can send ${again.n === 1 ? "it" : "them"} again if ${again.n === 1 ? "it's" : "they're"} still wanted.${unsure}`]
      : []),
    ...(dropped.n ? [`Too late now, so dropped: ${dropped.words}. Nothing can send ${dropped.n === 1 ? "it" : "them"} again.`] : []),
  ];
  const journeys =
    held.journeys === 0
      ? []
      : held.journeys === 1
        ? ["1 journey comes back paused, with everyone's place kept. Someone in the brand turns it on again. Whoever has waited too long by then leaves it instead."]
        : [`${held.journeys.toLocaleString("en-GB")} journeys come back paused, with everyone's place kept. Someone in the brand turns them on again. Whoever has waited too long by then leaves instead.`];
  if (cutShort) return [...queued, ...journeys];
  return [
    ...(queued.length ? queued : ["Nothing is waiting that came due while it was stopped."]),
    ...(journeys.length ? journeys : ["It has no running journeys to pause."]),
    ...(held.apps
      ? [
          `What ${many ? `its ${held.apps.toLocaleString("en-GB")} apps` : "its app"} sent while it was stopped was refused, so people who were active can look quiet. Wait a minute after it opens, then have ${many ? "each app" : "the app"} send every user's current state again, before anyone turns a journey on. Have ${many ? "each" : "it"} send them once more when the journeys are on, so whoever signed up meanwhile is taken in. A journey leaves out sign-ups older than its settings say, 72 hours unless changed, so after a longer stop raise "Ignore events older than (hours)" and publish it first.`,
        ]
      : []),
  ];
}
