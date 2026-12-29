import { deriveMailchimpWebhookKey } from "@/lib/email/mailchimpWebhookAuth";
import { addWebhook, deleteWebhook, listWebhooks, type MailchimpWebhook } from "./client";
import type { ResolvedMailchimpConfig } from "./types";

/**
 * Hearing about unsubscribes in a brand's own Mailchimp audience. A newsletter's unsubscribe link
 * is Mailchimp's, so Mailchimp stops the newsletter by itself, but YouGrow only stops its other
 * emails once Mailchimp tells /api/webhooks/mailchimp. This asks Mailchimp to do that when a brand
 * connects its audience, and says whether it does. Never throws.
 *
 * - on: Mailchimp tells YouGrow about unsubscribes, spam reports and hard bounces.
 * - off: it doesn't yet (it refused, or the webhook was taken away in Mailchimp).
 * - not_set_up: this copy can't be told: no MAILCHIMP_WEBHOOK_KEY, or no public https address.
 * - unknown: Mailchimp couldn't be asked.
 */
export type HearsUnsubscribes = "on" | "off" | "not_set_up" | "unknown";

export interface WebhookClient {
  listWebhooks: typeof listWebhooks;
  addWebhook: typeof addWebhook;
  deleteWebhook: typeof deleteWebhook;
}

const mailchimp = (): WebhookClient => ({ listWebhooks, addWebhook, deleteWebhook });

/** The address Mailchimp calls for one audience, or null when this copy can't be called. */
export function unsubscribeWebhookUrl(audienceId: string, origin: string): string | null {
  // As the webhook route reads it, so both sides make the same key.
  const master = process.env.MAILCHIMP_WEBHOOK_KEY;
  if (!master || !/^https:\/\/[^/]+$/.test(origin) || /^https:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)) return null;
  return `${origin}/api/webhooks/mailchimp?key=${deriveMailchimpWebhookKey(audienceId, master)}`;
}

const listens = (h: MailchimpWebhook): boolean =>
  h.events?.unsubscribe === true && h.events.cleaned === true && h.sources?.user === true && h.sources.admin === true;

/** Whether Mailchimp tells YouGrow now. Reads only. */
export async function hearsUnsubscribes(cfg: ResolvedMailchimpConfig, origin: string, client: WebhookClient = mailchimp()): Promise<HearsUnsubscribes> {
  const url = unsubscribeWebhookUrl(cfg.audienceId, origin);
  if (!url) return "not_set_up";
  const hooks = await client.listWebhooks(cfg);
  if (!hooks.ok) return "unknown";
  return (hooks.data ?? []).some((h) => h.url === url && listens(h)) ? "on" : "off";
}

/** Ask Mailchimp to tell YouGrow. Asking twice adds nothing; one that listens to less is replaced. */
export async function hearUnsubscribes(cfg: ResolvedMailchimpConfig, origin: string, client: WebhookClient = mailchimp()): Promise<HearsUnsubscribes> {
  const url = unsubscribeWebhookUrl(cfg.audienceId, origin);
  if (!url) return "not_set_up";
  const hooks = await client.listWebhooks(cfg);
  if (!hooks.ok) return "unknown";
  const ours = (hooks.data ?? []).filter((h) => h.url === url);
  if (ours.some(listens)) return "on";
  for (const h of ours) await client.deleteWebhook(cfg, h.id);
  return (await client.addWebhook(cfg, url)).ok ? "on" : "off";
}

/** Whether an unsubscribe in the account this copy shares reaches this brand (the webhook route's own list). */
export function sharedUnsubscribesReach(tenantId: string): boolean {
  const ids = (process.env.MAILCHIMP_SHARED_AUDIENCE_TENANTS ?? "").split(",").map((s) => s.trim());
  return Boolean(process.env.MAILCHIMP_WEBHOOK_KEY) && ids.includes(tenantId);
}

/** Take YouGrow's webhook off an audience the brand no longer uses. Best effort. */
export async function stopHearingUnsubscribes(cfg: ResolvedMailchimpConfig, origin: string, client: WebhookClient = mailchimp()): Promise<void> {
  const url = unsubscribeWebhookUrl(cfg.audienceId, origin);
  if (!url) return;
  const hooks = await client.listWebhooks(cfg);
  for (const h of hooks.data ?? []) if (h.url === url) await client.deleteWebhook(cfg, h.id);
}
