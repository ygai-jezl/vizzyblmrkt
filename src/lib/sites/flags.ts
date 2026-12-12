/**
 * The waitlist on any page (Work task 18, website builder slice 1): the parts a brand puts on a
 * page it hosts, the page keys that let that page talk to YouGrow, and test sign-ups from a
 * person's own computer. Each switch is off unless it is exactly "true", and off means the app
 * behaves as it did before.
 */

/** `/sites.js` (the waitlist parts) and the public form settings read. Off: both answer 404. */
export function isSitesComponentsEnabled(): boolean {
  return process.env.SITES_COMPONENTS_ENABLED === "true";
}

/**
 * Page keys, made per launch on the Page & widget tab, and the sign-up, status and leaderboard
 * routes answering pages on a brand's verified domains. Off: those routes answer as they always
 * have and no page key is made or read.
 */
export function isSitesPageKeysEnabled(): boolean {
  return process.env.SITES_PAGE_KEYS_ENABLED === "true";
}

/**
 * Test sign-ups from `localhost` or `127.0.0.1`, or from a part with the `test` attribute, kept in
 * their own store and deleted after a day (needs SITES_PAGE_KEYS_ENABLED, since a test still
 * names its launch with a page key). Off: a page on `localhost` is refused like any page on a
 * domain the brand hasn't verified.
 */
export function isSitesTestSignupsEnabled(): boolean {
  return process.env.SITES_TEST_SIGNUPS_ENABLED === "true" && isSitesPageKeysEnabled();
}

/** The Put it on any page section on the Page & widget tab: the parts and page keys both on. */
export function isSitesPanelEnabled(): boolean {
  return isSitesComponentsEnabled() && isSitesPageKeysEnabled();
}
