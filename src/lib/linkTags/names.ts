import type { CountRow } from "@/lib/analytics/analytics";
import { cutAtWord } from "@/lib/distribute/preview/text";
import { emailNames } from "@/lib/insights/names";
import { forTenant } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Broadcast } from "@/lib/types/broadcast";
import type { ScheduledPost } from "@/lib/types/scheduledPost";
import { isLinkCode } from "./code";
import { isLinkTagsEnabled } from "./flags";
import { postTitle } from "./load";
import { linkCode } from "./tag";
import { LINK_TAGS_WORDS as W } from "./words";

/**
 * Our own link tags, read back by name (LINK_TAGS_ENABLED): where a page would show `yg-7k2m9qab`,
 * it shows the post, newsletter, broadcast or journey email that carried it. Every one but a
 * journey's email keeps its code (`linkTag`). A journey's email keeps none, so its code is made
 * again from the journey and the step, which is all there is in it. Nothing is stored for this.
 *
 * A tag somebody else made is shown as it is. One that reads as ours and names nothing here says so,
 * but only when everything could be read: what it named was deleted, or was another brand's on a site
 * two brands share, or somebody typed it.
 */

/** Most values in one Firestore `in`. */
const IN_MAX = 30;
/** More journeys than a brand has, and more versions of them all. Past it, a code with no match may be in one we didn't read. */
const JOURNEYS_MAX = 500;
const VERSIONS_MAX = 500;
const TITLE_MAX = 80;

const POST_ON: Record<string, string> = { linkedin: "LinkedIn post", x: "X post" };

/** The rows, each of our codes with its name as its label. With the switch off, or none of our codes in them: the rows as they are, and nothing read. */
export async function nameLinkCodes(ctx: TenantContext, rows: CountRow[], db?: FirestoreLike): Promise<CountRow[]> {
  const codes = isLinkTagsEnabled() ? [...new Set(rows.map((r) => r.value).filter(isLinkCode))] : [];
  if (codes.length === 0) return rows;
  const names = new Map<string, string>();
  let readAll = false;
  try {
    await namePostsAndBroadcasts(ctx, codes, names, db);
    const left = codes.filter((c) => !names.has(c));
    readAll = left.length === 0 || (await nameJourneyEmails(ctx, left, names, db));
  } catch (err) {
    console.warn("[link-tags] some tags are shown without a name:", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
  return rows.map((r) => (isLinkCode(r.value) ? { ...r, label: names.get(r.value) ?? (readAll ? W.noMatch : W.unnamed) } : r));
}

/** The posts, and the newsletters and broadcasts, whose links carried these codes. */
export async function sentWithCodes(ctx: TenantContext, codes: readonly string[], db?: FirestoreLike): Promise<{ posts: Map<string, ScheduledPost>; broadcasts: Map<string, Broadcast> }> {
  const repos = forTenant(ctx, db);
  const batches = Array.from({ length: Math.ceil(codes.length / IN_MAX) }, (_, i) => codes.slice(i * IN_MAX, (i + 1) * IN_MAX));
  const withCode = async <T>(find: (where: WhereClause[]) => Promise<T[]>) => (await Promise.all(batches.map((batch) => find([["linkTag", "in", batch]])))).flat();
  const [posts, broadcasts] = await Promise.all([
    withCode((where) => repos.scheduledPosts.find({ where })),
    withCode((where) => repos.broadcasts.find({ where })),
  ]);
  return {
    // The comment that can follow a post is kept with the post's code, and the post itself names it.
    posts: new Map([...posts].sort((a, b) => Number(a.jobKind === "publish") - Number(b.jobKind === "publish")).map((p) => [p.linkTag!, p])),
    broadcasts: new Map(broadcasts.map((b) => [b.linkTag!, b])),
  };
}

async function namePostsAndBroadcasts(ctx: TenantContext, codes: string[], names: Map<string, string>, db?: FirestoreLike): Promise<void> {
  const { posts, broadcasts } = await sentWithCodes(ctx, codes, db);
  const sent = await Promise.all([
    ...[...posts].map(async ([code, p]) => ({ code, name: called(POST_ON[p.channel] ?? "Post", await postTitle(ctx, p, db)), at: p.publishedRef?.publishedAt ?? p.scheduledAt })),
    ...[...broadcasts].map(([code, b]) => ({ code, name: called(b.audienceMode === "weekly" || b.audienceMode === "newsletter" ? "Newsletter" : "Broadcast", b.subject), at: b.sentAt })),
  ]);
  for (const s of sent) {
    // Two posts from one content plan share its name: the day they went out tells them apart.
    const shared = sent.some((other) => other !== s && other.name === s.name);
    names.set(s.code, shared && s.at ? `${s.name}, ${new Date(s.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : s.name);
  }
}

/** The journeys' emails these codes are. `readAll` is false when there is more to look in than this reads. */
export async function journeyEmailsWithCodes(ctx: TenantContext, codes: readonly string[], db?: FirestoreLike): Promise<{ found: Map<string, Step>; readAll: boolean }> {
  const repos = forTenant(ctx, db);
  const found = new Map<string, Step>();
  const isLeft = (s: Step) => codes.includes(s.code) && !found.has(s.code);
  const look = (steps: Step[]) => steps.forEach((s) => isLeft(s) && found.set(s.code, s));
  const [original, lifecycle] = await Promise.all([repos.journeys.find({ limit: JOURNEYS_MAX }), repos.lifecycleJourneys.find({ limit: JOURNEYS_MAX })]);
  look([...original.flatMap((j) => stepsOf(j.id, j.graph)), ...lifecycle.flatMap((j) => stepsOf(j.id, j.draft.graph, j.draft.pools))]);
  let versions = 0;
  if (found.size < codes.length) {
    // People get the emails of the version they started on, which the draft, or the version live now,
    // can have lost since. Every version's steps are read, and the emails only of the newest with each.
    const all = await repos.lifecycleVersions.findFields(["journeyId", "graph"], { orderBy: [["publishedAt", "desc"]], limit: VERSIONS_MAX });
    versions = all.length;
    const newest = new Map<string, string>();
    for (const v of all) for (const s of stepsOf(v.journeyId, v.graph)) if (isLeft(s) && !newest.has(s.code)) newest.set(s.code, v.id);
    const whole = await Promise.all([...new Set(newest.values())].map((id) => repos.lifecycleVersions.getById(id)));
    look(whole.flatMap((v) => (v ? stepsOf(v.journeyId, v.graph, v.pools) : [])));
  }
  return { found, readAll: original.length < JOURNEYS_MAX && lifecycle.length < JOURNEYS_MAX && versions < VERSIONS_MAX };
}

/** Names the codes that are one of a journey's emails. False when there is more to look in than it reads. */
async function nameJourneyEmails(ctx: TenantContext, codes: string[], names: Map<string, string>, db?: FirestoreLike): Promise<boolean> {
  const { found, readAll } = await journeyEmailsWithCodes(ctx, codes, db);
  const journeys = await emailNames(ctx, [...new Set([...found.values()].map((s) => s.journeyId))], db);
  for (const s of found.values()) names.set(s.code, `${called("Email", s.title)} in ${journeys.get(s.journeyId) ?? "a journey"}`);
  return readAll;
}

/** What it is and what it is called: LinkedIn post “A team day in clay”. */
function called(what: string, title: string): string {
  const whole = title.trim();
  const shown = cutAtWord(whole, TITLE_MAX);
  return whole ? `${what} “${shown === whole ? whole : `${shown}…`}”` : what;
}

/** What the journey editor calls an email step until somebody names it: its subject says more. */
const NOT_NAMED = "Email";

/** One of a journey's emails, and the code its links carry. */
export interface Step {
  code: string;
  journeyId: string;
  title: string;
}

function stepsOf(
  journeyId: string,
  graph: { nodes: readonly { id: string; type: string; data: { label?: string; subject?: string; poolId?: string } }[] },
  pools: readonly { id: string; items: readonly { subject: string }[] }[] = [],
): Step[] {
  return graph.nodes
    .filter((n) => n.type === "email")
    .map((n) => ({
      code: linkCode("journey", journeyId, n.id),
      journeyId,
      title: (n.data.label !== NOT_NAMED && n.data.label) || n.data.subject || pools.find((p) => p.id === n.data.poolId)?.items[0]?.subject || "",
    }));
}
