import { PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";
import { CREATE_WORDS } from "./words";

/**
 * What Create offers for a hub once the brand has one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED,
 * Work task 57). Other programmes write a blog or an eBook and point to the newsletter for an
 * issue; the newsletter itself takes its sections from its Settings, so the "What's new from"
 * picker goes everywhere. With the switch off (no view) Create is as it was.
 * Pure + client-safe.
 */

/** Where the brand's newsletter is, from the page; null with the switch off. */
export interface CreateNewsletterView {
  /** This programme is the brand's newsletter. */
  here: boolean;
  /** The brand's newsletter, when it has one. */
  newsletter: { id: string; name: string } | null;
}

/** One piece with no hub-and-spoke around it: "linkedin" is a LinkedIn post (CAROUSELS_ENABLED), "press_release" a press release (PRESS_RELEASES_ENABLED). */
export type HubChoice = "newsletter" | "blog" | "linkedin" | typeof PRESS_RELEASE_CHANNEL;

export interface CreateHubs {
  /** The hub channels to offer, in order. */
  hubs: HubChoice[];
  /** The hub ticked at the start. */
  defaultHub: HubChoice;
  /** The "What's new from" picker under a newsletter hub (only with the switch off). */
  whatsNewPick: boolean;
  /** A line under the hub choice, with a link. */
  note: { text: string; link: { label: string; href: string } } | null;
}

/** The newsletter's This week page. */
export const weeklyHref = (id: string) => `/admin/workspace/${encodeURIComponent(id)}/weekly`;
const settingsHref = (id: string) => `/admin/workspace/${encodeURIComponent(id)}/settings`;

/**
 * The hubs Create offers. `startOnBlog`: the wizard was opened for an article. `ownPosts`: the brand
 * may make a LinkedIn post that stands on its own, so it joins them. `releases`: it may write press
 * releases, so they come last.
 */
export function createHubs(view: CreateNewsletterView | null, startOnBlog: boolean, ownPosts = false, releases = false): CreateHubs {
  const own: HubChoice[] = [...(ownPosts ? (["linkedin"] as const) : []), ...(releases ? [PRESS_RELEASE_CHANNEL] : [])];
  const both: HubChoice[] = ["newsletter", "blog", ...own];
  if (!view) return { hubs: both, defaultHub: startOnBlog ? "blog" : "newsletter", whatsNewPick: true, note: null };
  if (view.here && view.newsletter) {
    return {
      hubs: both,
      defaultHub: startOnBlog ? "blog" : "newsletter",
      whatsNewPick: false,
      note: { text: CREATE_WORDS.fromSettings, link: { label: CREATE_WORDS.settings, href: settingsHref(view.newsletter.id) } },
    };
  }
  return {
    hubs: ["blog", ...own],
    defaultHub: "blog",
    whatsNewPick: false,
    note: view.newsletter
      ? { text: CREATE_WORDS.elsewhere(view.newsletter.name), link: { label: CREATE_WORDS.openThisWeek, href: weeklyHref(view.newsletter.id) } }
      : { text: CREATE_WORDS.noNewsletter, link: { label: CREATE_WORDS.goToContent, href: "/admin/workspace" } },
  };
}
