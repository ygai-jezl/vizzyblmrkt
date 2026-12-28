import { linkTagging, postTitle } from "@/lib/linkTags/load";
import type { LinkTagger } from "@/lib/linkTags/tag";
import { toLittleText } from "@/lib/social/linkedin/client";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { scheduledPostDedupeKey, type ScheduledPost } from "@/lib/types/scheduledPost";
import type { Tenant } from "@/lib/types/tenant";
import { LINKEDIN_MAX_CHARS } from "./preview/linkedin";
import { tweetLength, X_MAX_CHARS } from "./preview/x";

/**
 * A post's links, tagged as it leaves (LINK_TAGS_ENABLED and the brand's own tick; off = exactly
 * what goes out today). Only what is handed to LinkedIn or X changes. The queue keeps the post's
 * own words, which are what Vizzy learns from and what its results are kept with: a tag isn't an
 * edit a person made. A read that fails sends the post untagged and never holds it up.
 */

/** What to keep on the post: its tag's code, when at least one link got one. */
type LinkTagRecord = Pick<ScheduledPost, "linkTag">;

/**
 * An X thread, already split, so it breaks where it does without tags. X counts any link as 23
 * characters, so a tag never makes a part too long. Splitting cuts a run of text longer than a post
 * wherever it falls, so a thread with one can hold half a link, and goes out as it is.
 */
export async function tagThread(
  ctx: TenantContext,
  tenant: Tenant | null,
  post: ScheduledPost,
  thread: { copy: string; parts: string[] },
  db?: FirestoreLike,
): Promise<{ parts: string[]; record: LinkTagRecord }> {
  const { copy, parts } = thread;
  const tagger = await taggerFor(ctx, tenant, post, "x", parts, db);
  if (!tagger || [copy, ...parts].some(hasRunLongerThanAPost)) return { parts, record: {} };
  const tagged = parts.map((part) => tagger.text(part));
  return { parts: tagged, record: tagged.some((part, i) => part !== parts[i]) ? { linkTag: tagger.code } : {} };
}

/** A LinkedIn post, or its words as they are when the tags would take it past what LinkedIn accepts. */
export async function tagLinkedInPost(
  ctx: TenantContext,
  tenant: Tenant | null,
  post: ScheduledPost,
  text: string,
  db?: FirestoreLike,
): Promise<{ text: string; record: LinkTagRecord }> {
  const tagger = await taggerFor(ctx, tenant, post, "linkedin", [text], db);
  const tagged = tagger?.text(text) ?? text;
  // Counted as it is sent, with the marks LinkedIn's format needs, since its own count isn't written down.
  if (!tagger || tagged === text || toLittleText(tagged).length > LINKEDIN_MAX_CHARS) return { text, record: {} };
  return { text: tagged, record: { linkTag: tagger.code } };
}

function hasRunLongerThanAPost(text: string): boolean {
  return text.split(/\s+/).some((run) => tweetLength(run) > X_MAX_CHARS);
}

/**
 * The post's tagger, or null when nothing in it can be tagged. An auto plug comment carries its
 * post's code: the comment is part of the post, and its job holds the same three ids.
 */
async function taggerFor(
  ctx: TenantContext,
  tenant: Tenant | null,
  post: ScheduledPost,
  channel: "linkedin" | "x",
  written: string[],
  db?: FirestoreLike,
): Promise<LinkTagger | null> {
  const tagging = linkTagging(ctx, tenant, db);
  if (!tagging || !written.some((w) => /https:/i.test(w))) return null;
  const id = scheduledPostDedupeKey(post.workspaceId, post.contentPlanId, post.nodeId);
  return tagging.tagger({ kind: "post", channel, id, title: await postTitle(ctx, post, db) }, written);
}
