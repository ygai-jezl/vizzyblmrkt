/**
 * What the box on Insights › Overview says (LINK_TAGS_ENABLED). The help pages quote these, so the
 * two never drift apart. Client safe: words only.
 */
export const LINK_TAGS_WORDS = {
  toggle: "Tag the links in what I send, so I can see what came from it",
  what: "A tag names the email or post a link is in, never the person who clicked. It only goes on links to your own pages, and a link that has a tag keeps it.",
  member: "Only an admin can change this.",
  failed: "Couldn't save. Try again.",
  /** The brand's record couldn't be read, so the box can't say whether it is ticked. */
  unread: "We couldn't read this setting just now. Reload the page to see it.",
  /** Where a name goes, when what a tag names is gone, and when it couldn't be looked up. */
  gone: "A post or email that has since been deleted",
  unnamed: "A post or email whose name we couldn't read just now",
} as const;
