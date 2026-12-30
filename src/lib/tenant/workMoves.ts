import { getTenantById } from "./registry";
import { settleWorkLeft } from "./organisations";
import { brandWorkHome, countBrandWork, repointBrandWork, sendAfterTasks, whoseWorkIn, WorkMoveCutShortError, type WorkStores } from "./work";
import type { Region, WorkLeft } from "@/lib/types/tenant";

/**
 * What a move leaves behind (ADR-0020, amendment). A brand's Work goes along when it moves to another
 * organisation (repointBrandWork), right after the move itself. When that stops part way, some of it is
 * left in an organisation the brand isn't in, where nobody in the brand can see it, and it is erased when
 * that organisation's id is taken up again. So:
 *
 * - every move puts a note on the brand's own record, in its own transaction: which organisation it left,
 *   and when (`workLeft`, ./organisations.ts). A move whose server stopped has one too;
 * - the scheduled run (src/lib/work/moves.ts) looks through each once, a few minutes later, and takes along
 *   what it finds. It looks after a move that went well too: a page that was open in the brand may have put
 *   something in the organisation it had just left;
 * - before an organisation's id is taken up again, what is there for a brand that is somewhere else goes to
 *   where that brand is (giveWorkBack), however long ago it was left.
 */

/** How long a brand waits when looking through what it left didn't work. */
export const WORK_MOVE_RETRY_MS = 30 * 60_000;

export interface WorkBrought {
  /** Tasks taken along from the organisations that were looked through to the end. */
  tasks: number;
  /** The organisations still to be looked through. */
  left: string[];
  /** Why one of them couldn't be, if one couldn't. */
  why: string | null;
}

/**
 * Look through the organisations a brand left, and take along what is there for it to the one it is in
 * now. `enough` says when to stop: what is done stays done, and the next run carries on. A stopped brand's
 * goes along like any other's. A brand that is being deleted is left alone: its deletion takes its Work.
 */
export async function bringWorkAlong(tenantId: string, by: string, stores: WorkStores = {}, opts: { now?: Date; enough?: () => boolean } = {}): Promise<WorkBrought> {
  const now = opts.now ?? new Date();
  const brand = await getTenantById(tenantId, stores.controlDb);
  const noted = brand?.workLeft?.from ?? [];
  if (!brand || !noted.length || brand.deletingAt) return { tasks: 0, left: noted.map((x) => x.organisationId), why: null };
  const to = brand.organisationId ?? null;
  const its = { tenantId, region: brand.region };
  const through: WorkLeft["from"] = [];
  let tasks = 0;
  let wait = to ? 0 : WORK_MOVE_RETRY_MS;
  let why: string | null = to ? null : "it is in no organisation";
  for (const entry of noted) {
    if (!to) break;
    const from = entry.organisationId;
    try {
      if (from !== to) {
        tasks += (await repointBrandWork(its, from, to, by, stores, now, opts.enough)).tasks;
        const unread = await countBrandWork(its, from, stores);
        if (unread) throw new Error(`${unread} of its tasks in ${from} couldn't be read by this version of the code`);
      }
      through.push(entry);
    } catch (err) {
      if (err instanceof WorkMoveCutShortError) {
        wait = 0;
        break;
      }
      wait = WORK_MOVE_RETRY_MS;
      why ??= err instanceof Error ? err.message.slice(0, 200) : "error";
    }
  }
  const nextAt = new Date(now.getTime() + wait).toISOString();
  return { tasks, left: await settleWorkLeft(tenantId, { through, broughtTo: to, nextAt, now: now.toISOString() }, stores.controlDb), why };
}

/** Of these brands, the ones that are somewhere else than this organisation, and where each keeps its Work. */
async function thoseElsewhere(ids: Iterable<string>, organisationId: string, stores: WorkStores): Promise<Array<{ tenantId: string; region: Region; to: string }>> {
  const out: Array<{ tenantId: string; region: Region; to: string }> = [];
  for (const id of ids) {
    const brand = await getTenantById(id, stores.controlDb);
    const to = brand && !brand.deletingAt ? await brandWorkHome(brand, stores.controlDb) : null;
    if (brand && to && to !== organisationId) out.push({ tenantId: id, region: brand.region, to });
  }
  return out;
}

/**
 * Before what is kept under an organisation's id is erased, so the id can be taken up again: take what is
 * there for brands that are somewhere else to where each is. What a brand that was deleted left there is
 * nobody's, and one that is being deleted takes its own. An error throws, so nothing is erased on a guess.
 */
export async function giveWorkBack(organisationId: string, by: string, stores: WorkStores = {}): Promise<void> {
  const { brands, organisations } = await whoseWorkIn(organisationId, stores);
  if (organisations.size) await sendAfterTasks(organisationId, stores);
  for (const { to, ...brand } of await thoseElsewhere(brands.keys(), organisationId, stores)) await repointBrandWork(brand, organisationId, to, by, stores);
}

/** How many tasks giveWorkBack would take to where their brands are (move-brand's dry run). */
export async function countWorkToGiveBack(organisationId: string, stores: WorkStores = {}): Promise<number> {
  const { brands } = await whoseWorkIn(organisationId, stores);
  let tasks = 0;
  for (const brand of await thoseElsewhere(brands.keys(), organisationId, stores)) tasks += await countBrandWork(brand, organisationId, stores);
  return tasks;
}
