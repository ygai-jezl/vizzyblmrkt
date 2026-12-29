import type { MailchimpCheck, MailchimpConnectionView } from "./connection";
import type { HearsUnsubscribes } from "./unsubscribes";

/**
 * Words for the Mailchimp row on Settings › Connections (MAILCHIMP_CONNECT_ENABLED), shared by the
 * row and its help page so the two never drift. The steps use Mailchimp's own names for its menus.
 * Pure + client-safe (the imports are types only).
 */

const people = (n: number): string => `${n.toLocaleString("en-GB")} ${n === 1 ? "person" : "people"}`;

export const MAILCHIMP_WORDS = {
  name: "Mailchimp",
  /** On the panel, after what the other accounts are for. */
  intro: "Connect Mailchimp to send your newsletters from your own account.",
  loading: "Loading…",
  loadFailed: "The Mailchimp connection didn't load. Reload the page to try again.",
  notSetUp: "Not set up on this YouGrow yet. Whoever runs it needs to turn on encryption for Mailchimp keys first.",
  notConnected: "Not connected. Newsletters can't send until it is.",
  shared: "Not connected. Your newsletters send from the Mailchimp account this YouGrow shares.",
  connected(audience: { name: string; people: number }): string {
    return `Connected to ${audience.name}, ${people(audience.people)}.`;
  },
  hears: "Mailchimp tells YouGrow about new unsubscribes.",
  connect: "Connect",
  change: "Change",
  disconnect: "Disconnect",
  tryAgain: "Try again",
  cancel: "Cancel",
  /** Mailchimp's own words for its screens (mailchimp.com/help/about-api-keys). */
  keySteps: [
    "In Mailchimp, press your profile icon, then Profile.",
    "Open Extras, then API keys.",
    "Press Create A Key, name it YouGrow, then press Generate Key.",
    "Copy the key, then paste it into the Mailchimp API key box in YouGrow. Mailchimp shows it only once.",
  ],
  keyLabel: "Mailchimp API key",
  keyKept: "Leave this empty to keep the key you have and only change the audience.",
  keySafe: "It's stored encrypted, and YouGrow never shows it again.",
  find: "Find audiences",
  finding: "Looking",
  pickLabel: "Audience",
  pick: "Pick an audience",
  /** The audience in use, when the key can't see it. */
  notSeen: "This key can't see the audience you use now. Pick another, or paste a key from the same Mailchimp account.",
  pickHelp: "Your newsletters go to people in this audience.",
  option(audience: { name: string; people: number }): string {
    return `${audience.name} (${people(audience.people)})`;
  },
  noAudiences: "That Mailchimp account has no audience yet. Make one in Mailchimp, then press Find audiences again.",
  whoJoins:
    "From now on, YouGrow adds people to your audience as they join a waitlist or reach a weekly newsletter step. People who did that earlier aren't added.",
  /** Under the list, when they pick another audience than the one in use. */
  leaves: "Unsubscribes from newsletters you already sent go to your old audience, and YouGrow won't hear about those.",
  save: "Use this audience",
  saving: "Connecting",
  disconnecting: "Disconnecting",
  confirmDisconnect(shared: boolean): string {
    return shared
      ? "Disconnect Mailchimp? Newsletters, scheduled ones too, will send from the Mailchimp account this YouGrow shares. Nobody is removed from your audience, but YouGrow won't hear about unsubscribes from newsletters you already sent."
      : "Disconnect Mailchimp? Newsletters, scheduled ones too, won't send until you connect it again. Nobody is removed from your audience, but YouGrow won't hear about unsubscribes from newsletters you already sent.";
  },
} as const;

/** What's wrong with a connected account. */
export const MAILCHIMP_CHECK_WORDS: Record<Exclude<MailchimpCheck, "ok">, string> = {
  key_refused: "Mailchimp no longer accepts your key, so newsletters can't send. Keys stop after a year.",
  audience_gone: "Your audience is no longer in that Mailchimp account, so newsletters can't send.",
  key_locked: "The saved key can't be opened, so newsletters can't send.",
  unreadable: "Mailchimp didn't answer, so YouGrow can't say if it still works. Reload the page in a minute.",
};

/** What fixes it on the row: a sentence an admin can do, and anyone else can pass on. */
export const MAILCHIMP_FIX_WORDS: Record<Exclude<MailchimpCheck, "ok" | "unreadable">, string> = {
  key_refused: "An admin presses Change and pastes a new one.",
  audience_gone: "An admin presses Change and picks another.",
  key_locked: "An admin presses Change and pastes it again.",
};

/** What fixes it when this copy can't keep a new key safe, so the row has no Change. */
export const MAILCHIMP_FIX_BY_RUNNER = "Whoever runs this YouGrow needs to check its encryption for Mailchimp keys first.";

/** Whether unsubscribes reach YouGrow, when they don't. */
export const MAILCHIMP_UNSUBSCRIBE_WORDS: Record<Exclude<HearsUnsubscribes, "on">, string> = {
  off: "Mailchimp isn't telling YouGrow about unsubscribes. Someone who unsubscribes stops getting newsletters, but YouGrow's other emails could still reach them.",
  not_set_up:
    "This YouGrow can't hear about Mailchimp unsubscribes yet. Someone who unsubscribes stops getting newsletters, but YouGrow's other emails could still reach them. Whoever runs this YouGrow can set that up.",
  unknown: "Mailchimp didn't say if it tells YouGrow about unsubscribes. Reload the page in a minute.",
};

export type MailchimpTone = "ok" | "plain" | "warn";

/** The row's lines, in order: is it connected, then anything to fix. */
export function mailchimpLines(v: MailchimpConnectionView): Array<{ text: string; tone: MailchimpTone }> {
  if (!v.connected) {
    if (!v.configured) return [{ text: MAILCHIMP_WORDS.notSetUp, tone: "plain" }];
    if (!v.shared) return [{ text: MAILCHIMP_WORDS.notConnected, tone: "plain" }];
    const reach: Array<{ text: string; tone: MailchimpTone }> = v.unsubscribes === "not_set_up" ? [{ text: MAILCHIMP_UNSUBSCRIBE_WORDS.not_set_up, tone: "warn" }] : [];
    return [{ text: MAILCHIMP_WORDS.shared, tone: "plain" }, ...reach];
  }
  if (v.check !== "ok" || !v.audience) {
    const check = v.check && v.check !== "ok" ? v.check : "unreadable";
    const fix = check === "unreadable" ? "" : ` ${v.configured ? MAILCHIMP_FIX_WORDS[check] : MAILCHIMP_FIX_BY_RUNNER}`;
    return [{ text: `${MAILCHIMP_CHECK_WORDS[check]}${fix}`, tone: "warn" }];
  }
  const lines: Array<{ text: string; tone: MailchimpTone }> = [{ text: MAILCHIMP_WORDS.connected(v.audience), tone: "ok" }];
  if (v.unsubscribes === "on") lines.push({ text: MAILCHIMP_WORDS.hears, tone: "plain" });
  else if (v.unsubscribes) lines.push({ text: MAILCHIMP_UNSUBSCRIBE_WORDS[v.unsubscribes], tone: "warn" });
  return lines;
}

const ERRORS: Record<string, string> = {
  not_a_key: "That doesn't look like a Mailchimp API key. A key ends in a dash and a data centre, such as us21.",
  invalid_server_prefix: "That doesn't look like a Mailchimp API key. A key ends in a dash and a data centre, such as us21.",
  key_refused: "Mailchimp didn't accept that key. Check it's the whole key and that it's still on in Mailchimp.",
  own_key_required: "Paste a Mailchimp API key first.",
  audience_not_yours: "That key can't read that audience. Press Find audiences again and pick one from the list.",
  audience_in_use: "Another brand on this YouGrow already uses that audience. Pick a different one, or make one for this brand in Mailchimp.",
  audience_reserved: "That audience belongs to this YouGrow's shared account. Pick a different one, or make one for this brand in Mailchimp.",
  settings_changed: "Someone else changed this connection while you were. Reload the page to see it, then try again.",
  /** No reply from YouGrow itself, so nobody knows whether it was saved. */
  no_reply: "YouGrow didn't answer, so this may or may not have worked. Reload the page to see.",
  mailchimp_unreachable: "Mailchimp didn't answer. Nothing was saved. Try again in a minute.",
  mailchimp_key_sealing_unconfigured: MAILCHIMP_WORDS.notSetUp,
  mailchimp_connect_disabled: "Connecting Mailchimp is off on this YouGrow.",
  forbidden: "Only admins can connect or disconnect accounts.",
  unauthorized: "You've been signed out. Sign in again, then try once more.",
};

/** What a refused step means, in plain words. */
export function mailchimpConnectError(code: string | null | undefined): string {
  return (code && Object.hasOwn(ERRORS, code) ? ERRORS[code] : null) ?? "That didn't work. Try again in a minute.";
}
