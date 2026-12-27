import { TenantIsolationError, TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { forTenant } from "./repository";
import type { FirestoreLike, TenantContext } from "./types";
import { WORK_RULE_ID, WorkRuleSchema, type RuleState, type WorkRule } from "@/lib/work/rules/types";

/**
 * Rules for a brand's coding agents (Work task 68, WORK_RULES_ENABLED): `work_rules`, one document
 * a rule in the brand's regional database, its id worked out from the brand and the words it was
 * offered in (src/lib/work/rules/ids.ts). Written in one transaction a change, read fresh, and
 * checked against its shape whole. Read by id, or by equality on the brand and one state and sorted
 * in memory, so it needs no composite index.
 */
export const WORK_RULES = "work_rules" as const;

const regionalDb = (ctx: TenantContext, db?: FirestoreLike): FirestoreLike => db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);

/** Rules read in one state at most: twice the most a brand keeps or has waiting, so two people keeping at once lose none. */
const READ_MAX = 40;
/** Dropped rules pile up, and each is one an agent must not offer again in the words a person left it in. By the words first offered it is always found, by id. */
const DROPPED_READ_MAX = 500;

/** What is stored, or null when it can't be read, which is logged: one odd rule never hides the rest. */
function parsed(id: string, data: Record<string, unknown>): WorkRule | null {
  const p = WorkRuleSchema.safeParse({ ...data, id });
  if (p.success) return p.data;
  console.warn(`[work] rule ${id} can't be read: ${p.error.issues[0]?.path.map(String).join(".") ?? "invalid"}`);
  return null;
}

/** The brand's rules in one state, oldest offered first. */
export async function listWorkRules(ctx: TenantContext, state: RuleState, db?: FirestoreLike): Promise<WorkRule[]> {
  const rows = await forTenant(ctx, db).workRules.find({ where: [["state", "==", state]], limit: state === "dropped" || state === "in_repo" ? DROPPED_READ_MAX : READ_MAX });
  return rows
    .flatMap((r) => parsed(r.id, r as unknown as Record<string, unknown>) ?? [])
    .sort((a, b) => a.offeredAt.localeCompare(b.offeredAt) || a.id.localeCompare(b.id));
}

/**
 * Read one rule, give it to `plan` and write what it returns, in one transaction, so two people (or
 * an agent and a person) acting at once each see what the other did. `plan` gets null when the
 * brand has no such rule, and can run more than once, so it must only work out the answer. A rule it
 * returns is written whole; none leaves the rule as it is.
 */
export async function changeWorkRule<T>(
  ctx: TenantContext,
  id: string,
  plan: (current: WorkRule | null) => { result: T; rule?: Omit<WorkRule, "id" | "tenantId"> },
  db?: FirestoreLike,
): Promise<T> {
  if (!WORK_RULE_ID.test(id)) throw new TenantValidationError("bad_work_rule:id");
  const store = regionalDb(ctx, db);
  const ref = store.collection(WORK_RULES).doc(id);
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const data = snap.exists ? (snap.data() ?? {}) : null;
    // An id is made from its brand, so another brand's rule here is never read or written.
    const foreign = data !== null && data.tenantId !== ctx.tenantId;
    const current = data && !foreign ? parsed(id, data) : null;
    if (data && !foreign && !current) throw new TenantValidationError(`bad_work_rule:stored:${id}`);
    const { result, rule } = plan(current);
    if (!rule) return result;
    if (foreign) throw new TenantIsolationError(`${WORK_RULES}/${id} belongs to another brand`);
    const next = WorkRuleSchema.safeParse({ ...rule, id, tenantId: ctx.tenantId });
    if (!next.success) throw new TenantValidationError(`bad_work_rule:${next.error.issues[0]?.path.map(String).join(".") ?? "invalid"}`);
    const { id: _id, ...row } = next.data;
    if (current) txn.set(ref, row);
    else txn.create(ref, row);
    return result;
  });
}
