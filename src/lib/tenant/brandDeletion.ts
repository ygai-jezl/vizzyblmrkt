import { TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { TENANT_FIELD, TenantCollection } from "./repository";
import type { FirestoreLike, TenantContext } from "./types";

/**
 * Every row a brand has in one place, counted or deleted, for Delete a brand (Work task 81). Only
 * src/lib/brands/delete.ts uses this, for the places src/lib/brands/deletePlan.ts lists.
 *
 * A row is the brand's when it carries the brand's id in `tenantId`, whatever it sits under. So the
 * worst a mistake in that list can do is miss something, never delete another brand's.
 */

/** A collection in the brand's region or the control database, or one in each of its ideas or programmes. */
export interface RowsPlace {
  db: "control" | "regional";
  collection: string;
  /** The collection whose records it sits under. */
  under?: "campaigns" | "workspaces";
}

export interface BrandRows {
  count(place: RowsPlace): Promise<number>;
  /** Delete them all, a page at a time, and say how many. Stopped half way, run it again. */
  deleteAll(place: RowsPlace): Promise<number>;
}

const PAGE = 300;
/** Ideas and programmes looked in at once. */
const AT_ONCE = 10;

type Row = { id: string; tenantId: string };

export function wholeBrandRows(ctx: TenantContext, db?: FirestoreLike): BrandRows {
  if (!ctx.tenantId || !ctx.region) throw new TenantValidationError("a brand's rows need its id and its region");
  const regional = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const control = db ?? (getDb() as unknown as FirestoreLike);
  const parents = new Map<string, Promise<string[]>>();

  /**
   * The brand's own ideas or programmes, and every deleted one with something left under it. Deleting
   * one doesn't take what sat under it, and nothing says any more whose it was, so each of those is
   * looked in: only the brand's own rows are found there.
   */
  const parentsIn = async (under: string): Promise<string[]> => {
    const all = regional.collection(under);
    if (!all.listDocuments) throw new TenantValidationError("this database can't list what a deleted record left behind");
    const own: string[] = [];
    const here = new Set<string>();
    for (let after: string | null = null; ; ) {
      let page = all.orderBy("__name__", "asc");
      if (page.select) page = page.select(TENANT_FIELD);
      if (after) page = page.startAfter(after);
      const { docs } = await page.limit(PAGE).get();
      for (const d of docs) {
        here.add(d.id);
        if (d.data()[TENANT_FIELD] === ctx.tenantId) own.push(d.id);
      }
      if (docs.length < PAGE) break;
      after = docs[docs.length - 1]!.id;
    }
    const gone = (await all.listDocuments()).map((d) => d.id).filter((id) => !here.has(id));
    return [...own, ...gone];
  };

  const inEach = async (place: RowsPlace, work: (rows: TenantCollection<Row>) => Promise<number>): Promise<number> => {
    const { db: where, collection, under } = place;
    if (!under) return work(new TenantCollection<Row>(where === "control" ? control : regional, collection, ctx.tenantId));
    if (!parents.has(under)) parents.set(under, parentsIn(under));
    const ids = await parents.get(under)!;
    let total = 0;
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const counts = await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => work(new TenantCollection<Row>(regional, `${under}/${id}/${collection}`, ctx.tenantId))));
      total += counts.reduce((a, b) => a + b, 0);
    }
    return total;
  };

  return {
    count: (place) => inEach(place, (rows) => rows.count()),
    deleteAll: (place) => inEach(place, (rows) => rows.deleteWhere([])),
  };
}
