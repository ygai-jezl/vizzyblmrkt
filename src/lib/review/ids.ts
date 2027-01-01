/**
 * Review's ids for drafts, in one place (ADR-0031): Review's rows take their ids from here, and
 * Work's Log names the same row for the same draft, so there is one list of drafts and the Log is a
 * view over it, never a copy. A draft is named by what its own store calls it (a journey's id, a
 * plan's programme and id, an agent action's id); a brand's style is one row a brand, and the notes
 * and the brand map one row each for all of theirs.
 *
 * Pure: plain strings only, so the Log, Review and their client rows share it.
 */
import { isReleasePlan } from "@/lib/pressReleases/kind";
import type { TenantRole } from "@/lib/types/tenantUser";

/** Review's page. */
export const REVIEW_PATH = "/admin/approvals";

export const REVIEW_IDS = {
  /** A lifecycle journey Vizzy drafted, a launch's welcome emails on that engine among them. */
  lifecycleJourney: (journeyId: string) => `lcj:${journeyId}`,
  /** A launch's welcome emails on the original engine. */
  launchJourney: (journeyId: string) => `journey:${journeyId}`,
  inviteWave: (waveId: string) => `wave:${waveId}`,
  contentPlan: (workspaceId: string, planId: string) => `plan:${workspaceId}:${planId}`,
  /** A plan whose hub is written and waits for its approval (a person's plan, or Vizzy's once a piece is approved). */
  contentHub: (workspaceId: string, planId: string) => `hub:${workspaceId}:${planId}`,
  /** A brand has one style suggestion of each kind at a time, so the kind names its row. */
  style: (kind: "email" | "image") => `${kind}_style`,
  /** One row for every note Vizzy suggested in chats. */
  notes: "brand_notes:suggested",
  /** One row for every skill a member saved that waits for an admin. */
  skills: "brand_skills:waiting",
  /** One row for every rule for the brand's coding agents that waits (WORK_RULES_ENABLED). */
  workRules: "work_rules:waiting",
  /** One row for every suggestion on the brand map. */
  brandMap: "brand_map",
  /** A journey email whose AI lines the team keeps turning down, by the hash its answers are kept under: one row an email. */
  turnedDown: (emailKey: string) => `lines:${emailKey}`,
  /** A product's newest learning run. */
  repo: (analysisId: string) => `repo:${analysisId}`,
  /** An agent action with its own Review row: a Work task suggestion, a person's fields, a fact. */
  agentAction: (id: string): `aa:${string}` => `aa:${id}`,
} as const;

/** A Review row's anchor on the page, from its id: letters, digits, _ and - only. */
export function reviewAnchor(id: string): string {
  return `rv-${id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

/** The link to one row on Review. */
export function reviewRowHref(id: string): string {
  return `${REVIEW_PATH}#${reviewAnchor(id)}`;
}

// --- When Review lists a draft whose row depends on the draft ---------------------------------
// Review lists a journey, a launch's welcome emails or a content plan only while the draft itself
// allows. The rules are here, so Review builds its rows by them and the Log checks the same rules
// against the draft as it is now before it links a row on Review.

/** Review lists a lifecycle journey as Vizzy's draft (agentJourneyItem): Vizzy wrote it, it was never published, and it isn't archived. */
export function journeyListed(j: { authoredBy?: string | null; publishedVersion?: number | null; status?: string | null }): boolean {
  return j.authoredBy === "agent" && j.publishedVersion == null && j.status !== "archived";
}

type LaunchJourneyShape = { status?: string | null; graph?: { nodes?: ReadonlyArray<{ data?: { agentMeta?: { source?: string | null } | null } | null }> | null } | null };

/**
 * Review lists a launch's welcome emails on the original engine (agentLaunchJourneyItem): still a draft, with
 * emails Vizzy wrote, and its launch hasn't moved to the newer engine, where its journey has a row of its own.
 */
export function launchJourneyListed(j: LaunchJourneyShape, launch: { waitlistEngine?: string } | null | undefined): boolean {
  return j.status === "draft" && launch?.waitlistEngine !== "lifecycle" && !!j.graph?.nodes?.some((n) => n.data?.agentMeta?.source === "agent3");
}

type PlanShape = { authoredBy?: string | null; status?: string | null; graph?: { nodes?: ReadonlyArray<{ type?: string | null; status?: string | null; body?: string | null }> | null } | null };

/** Review lists a content plan as Vizzy's draft (agentContentPlanItem): Vizzy wrote it, it isn't archived or scheduled, and nothing in it is approved. */
export function planListed(plan: PlanShape): boolean {
  if (plan.authoredBy !== "agent" || plan.status === "archived" || plan.status === "scheduled") return false;
  return !plan.graph?.nodes?.some((n) => n.status === "approved");
}

/**
 * How many of a plan's posts (its teaser and promo with them) couldn't be written: ones that failed,
 * and any the article autopilot left without words once it was done. One written since no longer counts.
 */
export function unwrittenPosts(plan: PlanShape & { autopilot?: { state?: string | null } | null }): number {
  const finished = plan.autopilot?.state === "done";
  return (plan.graph?.nodes ?? []).filter((n) => n.type !== "hub" && !n.body?.trim() && (n.status === "error" || finished)).length;
}

/** Whether Review lists this plan for somebody at all: only an admin may approve a press release, so only an admin is asked to. */
export const planListedFor = (role: TenantRole | undefined, plan: Parameters<typeof isReleasePlan>[0]): boolean => role === "admin" || !isReleasePlan(plan);

/** Review lists a plan's hub (contentHubItem): written, with words, and not approved yet. */
export function hubWaiting(plan: PlanShape): boolean {
  const hub = plan.graph?.nodes?.find((n) => n.type === "hub");
  return !!hub && hub.status === "generated" && !!hub.body?.trim();
}

/**
 * The row Review lists a content plan in (loadContentHubItems): its own while it is Vizzy's draft,
 * else its hub's while that waits, else none. A plan the article autopilot is still writing shows
 * only once it is done.
 */
export function planReviewId(workspaceId: string, plan: PlanShape & { id: string; autopilot?: { state?: string | null } | null }): string | null {
  if (plan.autopilot?.state === "working") return null;
  if (planListed(plan)) return REVIEW_IDS.contentPlan(workspaceId, plan.id);
  return hubWaiting(plan) ? REVIEW_IDS.contentHub(workspaceId, plan.id) : null;
}

/** The kinds whose Review row depends on the draft as it is now, not on the record alone. */
export const ROW_BY_DRAFT: ReadonlySet<string> = new Set(["lifecycle_journey", "launch_journey", "content_plan"]);

/**
 * The Review row that lists a recorded draft while it waits, from what the agent record keeps:
 * its draft (kind and ref) and, for learning from a repo, the run. Null for a kind Review has no
 * row for, or a learning run whose run id is gone (a closed record keeps none). For a ROW_BY_DRAFT
 * kind it is the row Review gives that kind; whether Review lists it now depends on the draft,
 * which the Log checks by the rules above.
 */
export function reviewIdOfDraft(draft: { kind: string; ref: string } | null | undefined, proposal?: Record<string, unknown> | null): string | null {
  if (!draft) return null;
  switch (draft.kind) {
    case "lifecycle_journey":
      return REVIEW_IDS.lifecycleJourney(draft.ref);
    case "launch_journey":
      return REVIEW_IDS.launchJourney(draft.ref);
    case "invite_wave":
      return REVIEW_IDS.inviteWave(draft.ref);
    case "content_plan": {
      // A plan's ref is its programme and its id (planRef).
      const at = draft.ref.indexOf(":");
      return at > 0 ? REVIEW_IDS.contentPlan(draft.ref.slice(0, at), draft.ref.slice(at + 1)) : null;
    }
    case "email_style":
      return REVIEW_IDS.style("email");
    case "image_style":
      return REVIEW_IDS.style("image");
    case "brand_note":
      return REVIEW_IDS.notes;
    case "brand_map":
      return REVIEW_IDS.brandMap;
    case "repo_map":
      return typeof proposal?.run === "string" && proposal.run ? REVIEW_IDS.repo(proposal.run) : null;
    default:
      return null;
  }
}
