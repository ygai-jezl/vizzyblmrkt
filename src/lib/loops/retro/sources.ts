import { isVizzyTraceEnabled } from "@/lib/agents/flags";
import { getAgentAction, listRecentAgentActions } from "@/lib/ontology/agentActions";
import {
  brandWorkHome,
  countUnlinkedWorkSessionsStarted,
  countWorkSessionsStarted,
  findWorkTask,
  getOrganisation,
  getTenantById,
  getWorkTask,
  listWorkChecks,
  listWorkLog,
  type WorkStores,
} from "@/lib/tenant";
import { readVizzyWeeks } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { AgentAction, AgentActionId, AgentActionState } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { isWorkKeysEnabled, isWorkShipPathEnabled, isWorkSignalsEnabled } from "@/lib/work/flags";
import { repoShipsFor } from "@/lib/work/shipPath/read";
import type { ShipPath } from "@/lib/work/shipPath/types";
import { waitingAgentDrafts } from "@/lib/work/waiting";
import { mapLimit } from "@/lib/work/scope";
import type { WorkLogRow, WorkTask } from "@/lib/work/types";
import { RETRO_LIMITS, type RetroReadState } from "./types";

/**
 * The weekly retro's soft readers over YouGrow's own stores (learning loops step 6, section 5 of
 * the plan), each through src/lib/tenant: the home organisation's Work (its Log read lean, tasks by
 * id, its checks and its coding sessions), the task suggestions at its brands and the retro's own
 * cards, and the home brand's own Vizzy week. Server only, reads only.
 *
 * Soft: a reader never throws. A source that is off, or whose read fails, gives a state the entry's
 * Read line says, and a region that didn't answer is named with its rows left out. The counts
 * across brands are read by the lane through the Loops section's readers and passed in; the repo,
 * through src/lib/work/delivery/sourceRepo.ts. Log lines carry the source and a code, never words.
 */

/**
 * A soft read: what was read (all of it, or in part with the regions that didn't answer, or `cut`
 * things a cap left unread), or why not.
 */
export type SoftRead<T> = { state: Extract<RetroReadState, "read" | "partial">; value: T; unanswered: Region[]; cut?: number } | { state: Extract<RetroReadState, "off" | "failed">; why: string };

export const RETRO_READS = {
  /** Log rows a region for the closed week, at most. */
  logRows: 2000,
  /** Tasks read by id a run, at most. */
  tasks: 60,
  /** Tasks read at once. */
  atOnce: 8,
  /** Task suggestions read across the home organisation's brands, at most. */
  suggestions: 200,
} as const;

/**
 * Each kind of task's share of RETRO_READS.tasks, so no kind uses up the others' reads: the tasks
 * the week's Worse reads name (they give the first card), the tasks `held_off` watches (all of
 * them: the entry keeps at most RETRO_LIMITS.watching) and with what is left of that the tasks the
 * week merged or brought into this copy, the tasks the retro's own cards became and the originals
 * they hold off (each run on from where the last stopped, a card's two together), then the tasks
 * the week's other checks and delivery moves name. A share a kind leaves unused goes to the others,
 * the cards last, since they are read on next week.
 */
export const RETRO_TASK_SHARES = { worse: 10, watching: RETRO_LIMITS.watching, cards: 10, week: 10 } as const;

const SUGGEST_ACTION = "work_task.suggest";
const SUGGEST_STATES: readonly AgentActionState[] = ["proposed", "acted", "declined"];

function failed<T>(source: string, err: unknown): SoftRead<T> {
  console.warn(`[loops] retro read failed: ${source} ${err instanceof Error ? err.name : "error"}`);
  return { state: "failed", why: "error" };
}

const read = <T>(value: T, unanswered: readonly Region[]): SoftRead<T> => ({ state: unanswered.length ? "partial" : "read", value, unanswered: [...unanswered] });

/** One of the home organisation's brands, as the retro names and reads it. */
export interface HomeBrand {
  id: string;
  name: string;
  region: Region;
  timeZone: string | null;
  suspended: boolean;
}

/**
 * The home organisation's brands whose Work is kept under it, the home brand first (an organisation
 * of one brand on its own has only it). Read from the control plane.
 */
export async function readHomeBrands(home: { organisationId: string; brandId: string }, stores: WorkStores = {}): Promise<SoftRead<HomeBrand[]>> {
  try {
    const org = await getOrganisation(home.organisationId, stores.controlDb);
    const ids = [...new Set([home.brandId, ...(org?.brandIds ?? [])])];
    const out: HomeBrand[] = [];
    for (const id of ids) {
      const t = await getTenantById(id, stores.controlDb);
      if (!t || (await brandWorkHome(t, stores.controlDb)) !== home.organisationId) continue;
      out.push({ id: t.id, name: t.tenantName, region: t.region, timeZone: t.timeZone ?? null, suspended: t.status === "suspended" });
    }
    return read(out, []);
  } catch (err) {
    return failed("brands", err);
  }
}

/** The home organisation's Log for the closed week, every region, lean: no retro row's body. */
export async function readWorkWeek(organisationId: string, window: { from: string; to: string }, stores: WorkStores = {}): Promise<SoftRead<{ rows: WorkLogRow[]; full: Region[] }>> {
  try {
    const r = await listWorkLog(organisationId, { from: window.from, to: window.to, limit: RETRO_READS.logRows }, stores);
    return read({ rows: r.rows, full: r.full }, r.unanswered);
  } catch (err) {
    return failed("work", err);
  }
}

/**
 * Tasks by id, in their region when it is known (one read) and across regions when not. A task read
 * and missing maps to null; one whose region didn't answer is left out. The first RETRO_READS.tasks
 * asked for are read, so the caller asks in the order they matter; past that the read is in part,
 * with how many were cut.
 */
export async function readTasks(organisationId: string, wanted: ReadonlyArray<{ id: string; region?: Region }>, stores: WorkStores = {}): Promise<SoftRead<Map<string, WorkTask | null>>> {
  const byId = new Map<string, Region | undefined>();
  for (const w of wanted) if (!byId.has(w.id) || (w.region && !byId.get(w.id))) byId.set(w.id, w.region);
  const list = [...byId.entries()].slice(0, RETRO_READS.tasks);
  const cut = byId.size - list.length;
  const out = new Map<string, WorkTask | null>();
  const unanswered = new Set<Region>();
  try {
    await mapLimit(list, RETRO_READS.atOnce, async ([id, region]) => {
      try {
        if (region) {
          out.set(id, await getWorkTask(organisationId, id, region, stores));
          return;
        }
        const found = await findWorkTask(organisationId, id, stores);
        if (found.task) out.set(id, found.task);
        else if (found.unanswered.length) for (const r of found.unanswered) unanswered.add(r);
        else out.set(id, null);
      } catch {
        if (region) unanswered.add(region);
      }
    });
    return cut > 0 ? { state: "partial", value: out, unanswered: [...unanswered], cut } : read(out, [...unanswered]);
  } catch (err) {
    return failed("tasks", err);
  }
}

/** The organisation's tasks with a check, every region (listWorkChecks): the retro lists those unread long after they came due. */
export async function readChecks(organisationId: string, stores: WorkStores = {}): Promise<SoftRead<WorkTask[]>> {
  try {
    const r = await listWorkChecks(organisationId, {}, stores);
    return read(r.rows, r.unanswered);
  } catch (err) {
    return failed("checks", err);
  }
}

/**
 * Coding sessions started on each of the closed week's days, and of those the ones not linked to a
 * task: one count per day and region each, equality only, with no session document read. Off with
 * Work keys off.
 */
export async function readSessions(organisationId: string, days: readonly string[], stores: WorkStores = {}): Promise<SoftRead<{ started: number; unlinked: number }>> {
  if (!isWorkKeysEnabled()) return { state: "off", why: "work_keys_off" };
  try {
    const counts = await Promise.all(days.map((d) => countWorkSessionsStarted(organisationId, d, stores)));
    const unlinked = await Promise.all(days.map((d) => countUnlinkedWorkSessionsStarted(organisationId, d, stores)));
    const unanswered = new Set<Region>([...counts, ...unlinked].flatMap((c) => c.unanswered));
    const sum = (cs: ReadonlyArray<{ count: number }>) => cs.reduce((n, c) => n + c.count, 0);
    return read({ started: sum(counts), unlinked: sum(unlinked) }, [...unanswered]);
  } catch (err) {
    return failed("sessions", err);
  }
}

/** A brand's context for the system's own reads: built from the brand record, never from a request. */
export const brandContext = (b: Pick<HomeBrand, "id" | "region">): TenantContext => ({ tenantId: b.id, region: b.region, source: "system" });

/**
 * Task suggestions from Vizzy and coding agents (`work_task.suggest`) at the home organisation's
 * brands, made since `since`, through the agent_actions (tenantId, action, state, createdAt desc)
 * index: one read per brand and state, each its share of RETRO_READS.suggestions, so no more than
 * that are read in all, newest first. A share that comes back full may have left some out, and a
 * brand whose read fails is left out: either way the read is in part (`cut` counts the full shares).
 */
export async function readTaskSuggestions(brands: readonly HomeBrand[], since: string, db?: (region: Region) => FirestoreLike): Promise<SoftRead<AgentAction[]>> {
  const out: AgentAction[] = [];
  const unanswered = new Set<Region>();
  const live = brands.filter((b) => !b.suspended);
  const share = Math.max(1, Math.floor(RETRO_READS.suggestions / Math.max(1, live.length * SUGGEST_STATES.length)));
  let taken = 0;
  let cut = 0;
  for (const b of live) {
    for (const state of SUGGEST_STATES) {
      // An organisation of more than 66 brands reads a share of 1 each, and stops at the cap.
      if (taken >= RETRO_READS.suggestions) {
        cut += 1;
        continue;
      }
      try {
        const rows = await listRecentAgentActions(brandContext(b), { action: SUGGEST_ACTION, state, createdFrom: since, limit: share, db: db?.(b.region) });
        taken += rows.length;
        if (rows.length >= share) cut += 1;
        out.push(...rows);
      } catch {
        unanswered.add(b.region);
      }
    }
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return cut > 0 ? { state: "partial", value: out, unanswered: [...unanswered], cut } : read(out, [...unanswered]);
}

/**
 * Decisions coding agents drafted that wait now at the home organisation's brands, by task: the list
 * Review shows (equality reads, no index of their own). Off with WORK_SIGNALS_ENABLED or Work keys off.
 */
export async function readWaitingDrafts(brands: readonly HomeBrand[], now: Date, db?: (region: Region) => FirestoreLike): Promise<SoftRead<Array<{ taskId: string; ref: number; at: string }>>> {
  if (!isWorkSignalsEnabled()) return { state: "off", why: "work_signals_off" };
  if (!isWorkKeysEnabled()) return { state: "off", why: "work_keys_off" };
  const out: Array<{ taskId: string; ref: number; at: string }> = [];
  const unanswered = new Set<Region>();
  await mapLimit(brands.filter((b) => !b.suspended), RETRO_READS.atOnce, async (b) => {
    try {
      for (const { a, d } of await waitingAgentDrafts(brandContext(b), { now: now.toISOString(), db: db?.(b.region) })) out.push({ taskId: d.taskId, ref: d.ref, at: a.createdAt });
    } catch {
      unanswered.add(b.region);
    }
  });
  return read(out, [...unanswered]);
}

/** How this copy's own repo (LOOPS_SOURCE_REPO) ships, from the home organisation's tasks: null with no repo named or no path yet. Off with WORK_SHIP_PATH_ENABLED. */
export async function readShips(organisationId: string, ownRepo: string | null, stores: WorkStores = {}): Promise<SoftRead<ShipPath | null>> {
  if (!isWorkShipPathEnabled()) return { state: "off", why: "work_ship_path_off" };
  if (!ownRepo) return read(null, []);
  try {
    const { ships, unanswered } = await repoShipsFor(organisationId, { provider: "github", repo: ownRepo }, stores);
    return read(ships?.path ?? null, unanswered);
  } catch (err) {
    return failed("ships", err);
  }
}

/** The retro's own cards by id, in the home brand: a card gone (erased) maps to null. */
export async function readRetroActions(home: Pick<HomeBrand, "id" | "region">, ids: readonly AgentActionId[], db?: FirestoreLike): Promise<SoftRead<Map<AgentActionId, AgentAction | null>>> {
  try {
    const out = new Map<AgentActionId, AgentAction | null>();
    await mapLimit([...new Set(ids)], RETRO_READS.atOnce, async (id) => {
      out.set(id, await getAgentAction(brandContext(home), id, { db }));
    });
    return read(out, []);
  } catch (err) {
    return failed("suggestions", err);
  }
}

/** The home brand's own Vizzy week (`vw:`), one read by id; off with VIZZY_TRACE_ENABLED off. Its counts, or null for none. */
export async function readVizzyHome(home: Pick<HomeBrand, "id" | "region">, week: string, db?: FirestoreLike): Promise<SoftRead<unknown | null>> {
  if (!isVizzyTraceEnabled()) return { state: "off", why: "vizzy_trace_off" };
  try {
    const [doc] = await readVizzyWeeks(brandContext(home), [week], db);
    return read(doc ? doc.d : null, []);
  } catch (err) {
    return failed("vizzy_home", err);
  }
}
