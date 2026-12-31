/**
 * Every word the admin portal adds on a phone (PHONE_LAYOUT_ENABLED), so the help page names the
 * buttons exactly as the screen does.
 */
export const PHONE_WORDS = {
  /** The header's button at the top left: the sidebar opens over the page. */
  menu: "Menu",
  /** The button at the menu's top right. */
  closeMenu: "Close menu",
  /** The header's button at the top right: Vizzy opens over the page. The sidebar calls it the same. */
  vizzy: "Ask Vizzy",
  /** Beside the theme switch, which moves from the header into the menu. */
  theme: "Theme",
  /** What finds every section, where a wider window names its keys. */
  search: "Search",
} as const;
