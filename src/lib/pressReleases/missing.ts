import { gapsIn } from "./links";
import type { Release } from "./types";
import { RELEASE_MISSING_WORDS as SAY } from "./words";

/**
 * What keeps a release from being approved: a part nobody has written, a quote nobody has agreed
 * to, and words still in square brackets. Worked out from the release alone, so the page, Vizzy and
 * the approval itself always say the same. Anything a person may decide for themselves is a check
 * instead (checks.ts), and never stops them. Pure and client-safe.
 */

export interface Missing {
  part: "headline" | "place" | "date" | "opening" | "about" | "block";
  /** The block it is about, by its id. */
  id?: string;
  /** Where in a quote, when it isn't its words. */
  in?: "person" | "role" | "agreed";
  say: string;
}

export function whatIsMissing(release: Release): Missing[] {
  const out: Missing[] = [];
  const needs = (part: Missing["part"], words: string, say: string) => (words ? gapsIn(words).forEach((gap) => out.push({ part, say: SAY.fill(gap) })) : void out.push({ part, say }));
  needs("headline", release.headline, SAY.headline);
  needs("place", release.place, SAY.place);
  needs("date", release.date, SAY.date);
  needs("opening", release.opening, SAY.opening);
  for (const block of release.blocks) {
    const about = (say: string, where?: Missing["in"]) => out.push({ part: "block", id: block.id, ...(where ? { in: where } : {}), say });
    const fill = (words: string, where?: Missing["in"]) => gapsIn(words).map((gap) => about(SAY.fill(gap), where)).length;
    if (block.kind === "words") fill(block.text);
    else if (!block.words) about(SAY.quote);
    else {
      const gaps = fill(block.words) + fill(block.person, "person") + fill(block.role, "role");
      if (!block.person) about(SAY.person, "person");
      // With a gap in it, there is nothing yet for anybody to agree to.
      else if (!gaps && !block.agreed) about(SAY.agreed(block.person), "agreed");
    }
  }
  gapsIn(release.about).forEach((gap) => out.push({ part: "about", say: SAY.fill(gap) }));
  return out;
}

/** Whether an admin may approve it as it stands. */
export const isReady = (release: Release): boolean => release.version > 0 && whatIsMissing(release).length === 0;
