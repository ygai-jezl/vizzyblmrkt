import { createHash } from "node:crypto";
import type {
  MailchimpResult,
  ResolvedMailchimpConfig,
  UpsertMemberInput,
} from "./types";
import { isMailchimpServerPrefix } from "./serverPrefix";

/**
 * Thin MailChimp Marketing API client over native fetch. Every call returns a
 * MailchimpResult (never throws). Auth is HTTP Basic — the username is arbitrary
 * and the password is the API key.
 */
const TIMEOUT_MS = 8000;

function baseUrl(cfg: ResolvedMailchimpConfig): string {
  return `https://${cfg.serverPrefix}.api.mailchimp.com/3.0`;
}

function authHeader(cfg: ResolvedMailchimpConfig): string {
  return `Basic ${Buffer.from(`key:${cfg.apiKey}`).toString("base64")}`;
}

/** MailChimp subscriber hash = md5 of the lowercased, trimmed email. */
export function subscriberHash(email: string): string {
  return createHash("md5").update(email.trim().toLowerCase()).digest("hex");
}

async function call<T>(
  cfg: ResolvedMailchimpConfig,
  method: string,
  path: string,
  body?: unknown,
): Promise<MailchimpResult<T>> {
  // The key only ever goes to a Mailchimp data centre's host.
  if (!isMailchimpServerPrefix(cfg.serverPrefix)) return { ok: false, reason: "invalid_server_prefix" };
  try {
    const res = await fetch(`${baseUrl(cfg)}${path}`, {
      method,
      headers: {
        Authorization: authHeader(cfg),
        "Content-Type": "application/json",
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 204 (e.g. archive) has no JSON body.
    const json =
      res.status === 204
        ? {}
        : ((await res.json().catch(() => ({}))) as Record<string, unknown>);
    if (!res.ok) {
      const reason =
        (json.title as string) ||
        (json.detail as string) ||
        `http_${res.status}`;
      return { ok: false, reason, status: res.status };
    }
    return { ok: true, data: json as T };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "TimeoutError"
        ? "timeout"
        : "request_error";
    return { ok: false, reason };
  }
}

// ---- Audience / member operations -----------------------------------------

/**
 * Read one audience (list) by id: the proof that this key can see it. A 401 or 404 means
 * the key can't read that audience; `timeout` or `request_error` means Mailchimp didn't answer.
 */
export async function getAudience(
  cfg: Pick<ResolvedMailchimpConfig, "apiKey" | "serverPrefix" | "audienceId">,
): Promise<MailchimpResult<{ id: string }>> {
  return call<{ id: string }>(
    { ...cfg, source: "tenant" },
    "GET",
    `/lists/${encodeURIComponent(cfg.audienceId)}?fields=id`,
  );
}

/** An audience as a person picks it: its name and how many active contacts it has. */
export interface MailchimpAudience {
  id: string;
  name: string;
  people: number;
}

interface RawAudience {
  id?: string;
  name?: string;
  stats?: { member_count?: number };
}

const audienceOf = (l: RawAudience): MailchimpAudience => ({
  id: String(l.id ?? ""),
  name: l.name?.trim() || String(l.id ?? ""),
  people: Number.isFinite(l.stats?.member_count) ? Math.max(0, Math.floor(l.stats!.member_count!)) : 0,
});

/** One audience's name and size. Same answers as getAudience when it can't be read. */
export async function readAudience(cfg: ResolvedMailchimpConfig): Promise<MailchimpResult<MailchimpAudience>> {
  const res = await call<RawAudience>(cfg, "GET", `/lists/${encodeURIComponent(cfg.audienceId)}?fields=id,name,stats.member_count`);
  return res.ok && res.data ? { ok: true, data: audienceOf(res.data) } : { ok: false, reason: res.reason, status: res.status };
}

/** Every audience a key can see, for a person to pick one (Mailchimp gives at most 1000 a page). */
export async function listAudiences(cfg: Pick<ResolvedMailchimpConfig, "apiKey" | "serverPrefix">): Promise<MailchimpResult<MailchimpAudience[]>> {
  const res = await call<{ lists?: RawAudience[] }>(
    { ...cfg, audienceId: "", source: "tenant" },
    "GET",
    `/lists?count=${PAGE}&fields=lists.id,lists.name,lists.stats.member_count`,
  );
  if (!res.ok) return { ok: false, reason: res.reason, status: res.status };
  return { ok: true, data: (res.data?.lists ?? []).map(audienceOf).filter((a) => a.id) };
}

// ---- Audience webhooks (Mailchimp tells YouGrow about unsubscribes) --------

/** https://mailchimp.com/developer/marketing/api/list-webhooks/ */
export interface MailchimpWebhook {
  id: string;
  url: string;
  events?: { unsubscribe?: boolean; cleaned?: boolean };
  sources?: { user?: boolean; admin?: boolean; api?: boolean };
}

export async function listWebhooks(cfg: ResolvedMailchimpConfig): Promise<MailchimpResult<MailchimpWebhook[]>> {
  const res = await call<{ webhooks?: MailchimpWebhook[] }>(cfg, "GET", `/lists/${encodeURIComponent(cfg.audienceId)}/webhooks`);
  return res.ok ? { ok: true, data: res.data?.webhooks ?? [] } : { ok: false, reason: res.reason, status: res.status };
}

/**
 * Ask Mailchimp to tell `url` when someone leaves the audience or their address hard bounces, by
 * their own choice or an admin's in Mailchimp. Changes made over the API stay out: YouGrow makes its own
 * there (it archives people it removes), and those would come back as someone's unsubscribe.
 */
export async function addWebhook(cfg: ResolvedMailchimpConfig, url: string): Promise<MailchimpResult<{ id: string }>> {
  return call<{ id: string }>(cfg, "POST", `/lists/${encodeURIComponent(cfg.audienceId)}/webhooks`, {
    url,
    events: { subscribe: false, unsubscribe: true, profile: false, cleaned: true, upemail: false, campaign: false },
    sources: { user: true, admin: true, api: false },
  });
}

export async function deleteWebhook(cfg: ResolvedMailchimpConfig, id: string): Promise<MailchimpResult> {
  return call(cfg, "DELETE", `/lists/${encodeURIComponent(cfg.audienceId)}/webhooks/${encodeURIComponent(id)}`);
}

/** Idempotent member upsert (PUT keyed by the subscriber hash). */
export async function upsertMember(
  cfg: ResolvedMailchimpConfig,
  input: UpsertMemberInput,
): Promise<MailchimpResult<{ id: string }>> {
  const hash = subscriberHash(input.email);
  const status = input.status ?? "subscribed";
  const res = await call<{ id: string }>(
    cfg,
    "PUT",
    `/lists/${cfg.audienceId}/members/${hash}`,
    {
      email_address: input.email,
      status_if_new: status,
      status,
      ...(input.mergeFields ? { merge_fields: input.mergeFields } : {}),
    },
  );
  // Tags are applied via a separate endpoint; best-effort, don't fail the upsert.
  if (res.ok && input.tags && input.tags.length > 0) {
    await addTags(cfg, input.email, input.tags);
  }
  return res;
}

export async function addTags(
  cfg: ResolvedMailchimpConfig,
  email: string,
  tags: string[],
): Promise<MailchimpResult> {
  return setTags(cfg, email, tags.map((name) => ({ name, status: "active" })));
}

/**
 * Add (active) and remove (inactive) a member's tags in one call. A tag that doesn't exist yet is
 * made by its first active use; an inactive one the member doesn't have changes nothing.
 */
export async function setTags(
  cfg: ResolvedMailchimpConfig,
  email: string,
  tags: Array<{ name: string; status: "active" | "inactive" }>,
): Promise<MailchimpResult> {
  const hash = subscriberHash(email);
  return call(cfg, "POST", `/lists/${cfg.audienceId}/members/${hash}/tags`, { tags });
}

/** Archive (soft-remove) a member from the audience. */
export async function archiveMember(
  cfg: ResolvedMailchimpConfig,
  email: string,
): Promise<MailchimpResult> {
  const hash = subscriberHash(email);
  return call(cfg, "DELETE", `/lists/${cfg.audienceId}/members/${hash}`);
}

// ---- Campaign (newsletter / broadcast) operations -------------------------

export interface CreateCampaignInput {
  subject: string;
  title: string;
  fromName: string;
  replyTo: string;
  /** Optional saved-segment / tag id to scope recipients to one launch. */
  segmentId?: number;
  /**
   * A tag's segment id whose members never get it (the brand's consent stop tag, piece F2). Only
   * with `segmentId`: recipients are then that segment AND NOT this one.
   */
  excludeSegmentId?: number;
}

/**
 * Who a campaign goes to: one tag's members, or (with a tag to leave out) that tag's members who
 * aren't in the other. Mailchimp's campaign segment_opts takes `match: "all"` with StaticSegment
 * conditions `static_is` and `static_not`, each naming a static segment (a tag) by its id:
 * https://mailchimp.com/developer/marketing/api/campaigns/add-campaign/ (recipients.segment_opts).
 */
export function segmentOptsFor(segmentId: number | undefined, excludeSegmentId?: number): Record<string, unknown> | null {
  if (segmentId == null) return null;
  if (excludeSegmentId == null) return { saved_segment_id: segmentId };
  return {
    match: "all",
    conditions: [
      { condition_type: "StaticSegment", field: "static_segment", op: "static_is", value: segmentId },
      { condition_type: "StaticSegment", field: "static_segment", op: "static_not", value: excludeSegmentId },
    ],
  };
}

export async function createCampaign(
  cfg: ResolvedMailchimpConfig,
  input: CreateCampaignInput,
): Promise<MailchimpResult<{ id: string }>> {
  return call<{ id: string }>(cfg, "POST", `/campaigns`, {
    type: "regular",
    recipients: {
      list_id: cfg.audienceId,
      ...(input.segmentId != null
        ? { segment_opts: segmentOptsFor(input.segmentId, input.excludeSegmentId) }
        : {}),
    },
    settings: {
      subject_line: input.subject,
      title: input.title,
      from_name: input.fromName,
      reply_to: input.replyTo,
    },
  });
}

export async function setCampaignContent(
  cfg: ResolvedMailchimpConfig,
  campaignId: string,
  html: string,
): Promise<MailchimpResult> {
  return call(cfg, "PUT", `/campaigns/${campaignId}/content`, { html });
}

export async function sendCampaign(
  cfg: ResolvedMailchimpConfig,
  campaignId: string,
): Promise<MailchimpResult> {
  return call(cfg, "POST", `/campaigns/${campaignId}/actions/send`);
}

/**
 * Current send-state of a campaign ("save" | "paused" | "schedule" | "sending"
 * | "sent" | …), or null if it can't be read. Used by the delivery worker to
 * avoid re-dispatching a campaign a prior (interrupted) attempt already sent.
 */
export async function getCampaignStatus(
  cfg: ResolvedMailchimpConfig,
  campaignId: string,
): Promise<string | null> {
  const res = await call<{ status?: string }>(
    cfg,
    "GET",
    `/campaigns/${campaignId}`,
  );
  return res.ok ? (res.data?.status ?? null) : null;
}

export interface CampaignReport {
  emails_sent: number;
  opens: { open_rate: number; opens_total?: number; unique_opens?: number; last_open?: string };
  clicks: { click_rate: number; clicks_total?: number; unique_clicks?: number; last_click?: string };
  /** Top-level unique unsubscribe count from the MailChimp report. */
  unsubscribed: number;
  bounces?: { hard_bounces?: number; soft_bounces?: number; syntax_errors?: number };
  abuse_reports?: number;
  forwards?: { forwards_count?: number };
}

export async function getCampaignReport(
  cfg: ResolvedMailchimpConfig,
  campaignId: string,
): Promise<MailchimpResult<CampaignReport>> {
  return call<CampaignReport>(cfg, "GET", `/reports/${campaignId}`);
}

/** Mailchimp's page size for lists of segments and members. */
const PAGE = 1000;
/** The most pages any lookup walks (a million rows), so a bad answer can't loop for ever. */
const MAX_PAGES = 1000;
/** Members added to or removed from a static segment per call, Mailchimp's limit. */
export const SEGMENT_BATCH = 500;

/**
 * The static segment backing a tag (tags are static segments under the hood): its id, null when the
 * audience has no such tag, or why it couldn't be read. Walks every page of segments, so an audience
 * with more than 1000 tags still finds it, and tells "not there" from "couldn't ask".
 */
export async function lookupTagSegment(
  cfg: ResolvedMailchimpConfig,
  tagName: string,
): Promise<{ ok: true; id: number | null } | { ok: false; reason: string }> {
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await call<{ segments: Array<{ id: number; name: string }> }>(
      cfg,
      "GET",
      `/lists/${cfg.audienceId}/segments?type=static&count=${PAGE}&offset=${page * PAGE}`,
    );
    if (!res.ok || !Array.isArray(res.data?.segments)) return { ok: false, reason: res.reason ?? "unreadable" };
    const hit = res.data.segments.find((s) => s.name === tagName);
    if (hit) return { ok: true, id: hit.id };
    if (res.data.segments.length < PAGE) return { ok: true, id: null };
  }
  return { ok: true, id: null };
}

/**
 * Find the static-segment id backing a MailChimp tag. Used to scope a broadcast to one launch's
 * subscribers. Null when there is no such tag or it couldn't be read (lookupTagSegment tells them apart).
 */
export async function findTagSegmentId(
  cfg: ResolvedMailchimpConfig,
  tagName: string,
): Promise<number | null> {
  const r = await lookupTagSegment(cfg, tagName);
  return r.ok ? r.id : null;
}

/**
 * How many members each named tag holds (its static segment's member count), 0 for a tag the
 * audience doesn't have yet, or why the tags couldn't be read. One walk of the segments answers
 * for every name. Never throws.
 */
export async function tagSizes(
  cfg: ResolvedMailchimpConfig,
  names: readonly string[],
): Promise<{ ok: true; sizes: Record<string, number> } | { ok: false; reason: string }> {
  const wanted = new Set(names);
  const sizes: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));
  if (!wanted.size) return { ok: true, sizes };
  let found = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await call<{ segments: Array<{ id: number; name: string; member_count?: number }> }>(
      cfg,
      "GET",
      `/lists/${encodeURIComponent(cfg.audienceId)}/segments?type=static&count=${PAGE}&offset=${page * PAGE}&fields=segments.name,segments.member_count`,
    );
    if (!res.ok || !Array.isArray(res.data?.segments)) return { ok: false, reason: res.reason ?? "unreadable" };
    for (const s of res.data.segments) {
      if (!wanted.has(s.name)) continue;
      sizes[s.name] = Number.isFinite(s.member_count) && (s.member_count ?? 0) > 0 ? Math.floor(s.member_count!) : 0;
      found += 1;
    }
    if (found >= wanted.size || res.data.segments.length < PAGE) break;
  }
  return { ok: true, sizes };
}

/** A tag's static segment, made empty when the audience has none yet. Never throws. */
export async function ensureTagSegment(cfg: ResolvedMailchimpConfig, tagName: string): Promise<MailchimpResult<number>> {
  const found = await lookupTagSegment(cfg, tagName);
  if (!found.ok) return { ok: false, reason: found.reason };
  if (found.id != null) return { ok: true, data: found.id };
  const made = await call<{ id: number }>(cfg, "POST", `/lists/${cfg.audienceId}/segments`, { name: tagName, static_segment: [] });
  return made.ok && typeof made.data?.id === "number" ? { ok: true, data: made.data.id } : { ok: false, reason: made.reason ?? "not_made", status: made.status };
}

/**
 * Add members to, or take them off, a static segment (a tag), SEGMENT_BATCH addresses per call.
 * Addresses Mailchimp doesn't know are its own errors and change nothing. Never throws.
 */
export async function changeSegmentMembers(
  cfg: ResolvedMailchimpConfig,
  segmentId: number,
  change: { add?: readonly string[]; remove?: readonly string[] },
): Promise<MailchimpResult> {
  for (const [key, list] of [
    ["members_to_add", change.add ?? []],
    ["members_to_remove", change.remove ?? []],
  ] as const) {
    for (let i = 0; i < list.length; i += SEGMENT_BATCH) {
      const res = await call(cfg, "POST", `/lists/${cfg.audienceId}/segments/${segmentId}`, { [key]: list.slice(i, i + SEGMENT_BATCH) });
      if (!res.ok) return res;
    }
  }
  return { ok: true };
}

/** Every member address of a static segment (a tag), lowercased, page by page. Never throws. */
export async function segmentMembers(cfg: ResolvedMailchimpConfig, segmentId: number): Promise<MailchimpResult<string[]>> {
  const out: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await call<{ members: Array<{ email_address?: string }> }>(
      cfg,
      "GET",
      `/lists/${cfg.audienceId}/segments/${segmentId}/members?count=${PAGE}&offset=${page * PAGE}&fields=members.email_address`,
    );
    if (!res.ok || !Array.isArray(res.data?.members)) return { ok: false, reason: res.reason ?? "unreadable", status: res.status };
    for (const m of res.data.members) if (m.email_address) out.push(m.email_address.trim().toLowerCase());
    if (res.data.members.length < PAGE) break;
  }
  return { ok: true, data: out };
}

/** A member's tag names, every page. A member Mailchimp doesn't know has none. Never throws. */
export async function memberTags(cfg: ResolvedMailchimpConfig, email: string): Promise<MailchimpResult<string[]>> {
  const hash = subscriberHash(email);
  const out: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await call<{ tags: Array<{ name?: string }> }>(cfg, "GET", `/lists/${cfg.audienceId}/members/${hash}/tags?count=${PAGE}&offset=${page * PAGE}`);
    if (!res.ok && res.status === 404) return { ok: true, data: [] };
    if (!res.ok || !Array.isArray(res.data?.tags)) return { ok: false, reason: res.reason ?? "unreadable", status: res.status };
    for (const t of res.data.tags) if (t.name) out.push(t.name);
    if (res.data.tags.length < PAGE) break;
  }
  return { ok: true, data: out };
}
