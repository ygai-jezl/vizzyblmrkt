import { deliverySummary, type DeliverySummary } from "@/lib/work/delivery/view";
import { typedLinkKey, type WorkLogRow, type WorkLogRowOf, type WorkStatus, type WorkTask } from "@/lib/work/types";
import type { Region } from "@/lib/types/tenant";
import { LOOP_RULES } from "../registry";
import { RETRO_LIMITS, type RetroDelivery, type RetroRef, type RetroSignal, type RetroWatch } from "./types";
import { dayWords, fitLine, listWords, plural, refsWords, regionWords } from "./words";

/**
 * The weekly retro's reading of Work's delivery line (learning loops step 6, section 6 of the
 * plan), pure and with no GitHub call: the closed week's delivery rows (every region, from the lean
 * Log read) and the tasks the line follows, read by id. Task facts go through deliverySummary with
 * no admin view, so no ETag or commit id reaches the retro.
 *
 * - The week's moves at the home organisation: merged, closed, in this copy, on for users, off for
 *   users again, left this copy, merge checks failing, and pushes that failed their checks before
 *   merging (a count).
 * - `held_off`, a card signal: a task's code a compare placed in this copy more than
 *   LOOP_RULES.heldOffDays days ago with a switch it names off or not here, or merged in this
 *   copy's own repo and not here for more than that. Never when the line can't say (a compare that
 *   couldn't, or another repo's pull request). Only on a task in the home brand's region; elsewhere
 *   it is listed by ref and region.
 * - `watching`: the tasks held_off follows, from the week the line said merged or in this copy,
 *   until they are on for users or dropped, at most RETRO_LIMITS.watching.
 */

const DAY_MS = 86_400_000;

type DeliveryRow = WorkLogRowOf<"delivery">;

/** What the retro reads of a task the delivery line follows. */
export interface FollowedTask {
  id: string;
  ref: number;
  region: Region;
  status: WorkStatus;
  brandId: string | null;
  addedFrom: string;
  title: string;
  summary: DeliverySummary | null;
  /** Pushes that failed their checks before merging, by pull request key. */
  pushesFailing: ReadonlyMap<string, number>;
}

export function followedTask(t: WorkTask): FollowedTask {
  return {
    id: t.id,
    ref: t.ref,
    region: t.region,
    status: t.status,
    brandId: t.brandId,
    addedFrom: t.addedFrom,
    title: t.title,
    summary: deliverySummary(t, { admin: false }),
    pushesFailing: new Map((t.delivery?.prs ?? []).map((p) => [p.key, p.pushes.failing])),
  };
}

const deliveryRows = (rows: readonly WorkLogRow[]): DeliveryRow[] => rows.filter((r): r is DeliveryRow => r.kind === "delivery").sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

/** The week's rows `held_off` may start watching a task from, in the order nextWatching takes them: merged or in this copy. */
export const watchRows = (rows: readonly WorkLogRow[]): DeliveryRow[] => deliveryRows(rows.filter((r) => r.kind === "delivery" && (r.moment === "merged" || r.moment === "in_this_copy")));

/** A delivery row's pull request key, as the line keeps it. */
const prKeyOf = (r: DeliveryRow): string | null => (r.detail.pr ? typedLinkKey({ kind: "pull_request", ...r.detail.pr }) : null);

/**
 * Pull request numbers in this copy's own repo whose merge commit's checks the delivery line read as
 * passing this week: the repo read skips them, since no check name is needed.
 */
export function passingMerges(rows: readonly WorkLogRow[], ownRepo: string | null): Set<number> {
  const out = new Set<number>();
  if (!ownRepo) return out;
  for (const r of deliveryRows(rows)) {
    const pr = r.detail.pr;
    if (r.moment !== "checks" || !pr || pr.provider !== "github" || pr.repo.toLowerCase() !== ownRepo) continue;
    if ((r.detail.failed ?? 0) === 0 && (r.detail.passed ?? 0) > 0) out.add(pr.number);
    else out.delete(pr.number);
  }
  return out;
}

/** The week's delivery moves at the home organisation, by task ref. A task not read gives no ref. */
export function deliveryWeek(rows: readonly WorkLogRow[], tasks: ReadonlyMap<string, FollowedTask | null>): RetroDelivery {
  const list = deliveryRows(rows);
  const of = (m: DeliveryRow["moment"], keep: (r: DeliveryRow) => boolean = () => true) => list.filter((r) => r.moment === m && keep(r));
  const refCount = (rs: DeliveryRow[]) => {
    const refs = [...new Set(rs.flatMap((r) => (tasks.get(r.taskId) ? [tasks.get(r.taskId)!.ref] : [])))].sort((a, b) => a - b);
    return { n: rs.length, refs: refs.slice(0, RETRO_LIMITS.deliveryRefs) };
  };
  let pushesFailing = 0;
  for (const r of of("merged")) {
    const key = prKeyOf(r);
    if (key) pushesFailing += tasks.get(r.taskId)?.pushesFailing.get(key) ?? 0;
  }
  return {
    merged: of("merged").length,
    closed: of("closed").length,
    inThisCopy: of("in_this_copy").length,
    onForUsers: of("on_for_users").length,
    offForUsers: refCount(of("off_for_users")),
    leftThisCopy: refCount(of("left_this_copy")),
    mergeChecksFailing: refCount(of("checks", (r) => (r.detail.failed ?? 0) > 0)),
    pushesFailing,
  };
}

/** The delivery line's week in words: "Delivery at Acme: 14 pull requests merged, 11 reached this copy, ...". */
export function deliveryLine(d: RetroDelivery, orgName: string): RetroSignal {
  const none = (n: number, words: string) => (n === 0 ? `none ${words}` : `${n} ${words}`);
  const withRefs = (c: { n: number; refs: number[] }) => (c.refs.length ? ` (${refsWords(c.refs)}${c.n > c.refs.length ? " and more" : ""})` : "");
  const moves = [
    `${plural(d.merged, "pull request", "pull requests")} merged`,
    `${d.inThisCopy} reached this copy`,
    `${d.onForUsers} on for users`,
    `${none(d.offForUsers.n, "turned off again")}${withRefs(d.offForUsers)}`,
    `${none(d.leftThisCopy.n, "left this copy")}${withRefs(d.leftThisCopy)}`,
  ];
  const checks = d.mergeChecksFailing.n ? ` Merge checks failed on ${d.mergeChecksFailing.refs.length ? refsWords(d.mergeChecksFailing.refs) : plural(d.mergeChecksFailing.n, "pull request", "pull requests")}${d.mergeChecksFailing.n > d.mergeChecksFailing.refs.length && d.mergeChecksFailing.refs.length ? " and more" : ""}.` : "";
  const pushes = d.pushesFailing ? ` ${plural(d.pushesFailing, "push", "pushes")} failed ${d.pushesFailing === 1 ? "its" : "their"} checks before merging.` : "";
  return { signal: "delivery_week", family: "work", key: "delivery_week", words: fitLine(`Delivery at ${orgName}: ${listWords(moves)}.${checks}${pushes}`), refs: [], who: [], value: d.merged, cells: [], fires: false };
}

/**
 * The tasks held_off follows next: last week's, then those the week's rows say merged or in this
 * copy, dropping a task on for users, dropped or gone. `tasks` holds what was read: a task read and
 * missing is null; one not read (its region didn't answer) is left out and kept as it was.
 */
export function nextWatching(prev: readonly RetroWatch[], rows: readonly WorkLogRow[], tasks: ReadonlyMap<string, FollowedTask | null>): RetroWatch[] {
  const out = new Map<string, RetroWatch>();
  const keep = (id: string): boolean => {
    if (!tasks.has(id)) return true;
    const t = tasks.get(id);
    return Boolean(t && t.status !== "dropped" && t.summary?.step !== "on_for_users");
  };
  for (const w of prev) {
    const t = tasks.get(w.taskId);
    if (keep(w.taskId)) out.set(w.taskId, t ? { ...w, ref: t.ref, region: t.region } : w);
  }
  for (const r of watchRows(rows)) {
    if (out.has(r.taskId)) continue;
    const t = tasks.get(r.taskId);
    if (t && keep(r.taskId)) out.set(r.taskId, { taskId: t.id, ref: t.ref, since: r.day, region: t.region });
  }
  return [...out.values()].slice(0, RETRO_LIMITS.watching);
}

/** Why a task is held off, and since when, or null. */
function heldOff(t: FollowedTask, ownRepo: string | null): { how: "switch" | "not_here"; since: string; switches: string[]; prs: number[] } | null {
  const s = t.summary;
  if (!s || !ownRepo || t.status === "dropped") return null;
  const merged = s.prs.filter((p) => p.state === "merged");
  if (!merged.length) return null;
  // The line must be able to say: every merged pull request is this copy's own and compared.
  if (merged.some((p) => p.provider !== "github" || p.repo.toLowerCase() !== ownRepo || !p.here || p.here.why !== null)) return null;
  const prs = merged.map((p) => p.number);
  if (s.step === "in_this_copy") {
    const switches = s.switches.filter((sw) => sw.state !== "on").map((sw) => sw.name);
    const since = merged.map((p) => (p.here?.state === "here" ? p.here.since : null));
    if (!switches.length || since.some((x) => x === null)) return null;
    return { how: "switch", since: since.reduce((a, b) => (a! > b! ? a : b))!, switches, prs };
  }
  if (s.step === "merged") {
    const waiting = merged.filter((p) => p.here?.state === "not_yet" && p.mergedAt);
    if (!waiting.length) return null;
    return { how: "not_here", since: waiting.map((p) => p.mergedAt!).reduce((a, b) => (a > b ? a : b)), switches: [], prs };
  }
  return null;
}

/**
 * The held_off signals over the tasks the line follows: past LOOP_RULES.heldOffDays (fires at 15
 * days, not at 14), a card signal on a task in the home brand's region and a line elsewhere. Each
 * one's value is how many tasks are held off: the home organisation's own count.
 */
export function heldOffSignals(input: { watching: readonly RetroWatch[]; tasks: ReadonlyMap<string, FollowedTask | null>; homeRegion: Region; ownRepo: string | null; brandNames: ReadonlyMap<string, string>; now: Date }): RetroSignal[] {
  const held: Array<{ t: FollowedTask; h: NonNullable<ReturnType<typeof heldOff>> }> = [];
  for (const w of input.watching) {
    const t = input.tasks.get(w.taskId);
    const h = t ? heldOff(t, input.ownRepo) : null;
    if (t && h && input.now.getTime() - Date.parse(h.since) > LOOP_RULES.heldOffDays * DAY_MS) held.push({ t, h });
  }
  return held.map(({ t, h }) => {
    const home = t.region === input.homeRegion;
    const day = dayWords(h.since);
    const names = listWords(h.switches);
    const words = home
      ? h.how === "switch"
        ? `Turn on #${t.ref} ${t.title} for users, or drop it. In this copy since ${day}; its ${h.switches.length === 1 ? `switch ${names} is` : `switches ${names} are`} off here.`
        : `Roll out #${t.ref} ${t.title} here, or drop it. Merged on ${day}, and not in this copy yet.`
      : `#${t.ref}, in ${regionWords(t.region)}, ${h.how === "switch" ? `has been in this copy since ${day} with a switch off` : `merged on ${day} and isn't in this copy yet`}. Open it in ${input.brandNames.get(t.brandId ?? t.addedFrom) ?? `its brand in ${regionWords(t.region)}`} to follow it up.`;
    const refs: RetroRef[] = [{ kind: "work_task", ref: t.id }, ...h.prs.slice(0, 2).map((n) => ({ kind: "repo_pull" as const, ref: `github:${n}` }))];
    const card = home ? { card: { signal: "held_off" as const, task: { id: t.id, ref: t.ref, title: t.title, brandId: t.brandId, region: t.region }, how: h.how, since: h.since, switches: h.switches } } : {};
    return { signal: "held_off", family: "work", key: `held_off:${t.id}`, words: fitLine(words), refs, who: [], value: held.length, cells: [], fires: home, ...card } satisfies RetroSignal;
  });
}
