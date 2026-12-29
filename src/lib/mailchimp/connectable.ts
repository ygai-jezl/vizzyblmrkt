import { isMailchimpConnectEnabled } from "./flags";
import { isMailchimpKeyBoxConfigured, isMailchimpKeySealingEnabled } from "./keyBox";
import type { MailchimpConfigError } from "./types";

/**
 * Whether a brand can connect its own Mailchimp account here: the row is on, and the key it takes
 * is kept sealed (MAILCHIMP_KEY_SEALED_ENABLED with its root secret). The screen promises that, so
 * without it nobody is asked for a key. Server only.
 */
export function isMailchimpConnectable(): boolean {
  return isMailchimpConnectEnabled() && isMailchimpKeySealingEnabled() && isMailchimpKeyBoxConfigured();
}

/**
 * The code kept when a newsletter can't send for want of Mailchimp (broadcastErrors.ts words it).
 * Where the brand can connect its own account the answer is to connect it, not to ask whoever runs
 * this copy.
 */
export function mailchimpConfigCode(reason: MailchimpConfigError): string {
  return `mailchimp_config:${reason === "shared_not_configured" && isMailchimpConnectable() ? "not_connected" : reason}`;
}
