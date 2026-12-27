import { isWorkKeysEnabled } from "@/lib/work/flags";

/**
 * The waitlist on any page (Work task 18, website builder slice 1): the parts a brand puts on a
 * page it hosts, the page keys that let that page talk to YouGrow, and test sign-ups from a
 * person's own computer. Then page visits and the sign-up rate (Work task 20, slice 2), and the
 * brand's look (Work task 21, slice 3), and building a page in a person's own AI editor (Work task
 * 22, slice 4), a page for any idea made from blocks (Work task 23, slice 5), and Vizzy writing that
 * page (Work task 24, slice 6). Each switch is off
 * unless it is exactly "true", and off means the app behaves as it did before.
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

/**
 * Visits with their page and source: the hosted waitlist page sends its visit, the parts send
 * theirs through `POST /api/sites/visit` (which also needs SITES_PAGE_KEYS_ENABLED), and each
 * counted visit keeps its page and source in the day counts and in BigQuery. Off: visits count as
 * they did before, from the embed alone.
 */
export function isSitesVisitsEnabled(): boolean {
  return process.env.SITES_VISITS_ENABLED === "true";
}

/**
 * The Page card on an idea's Overview, Your pages with Connect a page and its daily check, and
 * Vizzy's page results. Off: no card, no section, no check and no tool answer.
 */
export function isSitesPagesEnabled(): boolean {
  return process.env.SITES_PAGES_ENABLED === "true";
}

/**
 * The brand's look (Brand › Look): six looks drawn in the brand's colour and fonts, the public
 * look.css and look.tokens.json links, the waitlist parts taking the look's button colours, and
 * Vizzy's get_look. Picking a deck look there also sets where new decks start. Off: no Look page,
 * the links answer 404, the parts draw as before and decks read only their own default.
 */
export function isSitesLooksEnabled(): boolean {
  return process.env.SITES_LOOKS_ENABLED === "true";
}

/**
 * YouGrow's tools for a person's own AI editor: the Sites server at `/api/mcp/sites`, the Sites
 * tick on Work keys and the Antigravity app (needs Work keys on, since the tools take a person's
 * Work key). Off: the server answers 404 and keys are made and read exactly as before.
 */
export function isSitesMcpEnabled(): boolean {
  return process.env.SITES_MCP_ENABLED === "true" && isWorkKeysEnabled();
}

/**
 * The Build in Antigravity sheet on an idea's Page & widget tab and its help page (needs
 * SITES_MCP_ENABLED, so the tools can be on before the sheet tells people about them). Off: no
 * button, no sheet, no help page.
 */
export function isSitesEditorDoorEnabled(): boolean {
  return process.env.SITES_EDITOR_DOOR_ENABLED === "true" && isSitesMcpEnabled();
}

/**
 * Build in your editor (Work task 26, website builder 8): the sheet sets up Claude Code, Grok Build
 * (Cursor) and VS Code as well as Antigravity, Work keys gains the VS Code app, each editor's lines
 * add the YouGrow plugin and the servers the key opens, and the help page Build in your editor
 * replaces Build in Antigravity (needs SITES_EDITOR_DOOR_ENABLED). Off: the sheet, the keys page's
 * lines and the help are exactly as before, and no VS Code key is made.
 */
export function isSitesMoreEditorsEnabled(): boolean {
  return process.env.SITES_MORE_EDITORS_ENABLED === "true" && isSitesEditorDoorEnabled();
}

/**
 * Block pages at an idea's own address (`/waitlist/<idea>`): once a page is published, the address
 * draws its live version in its look, following the idea's status (needs SITES_PAGES_ENABLED and
 * SITES_LOOKS_ENABLED). Off: the address shows today's sign-up page, published versions or not.
 */
export function isSitesBlocksEnabled(): boolean {
  return process.env.SITES_BLOCKS_ENABLED === "true" && isSitesPagesEnabled() && isSitesLooksEnabled();
}

/**
 * Drafts, the checks, Publish, Versions and Restore, the team only preview, Report this page,
 * Page reports for the people who run the copy and take downs (needs SITES_BLOCKS_ENABLED). Off:
 * none of these routes answer, no report link shows and nothing is taken down.
 */
export function isSitesPublishEnabled(): boolean {
  return process.env.SITES_PUBLISH_ENABLED === "true" && isSitesBlocksEnabled();
}

/**
 * Make a page, the page card on an idea's Page & widget tab, the page view and its help page
 * (needs SITES_PUBLISH_ENABLED). Off: no card, no page view and no help page.
 */
export function isSitesEditorEnabled(): boolean {
  return process.env.SITES_EDITOR_ENABLED === "true" && isSitesPublishEnabled();
}

/**
 * The full page editor (Work task 25, slice 7): blocks in any order, the five new blocks (Problem,
 * How it works, Benefits, Leaderboard, Status check) from Add a block, moving, hiding and removing
 * any block but Hero, Waitlist and Footer, and the Tablet size (needs SITES_EDITOR_ENABLED). Off:
 * the editor works as slices 5 and 6 left it; a page saved while it was on still draws its blocks
 * in its order and its words can still be changed.
 */
export function isSitesFullEditorEnabled(): boolean {
  return process.env.SITES_FULL_EDITOR_ENABLED === "true" && isSitesEditorEnabled();
}

/**
 * One design for the form (Work task 25, page and widget piece 2): once an idea's page is live, its
 * Full, Mini and Docked embeds and their Check your status take the colours the Waitlist block has
 * on the page, unless the idea uses its own colours, and Embed & Design says where the colours come
 * from and offers own colours (needs SITES_BLOCKS_ENABLED, since only then does the idea's address
 * draw its page). Off: embeds use the Branding colours, as before.
 */
export function isSitesFormFollowsPageEnabled(): boolean {
  return process.env.SITES_FORM_FOLLOWS_PAGE_ENABLED === "true" && isSitesBlocksEnabled();
}

/**
 * The page canvas (Work task 25, page and widget piece 4): an idea's page at full size in the main
 * pane, beside the Vizzy panel, from Open canvas on the page and on Vizzy's page cards. It zooms,
 * switches sizes and looks, says when the draft saved, publishes, points Vizzy at a block, and shows
 * Vizzy's changes as they land; Edit by hand opens the editor (needs SITES_EDITOR_ENABLED). Off:
 * nothing opens it, and its address is not found.
 */
export function isSitesCanvasEnabled(): boolean {
  return process.env.SITES_CANVAS_ENABLED === "true" && isSitesEditorEnabled();
}

/**
 * A page address proven by a tag (Work task 34, Base44): on the Page & widget tab a brand adds an
 * address it can't add DNS records to, such as an app on a builder's own domain, and proves it
 * with a meta tag on that address's home page. Pages there then take sign-ups and visits like a
 * verified domain, and a weekly check drops the address once its tag has gone (needs
 * SITES_PAGE_KEYS_ENABLED, since those pages still name their launch with a page key). Off: no
 * Add a page address, and a proven address is refused like any address the brand hasn't verified.
 */
export function isSitesTagVerifyEnabled(): boolean {
  return process.env.SITES_TAG_VERIFY_ENABLED === "true" && isSitesPageKeysEnabled();
}

/**
 * Host the pages people build in their own editor (Work task 28, website builder 10): the editor
 * saves a draft with save_page_draft, check_page runs the checks, and Page from your editor on the
 * Page & widget tab shows both (needs SITES_PUBLISH_ENABLED, SITES_COMPONENTS_ENABLED,
 * SITES_PAGE_KEYS_ENABLED and SITES_MCP_ENABLED, and a private bucket for drafts in each region).
 * Each brand also needs the plan feature `site_hosting`, checked live. Off: neither tool is offered,
 * no upload is taken and no card shows.
 */
export function isSitesHostingEnabled(): boolean {
  return process.env.SITES_HOSTING_ENABLED === "true" && isSitesPublishEnabled() && isSitesPanelEnabled() && isSitesMcpEnabled();
}

/**
 * Vizzy writes an idea's page (Work task 24, slice 6): the plan card in the chat, Vizzy's page
 * tools, Ask Vizzy to write it on the page card, and the Vizzy part of the page's help (needs
 * SITES_EDITOR_ENABLED). Each brand also needs the plan feature `site_build`, checked live. Off:
 * no Vizzy button, Vizzy's page tools answer that pages aren't switched on, and Make a page works
 * as before.
 */
export function isVizzySitesEnabled(): boolean {
  return process.env.VIZZY_SITES_ENABLED === "true" && isSitesEditorEnabled();
}
