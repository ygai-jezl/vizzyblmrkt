import type { Campaign } from "@/lib/types/campaign";
import { isClosed } from "@/lib/waitlist/closed";

/**
 * What visitors see at an idea's address, by the idea's status (SITES_BLOCKS_ENABLED):
 *
 * | Status                  | The page                                                              |
 * | ----------------------- | --------------------------------------------------------------------- |
 * | none, testing           | Join                                                                  |
 * | exploring               | today's sign-up page, not the block page                              |
 * | validated               | Join, the waves line, and the next drafted wave's size when there is one |
 * | launched                | Get started to the product's sign-up address when one is linked, else Join |
 * | parked, killed          | Join: nothing changes by itself (the idea offers to close the list)   |
 * | closed list             | the closed state with the status check, whatever the status           |
 *
 * Waves carry no dates, so the page never promises one.
 */

export type PageAction = "join" | "get_started" | "closed";

export interface PageState {
  /** The block page, or today's sign-up page. */
  show: "block" | "today";
  action: PageAction;
  /** Where Get started goes: the product's own https sign-up address. */
  startUrl?: string;
  /** The waves line (validated) or the invite line (launched with a product). */
  line?: "validated" | "launched";
  /** How many people the next drafted wave invites. */
  waveSize?: number;
}

export interface StateInput {
  campaign: Pick<Campaign, "archivedAt" | "idea">;
  /** The idea's invite waves, any order. */
  waves?: ReadonlyArray<{ status: string; size: number; createdAt: string }>;
  /** The connection the idea was handed off to, when it was. */
  product?: { status: string; signupUrl?: string | null } | null;
}

/** The address a launched idea's Get started goes to: a live connection's https sign-up address. */
export function startUrlOf(product: StateInput["product"]): string | null {
  if (!product || product.status === "revoked" || !product.signupUrl) return null;
  try {
    return new URL(product.signupUrl).protocol === "https:" ? product.signupUrl : null;
  } catch {
    return null;
  }
}

/** The next wave: the earliest one still drafted. */
export function nextWaveSize(waves: StateInput["waves"]): number | null {
  const drafts = (waves ?? []).filter((w) => w.status === "draft").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return drafts[0]?.size ?? null;
}

/** What the idea's address shows now. */
export function pageState({ campaign, waves, product }: StateInput): PageState {
  const status = campaign.idea?.status;
  if (status === "exploring") return { show: "today", action: isClosed(campaign) ? "closed" : "join" };
  if (isClosed(campaign)) return { show: "block", action: "closed" };
  if (status === "validated") {
    const size = nextWaveSize(waves);
    return { show: "block", action: "join", line: "validated", ...(size ? { waveSize: size } : {}) };
  }
  if (status === "launched") {
    const startUrl = startUrlOf(product);
    return startUrl ? { show: "block", action: "get_started", startUrl, line: "launched" } : { show: "block", action: "join" };
  }
  return { show: "block", action: "join" };
}
