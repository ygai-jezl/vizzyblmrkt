import { z } from "zod";
import { AgentMetaSchema } from "./email";

/**
 * Broadcast — a one-off email send scoped to a single launch (campaign). Lives
 * in the tenant-scoped `broadcasts` collection. Authored in the launch
 * workspace's Broadcasts tab, delivered as a MailChimp Marketing campaign
 * targeted at that launch's audience tag.
 */
export const BroadcastStatus = z.enum([
  "draft",
  // Queued for delivery at a future `scheduledAt`; not yet handed to the worker.
  "scheduled",
  "queued",
  "sending",
  "sent",
  "failed",
]);
export type BroadcastStatus = z.infer<typeof BroadcastStatus>;

export const BroadcastStatsSchema = z.object({
  emailsSent: z.number().int().nonnegative().optional(),
  openRate: z.number().optional(),
  clickRate: z.number().optional(),
  /** Unique unsubscribes for this broadcast (count, not a rate). */
  unsubscribed: z.number().int().nonnegative().optional(),
  /** MAILCHIMP_REPORT_DETAIL_ENABLED: the rest of MailChimp's report. */
  uniqueOpens: z.number().int().nonnegative().optional(),
  totalOpens: z.number().int().nonnegative().optional(),
  uniqueClicks: z.number().int().nonnegative().optional(),
  totalClicks: z.number().int().nonnegative().optional(),
  hardBounces: z.number().int().nonnegative().optional(),
  softBounces: z.number().int().nonnegative().optional(),
  complaints: z.number().int().nonnegative().optional(),
  forwards: z.number().int().nonnegative().optional(),
  lastOpenAt: z.string().nullable().optional(),
  lastClickAt: z.string().nullable().optional(),
  syncedAt: z.string().optional(),
});
export type BroadcastStats = z.infer<typeof BroadcastStatsSchema>;

/** Who a broadcast goes to: a launch's waitlist, its weekly list, or the brand's newsletter. */
export const AUDIENCE_MODES = ["launch", "weekly", "newsletter"] as const;
export type AudienceMode = (typeof AUDIENCE_MODES)[number];

export const BroadcastSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  /** The launch it goes to; null only for the brand's newsletter (audienceMode "newsletter"). */
  campaignId: z.string().nullable(),
  name: z.string(),
  subject: z.string(),
  body: z.string(),
  heroImageUrl: z.string().nullable().optional(),
  /** The hero's own style, picked when it was made; absent = the brand's. */
  heroImageStyleId: z.string().max(40).nullable().optional(),
  status: BroadcastStatus,
  /** Set once the MailChimp campaign is created, for report lookups. */
  mailchimpCampaignId: z.string().nullable().optional(),
  /** The Mailchimp audience that campaign was made in: a brand can change its account in between. */
  mailchimpAudienceId: z.string().nullable().optional(),
  /** YouGrow asked Mailchimp to send that campaign and never got a clear answer, so it may have gone. */
  sendUnanswered: z.boolean().optional(),
  /** The code in its links' tags (LINK_TAGS_ENABLED), when it went to Mailchimp with at least one
   *  tagged: whether what came from it can be traced. */
  linkTag: z.string().max(40).optional().catch(undefined),
  stats: BroadcastStatsSchema.nullable().optional(),
  /** MAILCHIMP_REPORT_DETAIL_ENABLED: each sync's report, kept (the latest 30), so the numbers have a history. */
  statsHistory: z.array(BroadcastStatsSchema).max(30).optional(),
  agentMeta: AgentMetaSchema.optional(),
  /** Surfaced to the operator when status === "failed". */
  lastError: z.string().nullable().optional(),
  /** ISO instant a scheduled send is set for (status === "scheduled"); null once
   *  sent or unscheduled. Mirrors the queued job's `scheduledAt` for display. */
  scheduledAt: z.string().nullable().optional(),
  /** Which audience segment to target. Absent/"launch" ⇒ the launch's waitlist
   *  segment (existing behaviour); "weekly" ⇒ the launch's weekly-newsletter
   *  segment (the opt-in subset that reached a weekly Exit node); "newsletter" ⇒
   *  the brand's newsletter tag, rebuilt from the ticked launches' weekly lists. */
  audienceMode: z.enum(AUDIENCE_MODES).optional(),
  /** "newsletter" (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): the brand's newsletter it is an issue of. */
  newsletterId: z.string().max(128).nullable().optional(),
  /** "newsletter": the launches whose weekly lists it went to, as ticked in Settings when it was sent. */
  campaignIds: z.array(z.string().max(128)).max(50).optional(),
  /** Provenance when this broadcast was composed from a workspace hub node. The
   *  content is SNAPSHOT into subject/body at create; these are metadata only. */
  sourceWorkspaceId: z.string().nullable().optional(),
  sourcePlanId: z.string().nullable().optional(),
  sourceHubNodeId: z.string().nullable().optional(),
  createdAt: z.string(),
  sentAt: z.string().nullable().optional(),
});
export type Broadcast = z.infer<typeof BroadcastSchema>;
