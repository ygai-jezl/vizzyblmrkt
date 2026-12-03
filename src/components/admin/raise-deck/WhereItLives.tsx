"use client";

import { useState } from "react";
import { Modal } from "@/components/admin/email/Modal";
import type { EvidenceViewRow } from "@/lib/raise/docs/evidenceView";
import { RAISE_DOC_LIMITS as L } from "@/lib/raise/docs/types";
import { looksLikeKey } from "@/lib/raise/docs/wanted";
import { NEW_DECK_WORDS, WHERE_WORDS } from "@/lib/raise/docs/words";

export interface WhereItLivesProps {
  row: EvidenceViewRow | null;
  onClose: () => void;
  /** The studio: Type it opens Insert a number set to what it shows. New deck types after the draft. */
  onType?: () => void;
  /** The studio: Not yet dismisses the Need on this deck. */
  onNotYet?: () => void;
  /** The studio: keeps the tool on the Need. Answers an error to show, or whether it waits for Save. */
  onSend?: (tool: string) => Promise<{ error: string } | { staged: boolean }>;
}

const TILE = "flex w-full flex-col items-start gap-0.5 rounded-md border border-neutral-300 p-3 text-left text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

/** What the person may send as the tool's name: never a key. Null when it can go. */
export function toolRefusal(text: string): string | null {
  return looksLikeKey(text) ? WHERE_WORDS.key : null;
}

/** The tiles in order: tools (connected first), Type it, Not yet. No hooks. */
export function WhereTiles({ row, onType, onNotYet }: { row: EvidenceViewRow; onType?: () => void; onNotYet?: () => void }) {
  const series = row.typeAs?.series === true;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {row.tiles.map((t) => (
        <a key={t.connectorId} href={t.href} target="_blank" rel="noopener noreferrer" className={TILE} data-tile={t.connectorId}>
          <span className="font-medium">{t.name}</span>
          <span className="text-xs text-neutral-500">
            {t.state === "not_shared" ? WHERE_WORDS.connected : t.state === "failed" ? WHERE_WORDS.failed : t.method ? `${t.method} · ${WHERE_WORDS.could}` : WHERE_WORDS.could}
          </span>
          {t.shows ? <span className="text-xs text-neutral-600 dark:text-neutral-400">{t.shows}</span> : null}
        </a>
      ))}
      {row.typeAs ? (
        onType ? (
          <button type="button" className={TILE} onClick={onType} data-tile="type">
            <span className="font-medium">{series ? WHERE_WORDS.typeThemTile : WHERE_WORDS.typeTile}</span>
            <span className="text-xs text-neutral-500">{series ? WHERE_WORDS.typeMonthsLine : WHERE_WORDS.typeLine}</span>
            {series ? <span className="text-xs text-neutral-500">{WHERE_WORDS.paste}</span> : null}
          </button>
        ) : (
          <div className={TILE} data-tile="type">
            <span className="font-medium">{series ? WHERE_WORDS.typeThemTile : WHERE_WORDS.typeTile}</span>
            <span className="text-xs text-neutral-500">{series ? NEW_DECK_WORDS.typeThemAfter : NEW_DECK_WORDS.typeAfter}</span>
          </div>
        )
      ) : null}
      {onNotYet ? (
        <button type="button" className={TILE} onClick={onNotYet} data-tile="not-yet">
          <span className="font-medium">{WHERE_WORDS.notYet}</span>
          <span className="text-xs text-neutral-500">{WHERE_WORDS.notYetLine}</span>
        </button>
      ) : null}
    </div>
  );
}

/**
 * "Where does it live?" (RAISE_NUMBERS_ENABLED): the tools that could give a missing number, each
 * opening in a new tab, then Type it and Not yet. In the studio, "Not listed? Say which tool" keeps
 * the person's words on the deck's Need for the team that runs this copy; words that look like a
 * key are refused before they are sent.
 */
export function WhereItLives({ row, onClose, onType, onNotYet, onSend }: WhereItLivesProps) {
  const [tool, setTool] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noted, setNoted] = useState<{ tool: string; staged: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!row) return null;
  const sales = row.where === WHERE_WORDS.sales;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = tool.trim();
    if (!t || !onSend || busy) return;
    const refused = toolRefusal(t);
    if (refused) return setError(refused);
    setBusy(true);
    setError(null);
    const got = await onSend(t);
    setBusy(false);
    if ("error" in got) return setError(got.error);
    setNoted({ tool: t, staged: got.staged });
    setTool("");
  }

  return (
    <Modal open onClose={onClose} title={row.where ?? row.label}>
      <div className="space-y-3">
        {row.says && !row.tiles.length ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{row.says}</p> : null}
        <WhereTiles row={row} onType={onType} onNotYet={onNotYet} />
        {onSend ? (
          <form onSubmit={send} className="space-y-1 border-t border-neutral-200 pt-3 dark:border-neutral-800">
            <label htmlFor="rd-where-tool" className="block text-xs font-medium">
              {WHERE_WORDS.notListed}
            </label>
            <div className="flex gap-2">
              <input
                id="rd-where-tool"
                value={tool}
                maxLength={L.wanted}
                onChange={(e) => {
                  setTool(e.target.value);
                  setError(null);
                }}
                placeholder={sales ? WHERE_WORDS.placeholderSales : WHERE_WORDS.placeholder}
                className="flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              />
              <button type="submit" disabled={!tool.trim() || busy} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700">
                {WHERE_WORDS.send}
              </button>
            </div>
            {error ? (
              <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                {error}
              </p>
            ) : null}
            {noted ? (
              <p role="status" className="text-xs text-green-700 dark:text-green-400">
                {noted.staged ? WHERE_WORDS.notedUnsaved(noted.tool) : WHERE_WORDS.noted(noted.tool)}
              </p>
            ) : null}
          </form>
        ) : null}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
            {WHERE_WORDS.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}
