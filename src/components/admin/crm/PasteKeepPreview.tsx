"use client";

import { useEffect, useState } from "react";
import {
  boardJoinsLine,
  PASTE_KEEP_WORDS,
  PASTE_WORDS,
  budgetWords,
  columnsInOneWords,
  conflictWords,
  createNewWords,
  fillsWords,
  fromReview,
  investorsHereWords,
  keepAddWords,
  keepRowNoteLine,
  linkedinOnlyWords,
  manyNewWords,
  namesLeftWords,
  optionBudgetWords,
  overflowWords,
  showInvestorsWords,
  timelineDetail,
  existingFieldWords,
  firmFieldWords,
  PASTE_COLUMN_WORDS,
  peopleFieldWords,
  unnamedColumnWords,
  widerWords,
} from "@/lib/crm/paste/words";
import { Banner, Button, inputClass } from "../connect/ui";
import { PasteWorking } from "./PasteWorking";
import { LIST_MESSAGES, LIST_WORDS, pasteJoinsLine } from "@/lib/lists/words";
import { columnChip, initialChoices, newFieldCounts, noteLines, notAdded, skippedLines, viewSummary, type KeepChoices, type PasteBatchView, type Skipped } from "./pasteApi";

/**
 * A keep-all list before it is added (PASTE_KEEP_ALL_ENABLED): where every column goes, each new
 * field ticked and renamable, each close match asked with the brand's own field as the default,
 * the field counts against their limits, what it fills on records already here, then the rows.
 * Exported for its test.
 */

const label = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const chip = "rounded border border-neutral-200 px-1.5 py-0.5 text-xs dark:border-neutral-800";
const cell = "px-2 py-1.5 align-top";

export function PasteKeepPreview({
  view,
  skipped,
  warning,
  busy,
  adding = false,
  clash = [],
  onAdd,
  onDismiss,
}: {
  view: PasteBatchView & { keep: NonNullable<PasteBatchView["keep"]> };
  /** Columns whose new field names are in use: each opens on Create with its name to change. */
  clash?: readonly string[];
  skipped: readonly Skipped[] | null;
  warning: string | null;
  busy: boolean;
  adding?: boolean;
  onAdd: (choices: KeepChoices) => void;
  onDismiss: () => void;
}) {
  const keep = view.keep;
  const [choices, setChoices] = useState<KeepChoices>(() => initialChoices(keep));
  // A refused name opens its column on Create, so the name box is there to change.
  useEffect(() => {
    if (!clash.length) return;
    setChoices((c) => Object.fromEntries(Object.entries(c).map(([id, ch]) => [id, clash.includes(id) && ch.use !== "skip" ? { ...ch, use: "new" as const } : ch])));
  }, [clash]);
  const set = (id: string, patch: Partial<KeepChoices[string]>) => setChoices((c) => ({ ...c, [id]: { ...c[id]!, ...patch } }));
  const counts = newFieldCounts(keep, choices);
  const adds = counts.person + counts.company;
  const left = notAdded(view);
  // What the table below doesn't say: the standard columns, and one that is the firm's name as well as a field's.
  const standard = view.columns.read.filter((c) => !keep.items.some((i) => i.headers.includes(c.header) && c.as === (i.kind === "existing" ? (i.fieldLabel ?? i.label) : i.label)));
  const fills = fillsWords(keep.fills);
  /** Nobody and nothing new on the card itself: only a list to join, or firms here already to show in Find investors. */
  const nothingNew = !adds && !view.counts.people && !view.counts.companies && !keep.fills.values;
  const liOnly = linkedinOnlyWords(keep.linkedinOnly);
  // Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED): columns with no name, and rows wider than the header.
  const unnamed = keep.unnamed ?? [];

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        {view.tool ? null : (
          <>
            <p className="font-medium">{viewSummary(view)}</p>
            <p className="text-xs text-neutral-500">{timelineDetail(null, view.source)}</p>
          </>
        )}
        {view.list ? (
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {pasteJoinsLine(view.list.name ?? "the list", view.list.stageName, view.list.existing)} {LIST_MESSAGES.consent}
          </p>
        ) : null}
        {view.board ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{boardJoinsLine(view.board.stageName)}</p> : null}
        {view.investors ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{investorsHereWords(view.investors)}</p> : null}
      </div>
      {standard.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={label}>{PASTE_WORDS.columnsRead}</span>
          {standard.map((c) => (
            <span key={`${c.header}:${c.as}`} className={chip}>
              {columnChip(c)}
              {c.example ? <span className="text-neutral-500"> · {c.example}</span> : null}
            </span>
          ))}
        </div>
      ) : null}
      {view.columns.left.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={label}>{PASTE_WORDS.columnsLeft}</span>
          {view.columns.left.map((h, i) => (
            <span key={`${i}:${h}`} className={`${chip} text-neutral-500 line-through`}>
              {h}
            </span>
          ))}
        </div>
      ) : null}
      {keep.namesLeft ? <p className="text-xs text-amber-700 dark:text-amber-400">{namesLeftWords(keep.namesLeft)}</p> : null}

      {keep.wider ? (
        <div role="note" className="space-y-0.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="text-xs font-semibold uppercase tracking-wide">{PASTE_COLUMN_WORDS.checkTitle}</p>
          <p>
            {widerWords(
              keep.wider.cells,
              keep.wider.names,
              unnamed.map((u) => u.column),
            )}
          </p>
        </div>
      ) : null}

      {keep.items.length || unnamed.length ? (
        <div className="space-y-1.5">
          <p className="font-medium">{PASTE_KEEP_WORDS.whereTitle}</p>
          <div className="max-h-96 overflow-auto rounded-md border border-neutral-200 dark:border-neutral-800">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-neutral-200 bg-white text-xs text-neutral-500 dark:border-neutral-800 dark:bg-neutral-950">
                <tr>
                  <th className={cell} />
                  <th className={`${cell} font-medium`}>{PASTE_KEEP_WORDS.colColumn}</th>
                  <th className={`${cell} font-medium`}>{PASTE_KEEP_WORDS.colGoesTo}</th>
                  <th className={`${cell} font-medium`}>{PASTE_KEEP_WORDS.colType}</th>
                  <th className={`${cell} font-medium`}>{PASTE_KEEP_WORDS.colExample}</th>
                  <th className={`${cell} font-medium`}>{PASTE_KEEP_WORDS.colVizzy}</th>
                </tr>
              </thead>
              <tbody>
                {keep.items.map((i) => {
                  const c = choices[i.id]!;
                  const newTag = i.object === "person" ? PASTE_KEEP_WORDS.newPeopleField : PASTE_KEEP_WORDS.newCompaniesField;
                  const name = (
                    <input
                      aria-label={`${PASTE_KEEP_WORDS.colGoesTo}: ${i.headers.join(", ")}`}
                      value={c.label}
                      maxLength={60}
                      disabled={busy || c.use !== "new"}
                      onChange={(e) => set(i.id, { label: e.target.value })}
                      className={`${inputClass} h-7 py-0 text-sm ${clash.includes(i.id) ? "border-red-500 ring-1 ring-red-500" : ""}`}
                    />
                  );
                  const refused = clash.includes(i.id) ? <span className="block text-xs text-red-600 dark:text-red-400">{PASTE_KEEP_WORDS.renameHere}</span> : null;
                  return (
                    <tr key={i.id} className={`border-b border-neutral-100 last:border-0 dark:border-neutral-900 ${i.kind === "ask" ? "bg-amber-50 dark:bg-amber-950/30" : ""}`}>
                      <td className={cell}>
                        {i.kind === "new" ? (
                          <input
                            type="checkbox"
                            aria-label={`${i.headers.join(", ")}: ${newTag}`}
                            checked={c.use === "new"}
                            disabled={busy}
                            onChange={(e) => set(i.id, { use: e.target.checked ? "new" : "skip" })}
                          />
                        ) : null}
                      </td>
                      <td className={`${cell} font-mono text-xs`}>{i.headers.join(", ")}</td>
                      <td className={cell}>
                        {i.kind === "existing" ? (
                          <span>
                            <span className="font-medium">{i.fieldLabel}</span> <span className="text-xs text-neutral-500">{PASTE_KEEP_WORDS.yourField}</span>
                            {i.why ? <span className="block text-xs text-neutral-500">{i.why}</span> : null}
                            <ItemNotes item={i} use="existing" />
                          </span>
                        ) : i.kind === "ask" && i.fieldObject === "person" && i.object === "company" ? (
                          <fieldset className="space-y-1">
                            <legend className="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">{PASTE_COLUMN_WORDS.peopleQuestion}</legend>
                            <label className="flex items-center gap-1.5 text-sm">
                              <input type="radio" name={`ask-${i.id}`} checked={c.use === "new"} disabled={busy} onChange={() => set(i.id, { use: "new" })} />
                              {firmFieldWords(c.label)}
                            </label>
                            <label className="flex items-center gap-1.5 text-sm">
                              <input type="radio" name={`ask-${i.id}`} checked={c.use === "existing"} disabled={busy} onChange={() => set(i.id, { use: "existing" })} />
                              {peopleFieldWords(i.fieldLabel ?? "")}
                            </label>
                            {c.use === "existing" ? <span className="block text-xs text-neutral-500">{PASTE_COLUMN_WORDS.peopleNote}</span> : null}
                            {c.use === "new" ? name : null}
                            {refused}
                            {i.why ? <span className="block text-xs text-neutral-500">{i.why}</span> : null}
                            {c.use === "skip" ? null : <ItemNotes item={i} use={c.use} />}
                          </fieldset>
                        ) : i.kind === "ask" ? (
                          <fieldset className="space-y-1">
                            <legend className="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">{PASTE_KEEP_WORDS.closeMatch}</legend>
                            <label className="flex items-center gap-1.5 text-sm">
                              <input type="radio" name={`ask-${i.id}`} checked={c.use === "existing"} disabled={busy} onChange={() => set(i.id, { use: "existing" })} />
                              {existingFieldWords(i.fieldLabel ?? "")}
                            </label>
                            <label className="flex items-center gap-1.5 text-sm">
                              <input type="radio" name={`ask-${i.id}`} checked={c.use === "new"} disabled={busy} onChange={() => set(i.id, { use: "new" })} />
                              {createNewWords(c.label)}
                            </label>
                            {c.use === "new" ? name : null}
                            {refused}
                            {i.why ? <span className="block text-xs text-neutral-500">{i.why}</span> : null}
                            {c.use === "skip" ? null : <ItemNotes item={i} use={c.use} />}
                          </fieldset>
                        ) : (
                          <span className="space-y-0.5">
                            {name}
                            {refused}
                            <span className="block text-xs text-neutral-500">
                              {newTag}
                              {i.headers.length > 1 ? `, ${columnsInOneWords(i.headers.length)}` : ""}
                              {i.ticked || i.nobody ? "" : `. ${PASTE_KEEP_WORDS.mostlyEmpty}`}
                            </span>
                            {c.use === "new" ? <ItemNotes item={i} use="new" /> : null}
                          </span>
                        )}
                        {i.rows ? <span className="block text-xs text-neutral-500">{i.rows === "people" ? PASTE_KEEP_WORDS.rowsPeople : PASTE_KEEP_WORDS.rowsFirms}</span> : null}
                        {i.nobody ? <span className="block text-xs text-amber-700 dark:text-amber-400">{PASTE_KEEP_WORDS.nobodyToKeep}</span> : null}
                      </td>
                      <td className={`${cell} text-xs text-neutral-500`}>
                        {i.typeLabel}
                        {i.options ? ` (${i.options})` : ""}
                      </td>
                      <td className={`${cell} max-w-[14rem] break-words text-xs text-neutral-600 dark:text-neutral-400`}>{i.example ?? ""}</td>
                      {i.vizzyToggle && c.use === "new" ? (
                        <td className={`${cell} text-xs`}>
                          <label className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              aria-label={`${PASTE_KEEP_WORDS.colVizzy}: ${c.label || i.label}`}
                              checked={c.vizzyReads === true}
                              disabled={busy}
                              onChange={(e) => set(i.id, { vizzyReads: e.target.checked })}
                            />
                            {c.vizzyReads ? PASTE_KEEP_WORDS.yes : PASTE_KEEP_WORDS.no}
                          </label>
                        </td>
                      ) : (
                        <td className={`${cell} text-xs ${i.vizzy ? "text-emerald-700 dark:text-emerald-400" : "text-neutral-500"}`}>{i.vizzy ? PASTE_KEEP_WORDS.yes : (i.vizzyNote ?? PASTE_KEEP_WORDS.no)}</td>
                      )}
                    </tr>
                  );
                })}
                {unnamed.map((u) => (
                  <tr key={`unnamed-${u.column}`} className="border-b border-neutral-100 bg-amber-50 last:border-0 dark:border-neutral-900 dark:bg-amber-950/30">
                    <td className={cell} />
                    <td className={`${cell} font-mono text-xs`}>{unnamedColumnWords(u.column)}</td>
                    <td className={`${cell} text-xs text-amber-800 dark:text-amber-300`}>{PASTE_COLUMN_WORDS.leftUntilNamed}</td>
                    <td className={cell} />
                    <td className={`${cell} max-w-[14rem] break-words text-xs text-neutral-600 dark:text-neutral-400`}>{u.example ?? ""}</td>
                    <td className={cell} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-neutral-500">{PASTE_KEEP_WORDS.renameHint}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-neutral-200 px-2.5 py-1.5 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
            <span>{budgetWords("person", keep.budget.person.live, keep.budget.person.limit, counts.person)}</span>
            <span>{budgetWords("company", keep.budget.company.live, keep.budget.company.limit, counts.company)}</span>
          </p>
          {adds > 5 ? <Banner tone="info">{manyNewWords(adds)}</Banner> : null}
        </div>
      ) : null}

      <div className="max-h-72 overflow-auto rounded-md border border-neutral-200 dark:border-neutral-800">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-neutral-200 bg-white text-neutral-500 dark:border-neutral-800 dark:bg-neutral-950">
            <tr>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableRow}</th>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableAdds}</th>
              <th className="px-3 py-2 font-medium">{PASTE_WORDS.tableName}</th>
              <th className="px-3 py-2 font-medium">{PASTE_KEEP_WORDS.tableReach}</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r) => (
              <tr key={`${r.row}:${r.kind}`} className="border-b border-neutral-100 last:border-0 dark:border-neutral-900">
                <td className="px-3 py-1.5 tabular-nums text-neutral-500">{r.row}</td>
                <td className="px-3 py-1.5">{r.here ? PASTE_KEEP_WORDS.addsFill : r.kind === "company" ? PASTE_KEEP_WORDS.addsFirm : r.firm ? PASTE_KEEP_WORDS.addsPersonFirm : PASTE_KEEP_WORDS.addsPerson}</td>
                <td className="px-3 py-1.5">
                  {r.name ?? ""}
                  {r.kind === "person" && r.firm ? <span className="block text-xs text-neutral-500">{r.firm}</span> : null}
                </td>
                <td className="break-all px-3 py-1.5 text-neutral-600 dark:text-neutral-400">
                  {r.kind === "company" ? r.contact : r.reach === "linkedin" ? PASTE_KEEP_WORDS.reachLinkedIn : r.reach === "phone" ? PASTE_KEEP_WORDS.reachPhone : PASTE_KEEP_WORDS.reachEmail}
                  {r.kind === "person" ? <span className="block text-xs text-neutral-500">{r.contact}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {skipped ? (
        skipped.length ? (
          <ul className="space-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
            {skippedLines(skipped, true).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null
      ) : left ? (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">{fromReview(left)}</p>
      ) : null}
      {keep.notes.length ? (
        <ul className="space-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
          {keep.notes.map((n) => (
            <li key={`${n.row}:${n.note}`}>{keepRowNoteLine(n.row, n.note)}</li>
          ))}
        </ul>
      ) : null}
      {fills ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{fills}</p> : null}
      {liOnly ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{liOnly}</p> : null}
      {keep.linkedinOnly ? <p className="text-xs text-neutral-500">{PASTE_KEEP_WORDS.linkedinNever}</p> : null}
      {noteLines(view).map((n) => (
        <p key={n} className="text-xs text-neutral-500">
          {n}
        </p>
      ))}
      {warning ? <Banner tone="info">{warning}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="primary" disabled={busy} onClick={() => onAdd(choices)}>
          {adding
            ? PASTE_WORDS.adding
            : view.list && nothingNew
              ? LIST_WORDS.addToNamed(view.list.name ?? "the list")
              : view.investors && nothingNew
                ? showInvestorsWords(view.investors)
                : keepAddWords(adds, view.counts.people, view.counts.companies, keep.fills.values)}
        </Button>
        <Button disabled={busy} onClick={onDismiss}>
          {PASTE_WORDS.dismiss}
        </Button>
        <span className="text-xs text-neutral-500">{PASTE_WORDS.waits}</span>
      </div>
      {adding ? <PasteWorking phase="adding" counts={{ people: view.counts.people, companies: view.counts.companies, fills: keep.fills.values }} /> : null}
    </div>
  );
}

/** Under an item: its options against their limit, values that won't fit, and columns that disagreed. */
function ItemNotes({ item, use }: { item: NonNullable<PasteBatchView["keep"]>["items"][number]; use: "existing" | "new" }) {
  const b = item.optionBudgets[use];
  return (
    <>
      {b ? <span className="block text-xs text-neutral-500">{optionBudgetWords(b.field, b.now, b.limit, b.adds)}</span> : null}
      {b?.overflow.length ? <span className="block text-xs text-amber-700 dark:text-amber-400">{overflowWords(b.overflow)}</span> : null}
      {item.conflicts ? <span className="block text-xs text-amber-700 dark:text-amber-400">{conflictWords(item.conflicts, item.headers)}</span> : null}
    </>
  );
}
