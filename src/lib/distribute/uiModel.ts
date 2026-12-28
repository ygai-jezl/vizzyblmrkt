import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { ScheduledPostChannel, type ScheduledPost } from "@/lib/types/scheduledPost";
import type { Broadcast } from "@/lib/types/broadcast";
import { STOPPED_AS_IT_WENT, STOPPED_WHEN_DUE } from "@/lib/brands/notSent";

/**
 * Pure view-model helpers for the Distribute tab (schedulable-node selection +
 * calendar bucketing). Kept free of React/Date-now so they're unit-testable and
 * shared by the List and Calendar views.
 */

export interface SchedulableNode {
  planId: string;
  planName: string;
  node: ContentNode;
}

/**
 * A node is schedulable when it has generated/approved copy, a non-empty body,
 * and a channel Distribute can publish to (src/lib/types/scheduledPost.ts).
 */
export function isSchedulableNode(node: ContentNode): boolean {
  if (node.status !== "generated" && node.status !== "approved") return false;
  if (!node.body.trim()) return false;
  return ScheduledPostChannel.safeParse(node.channel).success;
}

/**
 * Nodes across the workspace's plans that can still be scheduled — publishable +
 * generated + not already represented by a scheduled post (any status). A
 * cancelled post is deleted, so its node reappears here.
 */
export function listSchedulableNodes(
  plans: ContentPlan[],
  posts: ScheduledPost[],
): SchedulableNode[] {
  const taken = new Set(posts.map((p) => `${p.contentPlanId}:${p.nodeId}`));
  const out: SchedulableNode[] = [];
  for (const plan of plans) {
    for (const node of plan.graph.nodes) {
      if (!isSchedulableNode(node)) continue;
      if (taken.has(`${plan.id}:${node.id}`)) continue;
      out.push({ planId: plan.id, planName: plan.name, node });
    }
  }
  return out;
}

// ---- Weekly-newsletter calendar items -------------------------------------
// Weekly newsletters are Broadcasts (campaign-scoped, MailChimp) sourced from a
// workspace hub — a different model than ScheduledPost. Normalize them to dated,
// read-only calendar items so they render on the Distribute calendar/list
// alongside social posts.

export interface CalendarNewsletter {
  id: string;
  subject: string;
  /** The send date: the scheduled instant if set (future sends), else sent time. */
  dateIso: string;
  status: string; // scheduled | queued | sending | sent
}

/**
 * Normalize weekly-newsletter broadcasts to dated calendar items. Uses the
 * scheduled time when set (future sends), else the sent time; drops any without
 * a usable date (e.g. a draft that was never sent/scheduled).
 */
export function toCalendarNewsletters(broadcasts: Broadcast[]): CalendarNewsletter[] {
  const out: CalendarNewsletter[] = [];
  for (const b of broadcasts) {
    const dateIso = b.scheduledAt ?? b.sentAt ?? null;
    if (!dateIso) continue;
    out.push({ id: b.id, subject: b.subject || b.name, dateIso, status: b.status });
  }
  return out;
}

/** Group newsletters by their UTC date key, each bucket sorted by time. */
export function groupNewslettersByDate(
  items: CalendarNewsletter[],
): Map<string, CalendarNewsletter[]> {
  const m = new Map<string, CalendarNewsletter[]>();
  for (const n of items) {
    const k = dateKeyOf(n.dateIso);
    const arr = m.get(k);
    if (arr) arr.push(n);
    else m.set(k, [n]);
  }
  for (const arr of m.values()) {
    arr.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  }
  return m;
}

// ---- Calendar week bucketing (UTC) ----------------------------------------
// NOTE: bucketing is by UTC date for determinism/testability. Per-tenant local
// timezone display is a later refinement; scheduledAt is stored as a UTC instant.

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight UTC of the Monday of the ISO week containing `ms`. */
export function mondayUTC(ms: number): number {
  const d = new Date(ms);
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const isoDow = dow === 0 ? 7 : dow; // 1=Mon..7=Sun
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return midnight - (isoDow - 1) * DAY_MS;
}

/** The 7 UTC date keys (YYYY-MM-DD) of the week starting at `weekStartMs`. */
export function weekDateKeys(weekStartMs: number): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(weekStartMs + i * DAY_MS).toISOString().slice(0, 10),
  );
}

/** UTC date key (YYYY-MM-DD) of an ISO instant. */
export function dateKeyOf(iso: string): string {
  return iso.slice(0, 10);
}

/** Group posts by their UTC date key, each bucket sorted by time. */
export function groupPostsByDate(posts: ScheduledPost[]): Map<string, ScheduledPost[]> {
  const m = new Map<string, ScheduledPost[]>();
  for (const p of posts) {
    const k = dateKeyOf(p.scheduledAt);
    const arr = m.get(k);
    if (arr) arr.push(p);
    else m.set(k, [p]);
  }
  for (const arr of m.values()) {
    arr.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  }
  return m;
}

/**
 * Format a UTC ISO instant as a stable "YYYY-MM-DD HH:mm UTC" string by slicing —
 * NOT via Date/toLocaleString. Deterministic on server + client, so it can't cause
 * an SSR hydration mismatch, and it matches the calendar's UTC bucketing. (Per-tenant
 * local-timezone display is a later refinement.)
 */
export function formatUtc(iso: string): string {
  if (iso.length < 16 || iso[10] !== "T") return iso;
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Map a schedule-route error code to an operator-facing message. */
const SCHEDULE_ERROR_MESSAGES: Record<string, string> = {
  must_be_future: "Pick a time in the future.",
  too_far_ahead: "That's more than a year away. Pick a sooner time.",
  node_not_ready: "That item isn't generated yet. Finish it in Create first.",
  node_empty: "That item has no content yet.",
  channel_not_publishable: "That item's channel can't be scheduled.",
  already_publishing: "That item is already publishing and can't be changed.",
  invalid_spintax: "That spintax template isn't valid. Check the { } | braces.",
  carousel_disabled: "Carousels aren't enabled yet (needs provisioning).",
  disabled: "Carousels aren't enabled yet (needs provisioning).",
  no_slides: "There's no content to build slides from.",
  generation_failed: "Couldn't generate the slides. Please try again.",
  store_failed: "Couldn't save the generated slides.",
  post_not_found: "That scheduled item no longer exists.",
  plan_not_found: "The content plan no longer exists.",
  node_not_found: "That item no longer exists.",
  not_found: "Workspace not found.",
  invalid_input: "Something was off with that request. Please try again.",
  unauthorized: "Your session expired. Sign in again.",
  network_error: "Network error. Check your connection and retry.",
  x_not_connected: "Connect X in Settings › Connections first, then schedule this post.",
  linkedin_not_connected: "Connect LinkedIn in Settings › Connections first, then schedule this post.",
  linkedin_page_not_connected:
    "That LinkedIn Page isn't connected. Connect LinkedIn Pages in Settings › Connections as an admin of the Page, or post as yourself.",
};

export function friendlyScheduleError(code: string): string {
  return SCHEDULE_ERROR_MESSAGES[code] ?? "Couldn't complete that action. Please try again.";
}

const PLATFORM: Record<string, string> = { x: "X", li: "LinkedIn" };

/**
 * Why a post failed, in plain words, from the code the worker stored on it
 * (`x_not_connected`, `li_publish:li_api_403`, …). Unknown codes get a general
 * line; the code itself stays available as a tooltip for support.
 */
export function postFailureText(code: string | null | undefined): string {
  const c = code ?? "";
  if (c === "x_not_connected") return "X wasn't connected when it was due. Connect it in Settings › Connections, then reschedule.";
  if (c === "linkedin_not_connected")
    return "LinkedIn wasn't connected when it was due. Connect it in Settings › Connections, then reschedule.";
  if (c === "linkedin_page_not_connected")
    return "The LinkedIn Page wasn't connected when it was due. Connect LinkedIn Pages in Settings › Connections, then reschedule.";
  if (c === "social_disabled") return "Posting to social accounts isn't switched on for this YouGrow, so nothing was posted.";
  if (c === STOPPED_WHEN_DUE) return "This brand was stopped when it was due, so it wasn't posted. Reschedule it if you still want it to go out.";
  if (c === STOPPED_AS_IT_WENT) return "This brand was stopped as it was being posted, so it may have gone out. Check the account before you reschedule, so it doesn't go out twice.";
  const m = /^(x|li)_publish:(.*)$/.exec(c);
  if (m) {
    const who = PLATFORM[m[1]!]!;
    const reason = m[2]!;
    if (/_partial|created_unconfirmed|timeout/.test(reason)) {
      return `${who} may have posted it. Check ${who} before you reschedule, so it doesn't go out twice.`;
    }
    if (/_api_40[13]/.test(reason)) return `${who} refused the post: the connection may have expired. Reconnect it in Settings › Connections, then reschedule.`;
    if (/_api_429/.test(reason)) return `${who} asked us to slow down. Reschedule it for a little later.`;
    if (/^empty/.test(reason)) return "The post had no text to publish. Edit it, then reschedule.";
    return `${who} didn't accept the post. Check it, then reschedule.`;
  }
  return "It couldn't be posted. Reschedule to try again.";
}
