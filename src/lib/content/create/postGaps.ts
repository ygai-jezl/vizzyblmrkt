import { unfilledTokens } from "./fillTemplate";
import { withoutBlankLinks } from "@/lib/newsletter/blankLinks";
import type { PostGap } from "./postGapWords";

/**
 * A post, teaser or promo written before its hub has a web address. The writer may leave a {{token}}
 * where the link or the audience size goes, and filling it with nothing would post "Read it at ." So
 * the sentence goes instead, as it does in a newsletter issue, and the piece says what was left out.
 * Pure. The words are in postGapWords.ts, which the canvas loads on its own.
 */

const isAddress = (token: string) => token === "hub_url" || token === "HubUrl";

/**
 * The copy without the sentences it has no value for, and which kind of thing went. A post that stands
 * on its own (`own`) has no hub whose address could be set, so a link it lost is a detail like any other.
 */
export function withoutBlanks(drafted: string, values: Record<string, string>, own = false): { body: string; gaps: PostGap[] } {
  const missing = unfilledTokens(drafted, values);
  const { body, leftOut } = withoutBlankLinks(drafted, values);
  // Nothing went: the copy stays as it was written, to the letter, bar a heading's own blank.
  if (!leftOut) return { body: missing.length ? body : drafted, gaps: [] };
  if (own) return { body, gaps: ["post_detail_left_out"] };
  const gaps: PostGap[] = [];
  // With no token to blame, it was a link with nothing in it.
  if (!missing.length || missing.some(isAddress)) gaps.push("post_link_left_out");
  if (missing.some((t) => !isAddress(t))) gaps.push("post_detail_left_out");
  return { body, gaps };
}

/**
 * What the writer may leave to be filled in: only what this workflow knows. A post (`post`) whose hub
 * has no address yet is told so, so it plans an ending without the link instead of losing one. A hub
 * made from a template shares the prompt, and may link to other pages, so it isn't. A post that stands
 * on its own (`own`) isn't either: its link, when a person gave one, is the page the post is for.
 */
export function tokenRule(dynamic: { hubUrl?: string | null; subscriberCount?: number | null }, post: boolean, own = false): string {
  const known = [
    ...(dynamic.hubUrl ? [`{{hub_url}} (${own ? "the link this post is for" : "the hub's link"})`] : []),
    ...(dynamic.subscriberCount != null ? ["{{subscriber_count}} (audience size)"] : []),
  ];
  const tokens = known.length
    ? `You MAY use these literal tokens where they belong, left EXACTLY as written (they are substituted deterministically afterward): ${known.join(", ")}. Do not invent other {{tokens}}.`
    : "Leave no {{tokens}} in the copy.";
  const noAddress = "The hub has no web address yet, so write no link to it and no line that sends the reader to it (such as \"read it here\"), even when the brief asks for one. End on the point itself.";
  return dynamic.hubUrl || !post ? tokens : `${tokens} ${noAddress}`;
}
