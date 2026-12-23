import { LAUNCH_WORDS } from "./words";

/**
 * What a launch's End step and Settings say about the newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED,
 * Work task 57). The End step still puts people on the launch's own weekly list; the brand's
 * newsletter sends to that list once a person ticks it in the newsletter's Settings, which is where
 * the consent line is. With the switch off (no view) the words are as they were.
 * Pure + client-safe.
 */

/** The brand's newsletter as a launch sees it; null with the switch off. */
export interface LaunchNewsletterView {
  /** The brand's newsletter, with whether it sends to this launch's list; null while it has none. */
  newsletter: { id: string; name: string; listed: boolean } | null;
}

export interface LaunchEnd {
  /** The End step's tick box. */
  addTo: string;
  /** The older editor's hand-off name and button. */
  handoff: string;
  subscribe: string;
  /** The launch's own What's new picker (only with the switch off: the newsletter's Settings choose now). */
  whatsNew: boolean;
  /** A line under the tick box, with a link. */
  note: { text: string; link: { label: string; href: string } } | null;
}

const weeklyHref = (id: string) => `/admin/workspace/${encodeURIComponent(id)}/weekly`;
const settingsHref = (id: string) => `/admin/workspace/${encodeURIComponent(id)}/settings`;

export function launchEnd(view: LaunchNewsletterView | null | undefined): LaunchEnd {
  const old = { addTo: LAUNCH_WORDS.addToWeekly, handoff: LAUNCH_WORDS.weekly, subscribe: LAUNCH_WORDS.subscribeToWeekly };
  if (!view) return { ...old, whatsNew: true, note: null };
  const nl = view.newsletter;
  if (!nl) return { ...old, whatsNew: false, note: { text: LAUNCH_WORDS.noNewsletter, link: { label: LAUNCH_WORDS.goToContent, href: "/admin/workspace" } } };
  return {
    addTo: LAUNCH_WORDS.addTo(nl.name),
    handoff: nl.name,
    subscribe: LAUNCH_WORDS.subscribeTo(nl.name),
    whatsNew: false,
    note: nl.listed
      ? { text: LAUNCH_WORDS.listed(nl.name), link: { label: LAUNCH_WORDS.openThisWeek, href: weeklyHref(nl.id) } }
      : { text: LAUNCH_WORDS.notListed(nl.name), link: { label: LAUNCH_WORDS.settings, href: settingsHref(nl.id) } },
  };
}

/**
 * The newsletter's row on a launch's Emails tab while the switch is on. `sent`: the sends line, or
 * null when nothing has gone to this list yet.
 */
export function launchNewsletterRow(view: LaunchNewsletterView, sent: string | null): { title: string; line: string; action: { label: string; href: string } } {
  const nl = view.newsletter;
  if (!nl) return { title: LAUNCH_WORDS.weekly, line: LAUNCH_WORDS.noNewsletter, action: { label: LAUNCH_WORDS.goToContent, href: "/admin/workspace" } };
  if (!nl.listed) return { title: nl.name, line: LAUNCH_WORDS.notListed(nl.name), action: { label: LAUNCH_WORDS.settings, href: settingsHref(nl.id) } };
  return { title: nl.name, line: sent ?? LAUNCH_WORDS.listed(nl.name), action: { label: LAUNCH_WORDS.openThisWeek, href: weeklyHref(nl.id) } };
}

/** The line where the launch's Settings showed its What's new picker; null with the switch off. */
export function launchWhatsNewMoved(view: LaunchNewsletterView | null | undefined): LaunchEnd["note"] {
  if (!view) return null;
  const nl = view.newsletter;
  if (!nl) return { text: LAUNCH_WORDS.noNewsletter, link: { label: LAUNCH_WORDS.goToContent, href: "/admin/workspace" } };
  return { text: LAUNCH_WORDS.whatsNewMoved(nl.name), link: { label: LAUNCH_WORDS.settings, href: settingsHref(nl.id) } };
}
