import type { NewsletterSectionKind } from "@/lib/types/workspace";
import type { NewsletterSettingsView } from "./settings";
import { issueHead, plainLine } from "./head";
import { DEFAULT_WHATS_NEW_HEADING } from "./settings";
import { ISSUE_GAP_WORDS, SECTION_WORDS } from "./words";

/**
 * What an issue holds and what was left out of it (Work task 57). Writing an issue records a code on
 * its hub's warnings for each section with nothing to put in, so the canvas, This week and Vizzy
 * all say the same, in plain words, instead of listing a section readers won't see. Pure +
 * client-safe.
 */

export type IssueGap = keyof typeof ISSUE_GAP_WORDS;

const isGap = (code: string): code is IssueGap => Object.prototype.hasOwnProperty.call(ISSUE_GAP_WORDS, code);

const headingOf = (line: string) => /^##\s+(.+?)\s*$/.exec(line.trim())?.[1]?.trim().toLowerCase() ?? null;

/** Whether the body has a section with this heading, as writing an issue makes them ("## From the blog"). */
export function hasSection(body: string, heading: string): boolean {
  const want = plainLine(heading).toLowerCase();
  return !!want && body.split("\n").some((l) => headingOf(l) === want);
}

/**
 * Whether there are words between the headline and the first section: the opening, once a person has
 * written it. It may start with a "##" of its own, told apart from a section's only when the caller
 * knows what this newsletter calls What's new.
 */
function hasOpening(body: string, whatsNewHeading?: string): boolean {
  const { rest } = issueHead(body);
  if (!rest) return false;
  const first = headingOf(rest.split("\n")[0]!);
  if (first === null) return true;
  if (whatsNewHeading === undefined) return false;
  return ![whatsNewHeading, DEFAULT_WHATS_NEW_HEADING, SECTION_WORDS.from_blog.label].some((h) => plainLine(h).toLowerCase() === first);
}

/** The hub's gaps still open: the one about a blank opening goes once a person has written it. */
export function openGaps(hub: { body: string; warnings: readonly string[] }, whatsNewHeading?: string): IssueGap[] {
  return hub.warnings.filter(isGap).filter((g) => g !== "opening_no_clippings" || !hasOpening(hub.body, whatsNewHeading));
}

/** A node's warnings as the canvas shows them: an issue's in plain words, any other code as it is. */
export function warningTexts(node: { body: string; warnings: readonly string[] }): string[] {
  const open = new Set<string>(openGaps(node));
  return node.warnings.filter((w) => !isGap(w) || open.has(w)).map((w) => (isGap(w) ? ISSUE_GAP_WORDS[w] : w));
}

/** The same for the small card on the canvas: only what happened, with the rest in the panel beside it. */
export function shortWarnings(node: { body: string; warnings: readonly string[] }): string {
  return warningTexts(node).map((w) => w.split(/[:.]/)[0]!).join(", ");
}

/** The sections a written issue really holds, in Settings' order, read from its words. */
export function sectionsIn(hub: { body: string; warnings: readonly string[] }, settings: Pick<NewsletterSettingsView, "sections" | "whatsNew">): NewsletterSectionKind[] {
  const heading = settings.whatsNew.heading;
  const noOpening = hub.warnings.some((w) => w.startsWith("opening_")) && !hasOpening(hub.body, heading);
  const has: Record<NewsletterSectionKind, boolean> = {
    opening: !!hub.body.trim() && !noOpening,
    // A heading changed in Settings after the issue was written still counts under the one it shipped with.
    whats_new: hasSection(hub.body, heading) || hasSection(hub.body, DEFAULT_WHATS_NEW_HEADING),
    from_blog: hasSection(hub.body, SECTION_WORDS.from_blog.label),
  };
  return settings.sections.map((s) => s.kind).filter((k) => has[k]);
}
