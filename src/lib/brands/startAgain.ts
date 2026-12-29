import { LEASE_MS as POST_LEASE_MS, reflectNodeDistribution } from "@/lib/distribute/scheduler";
import { LEASE_MS as EMAIL_LEASE_MS } from "@/lib/email/delivery";
import { neverSentWhileStopped } from "@/lib/invites/waves";
import { pauseAndHoldEveryone } from "@/lib/journey/hold";
import { setLifecycleJourneyStatus } from "@/lib/lifecycle/service";
import { setUnsent } from "@/lib/raise/updates/store";
import { forTenant, type TenantContext } from "@/lib/tenant";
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
 * - A post, a newsletter, an invite, an investor update or an offboarding email that is overdue is
 *   marked not sent, with the reason, for a person to send again if it is still wanted. One due
 *   later goes at its time.
 * - Something a worker was on when the brand stopped may have gone out: it says so.
 * - Its running journeys come back paused, with everyone's place kept, for a person to turn on.
 *
 * Its app's changes were refused meanwhile, so what it knows of the app's users is as old as the stop.
 * It says so: a journey for people who went quiet would otherwise take in the busy ones.
 *
 * What sends nothing is left alone: reading a post's numbers, looking up a company, erasing or
 * moving a person. Each part can run again and does only what is left, so when one fails the brand
 * stays stopped and Start again carries on from there.
 */

/** What Start again holds back, by kind. */
export interface HeldBack {
  /** Posts, on any channel. */
  posts: number;
  /** Comments due under a post that is out already. */
  comments: number;
  /** Newsletters and other emails to a whole list. */
  newsletters: number;
  invites: number;
  /** Investor update emails, one for each person. */
  updates: number;
  /** Emails telling someone they were taken off a waitlist. */
  offboarding: number;
  /** Running journeys, on either engine, that come back paused. */
  journeys: number;
  /** Apps connected to it, whose changes were refused meanwhile. */
  apps: number;
}

const NOTHING: Readonly<HeldBack> = { posts: 0, comments: 0, newsletters: 0, invites: 0, updates: 0, offboarding: 0, journeys: 0, apps: 0 };

/** Rows read at a time, and changed at a time. */
const PAGE = 300;
const AT_ONCE = 20;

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

async function holdBackPosts({ ctx, nowMs, apply, held }: Run): Promise<void> {
  const queue = forTenant(ctx).scheduledPosts;
  const overdue = overdueAt(nowMs, POST_LEASE_MS);
  const at = new Date(nowMs).toISOString();
  // One that is out already only needs marking so, which its worker does.
  const goes = (p: Pick<ScheduledPost, "jobKind" | "publishedRef">) => POST_SENDS[p.jobKind] !== null && !p.publishedRef;
  await eachOverdue(queue, ["jobKind", "publishedRef"], overdue, async (rows) => {
    // One at a time: each also marks its place in its content plan, and a plan can hold many.
    for (const row of rows.filter(goes)) {
      if (apply) {
        const post = await queue.claim(row.id, (cur) =>
          overdue(cur) && goes(cur)
            ? { status: "failed" as const, lastError: cur.status === "processing" && POSTS_FOR_REAL.has(cur.channel) ? STOPPED_AS_IT_WENT : STOPPED_WHEN_DUE, processedAt: at }
            : null,
        );
        if (!post) continue;
        await reflectNodeDistribution(ctx, post, "failed");
      }
      held[POST_SENDS[row.jobKind]!] += 1;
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
  const updates = new Map<string, string[]>();

  const one = async (job: Pick<EmailJob, "id" | "type" | "payload">): Promise<void> => {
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
        return;
      }
      case "invite": {
        const id = String(job.payload.inviteId ?? "");
        const invite = id ? await repos.invites.getById(id) : null;
        // Cancelled, sent or skipped for another reason: its worker only closes the job.
        if (!invite || !(invite.status === "queued" || neverSentWhileStopped(invite)) || (await waveCancelled(invite.waveId))) return;
        if (apply) {
          await repos.invites.claim(id, (cur) => (cur.status === "queued" ? { status: "skipped" as const, skipReason: STOPPED_WHEN_DUE, updatedAt: at } : null));
          // Its job goes, so a later wave can queue the invite again.
          await repos.emailJobs.deleteUnless(job.id, (cur) => !goes(cur));
        }
        held.invites += 1;
        return;
      }
      case "raise_update": {
        const id = String(job.payload.updateId ?? "");
        updates.set(id, [...(updates.get(id) ?? []), job.id]);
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
  await eachOverdue(repos.emailJobs, ["type", "payload", "emailSentAt"], overdue, (rows) => mapLimit(rows.filter((j) => !j.emailSentAt), AT_ONCE, one));

  for (const [updateId, jobs] of updates) {
    if (apply) {
      // The update first: a run that fails after this finds the same emails, and says the same.
      if (!(await setUnsent(ctx, updateId, jobs.length))) continue; // No such update: its worker only closes the jobs.
      await mapLimit(jobs, AT_ONCE, (id) => repos.emailJobs.deleteUnless(id, (cur) => !goes(cur)));
    }
    held.updates += jobs.length;
  }
}

async function holdBackJourneys({ ctx, nowMs, apply, held }: Run): Promise<void> {
  const repos = forTenant(ctx);
  // The original engine's, one for each launch.
  const originals = await repos.journeys.find({ where: [["status", "==", "active"]] });
  for (const journey of originals) {
    if (apply) await pauseAndHoldEveryone(ctx, journey, { now: nowMs });
    held.journeys += 1;
  }
  const launches = new Set(originals.map((j) => j.campaignId));
  for (const journey of await repos.lifecycleJourneys.find({ where: [["status", "==", "active"]] })) {
    if (apply) await setLifecycleJourneyStatus(ctx, journey.id, "paused", { nowMs });
    // A launch that moved engines while people were still finishing on the first has both, as one journey on its page.
    if (!(journey.audience?.kind === "waitlist" && launches.has(journey.audience.campaignId))) held.journeys += 1;
  }
}

async function run(ctx: TenantContext, apply: boolean): Promise<HeldBack> {
  const held = { ...NOTHING };
  const one: Run = { ctx, nowMs: Date.now(), apply, held };
  await holdBackPosts(one);
  await holdBackEmails(one);
  await holdBackJourneys(one);
  held.apps = await forTenant(ctx).productConnections.count([["status", "==", "active"]]);
  return held;
}

/** What Start again would hold back now. Reads only. */
export const whatIsOverdue = (ctx: TenantContext): Promise<HeldBack> => run(ctx, false);

/** Hold it back. Only for a stopped brand, just before it opens. */
export const holdBackOverdue = (ctx: TenantContext): Promise<HeldBack> => run(ctx, true);

const KINDS: ReadonlyArray<[keyof HeldBack, one: string, many: string]> = [
  ["posts", "post", "posts"],
  ["comments", "comment under a post", "comments under posts"],
  ["newsletters", "newsletter or email to a list", "newsletters or emails to a list"],
  ["invites", "invite", "invites"],
  ["updates", "investor update email", "investor update emails"],
  ["offboarding", "offboarding email", "offboarding emails"],
];

const listed = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** What is held back, in words that read right before and after: a line for what won't go, one for the journeys, and one for its apps when it has any. Pure. */
export function heldBackWords(held: HeldBack): string[] {
  const parts = KINDS.filter(([kind]) => held[kind] > 0).map(([kind, one, many]) => `${held[kind].toLocaleString("en-GB")} ${held[kind] === 1 ? one : many}`);
  const alone = KINDS.reduce((n, [kind]) => n + held[kind], 0) === 1;
  return [
    parts.length
      ? `Due while it was stopped, so marked not sent: ${listed(parts)}. Someone in the brand can send ${alone ? "it" : "them"} again if ${alone ? "it's" : "they're"} still wanted.`
      : "Nothing came due while it was stopped.",
    held.journeys === 0
      ? "It has no running journeys to pause."
      : held.journeys === 1
        ? "1 journey comes back paused, with everyone's place kept. Someone in the brand turns it on again."
        : `${held.journeys.toLocaleString("en-GB")} journeys come back paused, with everyone's place kept. Someone in the brand turns them on again.`,
    ...(held.apps
      ? [`What ${held.apps === 1 ? "its app" : `its ${held.apps.toLocaleString("en-GB")} apps`} sent while it was stopped was refused, so people who were active can look quiet. ${held.apps === 1 ? "The app" : "Each app"} has to send every user's current state again before anyone turns a journey on.`]
      : []),
  ];
}
