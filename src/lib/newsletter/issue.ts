import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import { createContentPlan, getContentPlan, listTemplates, updateContentPlan } from "@/lib/tenant/workspaceContent";
import { pickTemplate } from "@/lib/content/create/architect";
import { IntakeSchema, planFromIntake } from "@/lib/content/create/intake";
import { ContentGraphSchema, type ContentGraph } from "@/lib/types/contentPlan";

/**
 * Write this week's issue of the brand's newsletter (Work task 57): one plan a week in the
 * newsletter, holding only its Newsletter hub. An issue always has that one shape, so it is laid
 * out here at once and no model is asked: its brief starts empty for a person to fill in or not,
 * and no promos are added. Its id is the week, so pressing again opens the first instead of making
 * a second. The canvas then writes it from the clippings, and its sections come from Settings.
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
  /** The newsletter's saved templates (tests inject a stub). */
  templates?: typeof listTemplates;
}

/**
 * The issue's one piece. Its id comes from the week, so two presses at once make the same piece. A
 * newsletter template saved in the newsletter is still picked for it, as Create does. Pure.
 */
export function issueGraph(planId: string, templates: Parameters<typeof pickTemplate>[0]): ContentGraph {
  const blockType = "full-post";
  return ContentGraphSchema.parse({
    nodes: [
      {
        id: `hub_${planId}`,
        type: "hub",
        channel: "newsletter",
        blockType,
        role: "This week's issue",
        position: { x: 0, y: 0 },
        templateId: pickTemplate(templates, "hub", "newsletter", blockType),
        brief: "",
      },
    ],
    edges: [],
  });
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
    // No angle of its own: a made up one would read as something a person asked for.
    scope: { topics: nl.topics ?? [], spark: "" },
    knowledge: {},
    topology: { hubChannel: "newsletter", spokeChannels: [] },
  });
  // A template that can't be read is left for a person to choose on the canvas.
  const templates = await (deps.templates ?? listTemplates)(ctx, nl.id).catch(() => []);
  const graph = issueGraph(planId, templates.map((t) => ({ id: t.id, channel: t.channel, blockType: t.blockType, tier: t.tier })));
  if (existing) await updateContentPlan(ctx, nl.id, planId, { graph, status: "generating" }, deps.db);
  else await createContentPlan(ctx, nl.id, { ...planFromIntake(intake), graph, status: "generating" }, deps.db, { id: planId });
  return done(true);
}
