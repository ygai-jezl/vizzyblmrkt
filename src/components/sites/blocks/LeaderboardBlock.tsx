import { BLOCK_LIMITS, type LeaderboardBlock as Leaderboard } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";
import type { LeaderboardRow } from "./types";

const F = SITE_EDITOR_WORDS.fields;

/**
 * The idea's own leaderboard: a heading, a line, then its rows as today's sign-up page shows them
 * (its length, a first name and an initial, and each person's referrals). The rows are read when
 * the page is drawn; the page leaves the block out while nobody has referred anyone.
 */
export function LeaderboardBlock({ block, rows, edit }: { block: Leaderboard; rows: LeaderboardRow[]; edit?: BlockEdit }) {
  const heading = block.heading || edit;
  return (
    <section className="ygp-board" aria-labelledby={heading ? "ygp-board" : undefined}>
      {heading ? (
        <h2 id="ygp-board" className="ygp-h2">
          {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.sectionHeading, max: BLOCK_LIMITS.shortHeading, multiline: false })}
        </h2>
      ) : null}
      {block.line || edit ? <p className="ygp-sub">{fieldOf(edit, { blockId: block.id, path: "line", value: block.line, label: F.sectionLine, max: BLOCK_LIMITS.shortLine, multiline: true })}</p> : null}
      {rows.length > 0 ? (
        <ol className="ygp-board-list">
          {rows.map((row) => (
            <li key={row.rank}>
              <span>
                <span className="ygp-rank">#{row.rank}</span> {row.name}
              </span>
              <span className="ygp-rank">{row.referrals}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
