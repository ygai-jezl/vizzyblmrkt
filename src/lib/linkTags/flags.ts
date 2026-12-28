/**
 * Tag the links in what I send (Work task 82): utm tags on the links to a brand's own pages in the
 * posts, newsletters and journey emails that go out, and Insights naming the post or email behind
 * each tag. The switch lets a brand choose it. Off = every link goes out as it was written, and
 * every screen is as it was.
 */
export function isLinkTagsEnabled(): boolean {
  return process.env.LINK_TAGS_ENABLED === "true";
}

/** Whether this brand's links are tagged: the switch, and the brand's own tick (off until an admin ticks it). */
export function linkTagsOn(tenant: { linkTags?: { on: boolean } } | null | undefined): boolean {
  return isLinkTagsEnabled() && tenant?.linkTags?.on === true;
}
