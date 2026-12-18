"use client";

import { HIDEABLE_BLOCKS, type HideableKind, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W } from "@/lib/sites/words";

/** The blocks Add a block offers: every one a page can have that this page doesn't, in the build's order. */
export function addableKinds(draft: PageDraft): HideableKind[] {
  const on = new Set<string>(draft.blocks.map((b) => b.kind));
  return (HIDEABLE_BLOCKS as readonly HideableKind[]).filter((kind) => !on.has(kind));
}

/**
 * Add a block, in the full editor (SITES_FULL_EDITOR_ENABLED): each block not on the page, with a
 * line on what it shows. A block removed from the page comes back here. The Leaderboard can't be
 * added while the idea has no leaderboard, and says why. The editor puts a new block below the
 * selected one, or above the Footer, with its starting words.
 */
export function AddBlockDrawer({ draft, leaderboard, onAdd }: { draft: PageDraft; leaderboard: boolean; onAdd: (kind: HideableKind) => void }) {
  const kinds = addableKinds(draft);
  return (
    <section aria-labelledby="yge-add-title" className="space-y-2">
      <h3 id="yge-add-title" tabIndex={-1} className="text-sm font-semibold">
        {W.addTitle}
      </h3>
      {kinds.length === 0 ? (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.addAllOn}</p>
      ) : (
        <>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.addNote}</p>
          <ul className="space-y-1">
            {kinds.map((kind) => {
              const off = kind === "leaderboard" && !leaderboard;
              return (
                <li key={kind}>
                  <button
                    type="button"
                    data-yge-add={kind}
                    disabled={off}
                    aria-describedby={off ? "yge-add-leaderboard-none" : undefined}
                    onClick={() => onAdd(kind)}
                    className="w-full rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-left text-sm hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
                  >
                    <span className="font-medium">
                      <span aria-hidden="true">+ </span>
                      {W.blocks[kind]}
                    </span>
                    <span className="block text-xs text-neutral-600 dark:text-neutral-400">{W.blockLines[kind]}</span>
                  </button>
                  {off ? (
                    <p id="yge-add-leaderboard-none" className="px-3 pt-1 text-xs text-neutral-600 dark:text-neutral-400">
                      {W.leaderboardNone}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
