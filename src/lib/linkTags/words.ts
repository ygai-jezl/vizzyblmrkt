/**
 * What the box on Insights › Overview says (LINK_TAGS_ENABLED). The help pages quote these, so the
 * two never drift apart. Client safe: words only.
 */
export const LINK_TAGS_WORDS = {
  toggle: "Tag the links in what I send, so I can see what came from it",
  what: "A tag says which email or post a link is in, never who clicked it. It holds the email's subject, or the name of the draft or journey, and anyone with the link can read it. It only goes on links to your own pages, and a link that has a tag keeps it.",
  member: "Only an admin can change this.",
  failed: "Couldn't save. Try again.",
  /** The brand's record couldn't be read, so the box can't say whether it is ticked. */
  unread: "We couldn't read this setting just now. Reload the page to see it.",
  /** Where a name goes: when nothing here carries that tag (it was deleted, or someone typed the tag), and when we couldn't look. */
  noMatch: "A tagged link that matches no post or email here",
  unnamed: "A tagged link whose name we couldn't read just now",
} as const;
