import { STOPPED_AS_IT_WENT, STOPPED_WHEN_DUE } from "@/lib/brands/notSent";

/**
 * Why a broadcast or weekly newsletter couldn't send, in plain words, from the
 * code the delivery worker stores (`no_audience_segment_for_launch`,
 * `mailchimp_config:shared_not_configured`, …). Client-safe. `ideas`
 * (useWords().ideas) names a launch an idea; the help page quotes these, so
 * each is written out in both words.
 */
export function broadcastErrorText(code: string | null | undefined, audienceMode?: "launch" | "weekly" | "newsletter" | null, ideas = false): string {
  const c = code ?? "";
  // The brand's newsletter (Work task 57): who gets it is ticked in its Settings.
  if (c === "newsletter_no_lists") return "No sign-up lists are ticked in the newsletter's Settings, so nothing was sent. Tick at least one, then send again.";
  if (c === "newsletter_nobody") return "Nobody is on the sign-up lists ticked in the newsletter's Settings yet, so nothing was sent.";
  if (c === "newsletter_missing") return "This newsletter is gone or archived, so nothing was sent.";
  if (c.startsWith("newsletter_audience:")) return "Mailchimp didn't answer while YouGrow gathered who gets the newsletter, so nothing was sent. Try again in a few minutes.";
  if (c.startsWith("stop_catch_up:")) return "Mailchimp didn't answer while YouGrow brought unsubscribes up to date there, so nothing was sent. Try again in a few minutes.";
  if (c === "send_unconfirmed") {
    const what = "Mailchimp never told YouGrow whether this went out, and the account has changed since, so YouGrow won't send it again. Look for it in the campaigns of the Mailchimp account you used before.";
    // An issue goes once, so only the account it was in can settle it.
    return audienceMode === "newsletter"
      ? `${what} If it didn't go out, connect that account again and send it from there.`
      : `${what} If it didn't go out, copy the words into a new one and send that.`;
  }
  if (c === "no_audience_segment_for_launch") {
    if (audienceMode === "weekly") {
      return ideas
        ? "Nobody has joined this idea's weekly newsletter yet, so nothing was sent. People join when they reach the weekly newsletter step of its welcome journey."
        : "Nobody has joined this launch's weekly newsletter yet, so nothing was sent. People join when they reach the weekly newsletter step of its welcome journey.";
    }
    return ideas
      ? "Nobody from this idea is in your Mailchimp audience yet, so nothing was sent. People are added once they verify their email."
      : "Nobody from this launch is in your Mailchimp audience yet, so nothing was sent. People are added once they verify their email.";
  }
  if (c === "mailchimp_config:byo_required_not_configured") return "This brand needs its own Mailchimp account connected before it can send newsletters.";
  // Where a brand can connect its own account (mailchimpConfigCode in src/lib/mailchimp/connectable.ts).
  if (c === "mailchimp_config:not_connected") return "Mailchimp isn't connected, so newsletters can't send. An admin connects it in Settings › Connections.";
  if (c === "mailchimp_config:own_key_unreadable") return "This brand's Mailchimp key is saved but can't be unlocked on this YouGrow, so newsletters can't send. Whoever runs it needs to check the key that unlocks it, or save the Mailchimp key again.";
  if (c.startsWith("mailchimp_config:")) return "Mailchimp isn't set up on this YouGrow, so newsletters can't send. Whoever runs it needs to add it.";
  if (c === "launch_archived") return ideas ? "This idea is archived, so nothing was sent." : "This launch is archived, so nothing was sent.";
  if (c === STOPPED_WHEN_DUE) return "This brand was stopped when it was due, so it wasn't sent. Send or schedule it again if you still want it to go out.";
  if (c === STOPPED_AS_IT_WENT) return "This brand was stopped as it was being sent, so it may have gone out. Sending it again is safe: YouGrow asks Mailchimp first, and nobody gets it twice.";
  if (c === "must_be_future") return "Pick a future date and time.";
  if (c === "not_schedulable") return "That one is already sending or sent.";
  return "Couldn't send it. Please try again.";
}
