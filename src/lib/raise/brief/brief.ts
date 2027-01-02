import { readFieldList } from "@/lib/audience/fieldList";
import { allCountries, type FindChoice } from "@/lib/raise/find/find";
import { investorBoardOf } from "@/lib/raise/find/foundFirms";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import { setTenantRaiseBrief } from "@/lib/tenant/control";
import type { FirestoreLike } from "@/lib/tenant/types";
import { briefAnswers, type RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import type { Tenant } from "@/lib/types/tenant";
import { briefStart, type BriefStart } from "./prefill";

/**
 * What a brand is raising, as Find investors shows and saves it (RAISE_BRIEF_ENABLED). The routes
 * check the switch and the admin.
 */

/**
 * Nothing on a brand with no investor board. `saved`: the brand's answers, or null before an admin
 * has saved any, when `start` holds what YouGrow knows of them already.
 */
export type BriefState = { show: false } | { show: true; saved: RaiseBriefAnswers | null; start: BriefStart | null; countries: FindChoice[] };

export interface BriefDeps {
  db?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

/** Whether the brand has an investor board someone can join, as readInvestorFirms asks too. */
const hasBoard = async (ctx: TenantContext, db?: FirestoreLike): Promise<boolean> => !!investorBoardOf((await readFieldList(ctx, "person", db)).items);

export async function readBrief(ctx: TenantContext, deps: BriefDeps = {}): Promise<BriefState> {
  const [board, tenant] = await Promise.all([hasBoard(ctx, deps.db), (deps.loadTenant ?? ((id: string) => getTenantById(id)))(ctx.tenantId)]);
  if (!board) return { show: false };
  const saved = tenant?.raiseBrief ? briefAnswers(tenant.raiseBrief) : null;
  return { show: true, saved, start: saved ? null : await briefStart(ctx, tenant, deps.db), countries: allCountries() };
}

/** Save the answers for the whole brand. Null when it has no investor board to find investors for. */
export async function saveBrief(ctx: TenantContext, answers: RaiseBriefAnswers, by: string, deps: Pick<BriefDeps, "db"> = {}): Promise<RaiseBriefAnswers | null> {
  return (await hasBoard(ctx, deps.db)) ? briefAnswers(await setTenantRaiseBrief(ctx.tenantId, answers, by, deps.db)) : null;
}
