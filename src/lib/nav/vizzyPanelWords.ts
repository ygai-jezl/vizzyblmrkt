/**
 * Every word the Ask Vizzy panel's sizes use (VIZZY_PANEL_SIZES_ENABLED, Work task 38), so the help
 * page quotes the buttons exactly as the panel shows them.
 */
export const VIZZY_PANEL_WORDS = {
  /** The side panel's button: the page and Vizzy half each. */
  split: "Split screen",
  /** In split screen: Vizzy takes the space beside the sidebar. */
  full: "Full screen",
  /** In split screen: back to the side panel. */
  side: "Side panel",
  /** In full screen: back to split screen. */
  exitFull: "Exit full screen",
  /** The panel's left edge, a control people drag or use with the keys. */
  edge: "Resize Vizzy",
  /** The edge's hint. */
  edgeHint: "Drag to resize. Double click for split screen.",
  /** While dragging past the widest side panel. */
  letGo: "Let go for full screen",
} as const;
