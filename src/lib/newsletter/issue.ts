import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import { createContentPlan, getContentPlan, updateContentPlan } from "@/lib/tenant/workspaceContent";
import { IntakeSchema, planFromIntake } from "@/lib/content/create/intake";
import { runArchitect } from "@/lib/content/create/architectRun";
import { keepWorkflow } from "@/lib/aiDrafts/places/workflow";

/**
 * Write this week's issue of the brand's newsletter (Work task 57): one plan a week in the
 * newsletter, with a Newsletter hub, laid out by the same architect as Create. Its id is the week,
 * so pressing again opens the first instead of making a second. The canvas then writes it, and its
 * sections come from the newsletter's Settings.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The Monday that starts the (UTC) week, as YYYY-MM-DD. Pure. */
export function issueWeek(now: Date): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** The week's plan id in the newsletter. Pure. */
export const issuePlanId = (week: string) => `issue_${week}`;

/** The week in words, such as "week of 21 Dec 2026". Pure. */
export function weekOf(week: string): string {
  const [y, m, d] = week.split("-").map(Number) as [number, number, number];
  return `week of ${d} ${MONTHS[m - 1]} ${y}`;
}

/** The week's plan name, such as "Acme weekly, week of 21 Dec 2026". Pure. */
export function issueName(newsletterName: string, week: string): string {
  return `${newsletterName.trim().slice(0, 150)}, ${weekOf(week)}`;
}

/** Where a plan's canvas opens. Pure. */
export const issueHref = (workspaceId: string, planId: string) => `/admin/workspace/${workspaceId}/create/${planId}`;

export type StartIssueResult =
  | { ok: true; workspaceId: string; planId: string; created: boolean; href: string }
  | { ok: false; status: number; error: string };

export interface StartIssueDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The architect (tests inject a stub). */
  architect?: typeof runArchitect;
  keep?: typeof keepWorkflow;
}

export async function startWeeklyIssue(ctx: TenantContext, deps: StartIssueDeps = {}): Promise<StartIssueResult> {
  const nl = await getBrandNewsletter(ctx, deps.db);
  if (!nl) return { ok: false, status: 404, error: "no_newsletter" };
  const week = issueWeek((deps.now ?? (() => new Date()))());
  const planId = issuePlanId(week);
  const done = (created: boolean): StartIssueResult => ({ ok: true, workspaceId: nl.id, planId, created, href: issueHref(nl.id, planId) });

  const existing = await getContentPlan(ctx, nl.id, planId, deps.db);
  if (existing && existing.graph.nodes.length) return done(false);

  const intake = IntakeSchema.parse({
    name: issueName(nl.name, week),
    strategy: { objective: "newsletter_signups" },
    scope: { topics: nl.topics ?? [], spark: `This week's issue of ${nl.name.trim().slice(0, 150)}.` },
    knowledge: {},
    topology: { hubChannel: "newsletter", spokeChannels: [] },
  });
  const plan = existing ?? (await createContentPlan(ctx, nl.id, planFromIntake(intake), deps.db, { id: planId }));
  const built = await (deps.architect ?? runArchitect)(ctx, { workspace: nl, plan }).catch((err) => {
    console.error("[newsletter] laying out this week's issue failed", err);
    return { ok: false as const, status: 502, error: "architect_failed" };
  });
  if (!built.ok) return { ok: false, status: built.status, error: built.error };
  await updateContentPlan(ctx, nl.id, planId, { graph: built.graph, status: "generating" }, deps.db);
  await (deps.keep ?? keepWorkflow)(ctx, { workspaceId: nl.id, planId, graph: built.graph, made: built.made }, { db: deps.db }).catch(() => null);
  return done(true);
}
