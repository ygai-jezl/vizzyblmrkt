import Link from "next/link";
import { uniqueRows, type EvidenceAction, type EvidenceView, type EvidenceViewRow } from "@/lib/raise/docs/evidenceView";
import { EVIDENCE_WORDS, NEW_DECK_WORDS } from "@/lib/raise/docs/words";

export interface WhatWeCanShowProps {
  /** The outline chosen above: pre-seed, seed or a lender pack. Undefined when it couldn't be read. */
  view: EvidenceView | undefined;
  /** The brand hasn't said what it runs. */
  noProfile: boolean;
  /** Opens "Where does it live?" for an item. */
  onWhere?: (row: EvidenceViewRow) => void;
}

const LINK = "font-medium text-blue-700 hover:underline dark:text-blue-300";
const SMALL_BUTTON = "rounded-md border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

/** A row's buttons on New deck: links open in a new tab; typing waits for the draft. */
function Actions({ row, onWhere }: { row: EvidenceViewRow; onWhere?: (row: EvidenceViewRow) => void }) {
  const links = row.actions.filter((a): a is EvidenceAction & { href: string } => Boolean(a.href));
  const where = row.actions.find((a) => a.kind === "where");
  const types = row.actions.find((a) => a.kind === "type");
  if (!links.length && !where && !types) return row.member ? <span className="text-xs text-neutral-500">{row.member}</span> : null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {links.map((a) => (
        <a key={a.kind} href={a.href} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON} title={NEW_DECK_WORDS.opensNewTab}>
          {a.label}
        </a>
      ))}
      {where && onWhere ? (
        <button type="button" className={SMALL_BUTTON} onClick={() => onWhere(row)}>
          {where.label}
        </button>
      ) : null}
      {types ? <span className="text-xs text-neutral-500">{row.typeAs?.series ? NEW_DECK_WORDS.typeThemAfter : NEW_DECK_WORDS.typeAfter}</span> : null}
    </span>
  );
}

/**
 * New deck's "What we can show" (RAISE_NUMBERS_ENABLED): what this kind of deck's readers look for,
 * what is ready and what to add, each with what to do. It changes with the choice above. No hooks,
 * so its states render in tests.
 */
export function WhatWeCanShow({ view, noProfile, onWhere }: WhatWeCanShowProps) {
  if (!view) return <p className="text-sm text-neutral-500">{NEW_DECK_WORDS.unread}</p>;
  const rows = uniqueRows(view);
  const ready = rows.filter((r) => r.state === "held" || r.state === "typed");
  const toAdd = rows.filter((r) => r.toAdd && r.state !== "held" && r.state !== "typed");
  const lender = view.outline === "lender_loan";
  const kind = lender ? "lender" : view.outline === "investor_seed" ? "seed" : "pre_seed";
  return (
    <section aria-label={NEW_DECK_WORDS.title} className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">
      <div>
        <h3 className="font-semibold">{NEW_DECK_WORDS.title}</h3>
        <p className="text-neutral-600 dark:text-neutral-400">{NEW_DECK_WORDS.line(kind, view.ready, view.toAdd)}</p>
      </div>
      {noProfile ? (
        <p className="text-neutral-600 dark:text-neutral-400">
          {NEW_DECK_WORDS.noProfile}{" "}
          <Link href={NEW_DECK_WORDS.settingsHref} className={LINK}>
            {NEW_DECK_WORDS.settings}
          </Link>
        </p>
      ) : null}
      {ready.length ? (
        <div>
          <h4 className="text-xs font-medium uppercase tracking-wide text-neutral-500">{NEW_DECK_WORDS.ready}</h4>
          <ul className="mt-1 space-y-1">
            {ready.map((r) => (
              <li key={r.key} data-ready={r.key}>
                {r.says || r.label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {toAdd.length || view.words.length ? (
        <div>
          <h4 className="text-xs font-medium uppercase tracking-wide text-neutral-500">{NEW_DECK_WORDS.toAdd}</h4>
          <ul className="mt-1 space-y-2">
            {toAdd.map((r) => (
              <li key={r.key} data-to-add={r.key} className="space-y-1">
                <span className="block">
                  <span className="font-medium">{r.label}</span>
                  <span className="text-neutral-500"> · {r.priority === "expected" ? EVIDENCE_WORDS.expected[lender ? "lender" : "investor"] : EVIDENCE_WORDS.helps}</span>
                </span>
                {r.says ? <span className="block text-neutral-600 dark:text-neutral-400">{r.says}</span> : null}
                <Actions row={r} onWhere={onWhere} />
              </li>
            ))}
            {view.words.map((w) => (
              <li key={w.label} className="space-y-1">
                <span className="block">
                  <span className="font-medium">{w.label}</span>
                  <span className="text-neutral-500"> · {EVIDENCE_WORDS.expected.lender}</span>
                </span>
                <span className="block text-neutral-600 dark:text-neutral-400">{w.says}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.alsoHeld.length ? <p className="text-neutral-600 dark:text-neutral-400">{NEW_DECK_WORDS.alsoHeld(view.alsoHeld.join("; "))}</p> : null}
      <p className="text-xs text-neutral-500">{NEW_DECK_WORDS.after}</p>
    </section>
  );
}
