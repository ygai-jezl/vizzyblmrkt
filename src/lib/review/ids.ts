/**
 * Review's ids for drafts, in one place (ADR-0027): Review's rows take their ids from here, and
 * Work's Log names the same row for the same draft, so there is one list of drafts and the Log is a
 * view over it, never a copy. A draft is named by what its own store calls it (a journey's id, a
 * plan's programme and id, an agent action's id); a brand's style is one row a brand, and the notes
 * and the brand map one row each for all of theirs.
 *
 * Pure: plain strings only, so the Log, Review and their client rows share it.
 */

/** Review's page. */
export const REVIEW_PATH = "/admin/approvals";

export const REVIEW_IDS = {
  /** A lifecycle journey Vizzy drafted, a launch's welcome emails on that engine among them. */
  lifecycleJourney: (journeyId: string) => `lcj:${journeyId}`,
  /** A launch's welcome emails on the original engine. */
  launchJourney: (journeyId: string) => `journey:${journeyId}`,
  inviteWave: (waveId: string) => `wave:${waveId}`,
  contentPlan: (workspaceId: string, planId: string) => `plan:${workspaceId}:${planId}`,
  /** A brand has one style suggestion of each kind at a time, so the kind names its row. */
  style: (kind: "email" | "image") => `${kind}_style`,
  /** One row for every note Vizzy suggested in chats. */
  notes: "brand_notes:suggested",
  /** One row for every suggestion on the brand map. */
  brandMap: "brand_map",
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

/**
 * The Review row that lists a recorded draft while it waits, from what the agent record keeps:
 * its draft (kind and ref) and, for learning from a repo, the run. Null for a kind Review has no
 * row for, or a learning run whose run id is gone (a closed record keeps none).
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
