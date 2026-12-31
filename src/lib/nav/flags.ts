/**
 * Flags for the "Growth Path" admin navigation (nav v2). Pure + client-safe (no
 * server imports), so the sidebar (client) and pages/layouts (server) share them.
 * Each is off unless "true": listed "false" in apphosting.yaml and turned on per
 * deployment. Off = the admin behaves exactly as before.
 */

/** The new sidebar, header with breadcrumbs, Launches list, and old-route redirects. */
export function isNavV2Enabled(): boolean {
  return process.env.NEXT_PUBLIC_NAV_V2_ENABLED === "true";
}

/** The header's System / Light / Dark switch. It lives in the nav v2 header, so it needs that too. */
export function isThemeSwitchEnabled(): boolean {
  return isNavV2Enabled() && process.env.NEXT_PUBLIC_THEME_SWITCH_ENABLED === "true";
}

/**
 * Nav v2 phase 2, "always a next step": the Home growth path and real metrics,
 * the sidebar progress dots, one Review queue for every decision, the Ask Vizzy
 * panel (⌘J), ⌘K search, and the shell palette. Needs nav v2.
 */
export function isNavV2Phase2Enabled(): boolean {
  return isNavV2Enabled() && process.env.NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED === "true";
}

/**
 * Nav v2 phase 3, "one home per noun": Brand, Settings (General · Sending ·
 * Connections · Billing), Audience across sources, one Journeys list for both
 * engines, launch Emails, the Products setup checklist and environments, and
 * Content's Overview + Programme naming. Needs phase 2.
 */
export function isNavV2Phase3Enabled(): boolean {
  return isNavV2Phase2Enabled() && process.env.NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED === "true";
}

/**
 * Nav v2 phase 4, "close the loop": the launch Overview checklist, the new
 * breadcrumbs and ⌘K items, and the programme in view sent to Vizzy. Needs
 * phase 3. Insights, content authoring and invites each have their own flag too.
 */
export function isNavV2Phase4Enabled(): boolean {
  return isNavV2Phase3Enabled() && process.env.NEXT_PUBLIC_NAV_V2_PHASE4_ENABLED === "true";
}

/** The Insights hub (Overview · Launches · Email · Content · Journeys). Needs phase 4. Off = today's analytics page. */
export function isInsightsHubEnabled(): boolean {
  return isNavV2Phase4Enabled() && process.env.NEXT_PUBLIC_INSIGHTS_HUB_ENABLED === "true";
}

/**
 * Audience is called People in the words people read: the sidebar, ⌘K, the crumbs (also what
 * Vizzy is told about the page), page titles and help. Needs phase 3, and takes effect only
 * where the one People list is on too (AUDIENCE_ONE_VIEW_ENABLED, a server switch), which
 * isPeopleNameEnabled() in src/lib/audience/flags.ts checks. The nav key, routes, APIs and
 * data keep "audience"; only the words change.
 */
export function isNavPeopleEnabled(): boolean {
  return isNavV2Phase3Enabled() && process.env.NEXT_PUBLIC_NAV_PEOPLE_ENABLED === "true";
}

/**
 * Launches are called Ideas in the words people read: the sidebar, ⌘K, the crumbs (also what
 * Vizzy is told about the page), Home's Growth Path and the screens. Needs phase 3, and takes
 * effect only where ideas are on too (LAUNCH_IDEAS_ENABLED, a server switch), which
 * isIdeaWordsEnabled() in src/lib/ideas/flags.ts checks. Routes, APIs and data keep "launch"
 * and `campaigns`; only the words change.
 */
export function isNavIdeasEnabled(): boolean {
  return isNavV2Phase3Enabled() && process.env.NEXT_PUBLIC_NAV_IDEAS_ENABLED === "true";
}

/**
 * The Ask Vizzy panel can be made wider: drag its edge, split screen, then full screen (Work task
 * 38). A server switch: the admin layout reads it and passes it to the shell, so this is never
 * called in the browser. Off = the 380px panel as before.
 */
export function isVizzyPanelSizesEnabled(): boolean {
  return process.env.VIZZY_PANEL_SIZES_ENABLED === "true";
}

/**
 * The admin portal on a phone: under 768px the page gets the whole width, the sidebar opens over it
 * from a menu button, and Vizzy and How to open over it too. Needs nav v2. A server switch: the
 * admin layout reads it and passes it down, so this is never called in the browser. Off, and on a
 * wider window = as before.
 */
export function isPhoneLayoutEnabled(): boolean {
  return isNavV2Enabled() && process.env.PHONE_LAYOUT_ENABLED === "true";
}
