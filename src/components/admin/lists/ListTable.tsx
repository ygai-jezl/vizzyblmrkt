"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { personHref } from "@/lib/audience/paths";
import { inStageText, listValueText, stageName } from "@/lib/lists/display";
import { LIST_MESSAGES, LIST_WORDS } from "@/lib/lists/words";
import { liveListFields, liveStages, type ListDefinition } from "@/lib/types/list";
import { Banner, inputClass } from "../connect/ui";
import { Chip } from "../people/Chip";
import { errorWords, loadTable, type EntryRow, type Team } from "./listsApi";

/**
 * A list as a table (piece E): Stage, then the list's own fields, and days in stage. Stage pills
 * filter (newest in the stage first, through the board's index); a column header sorts, reading the
 * 2,000 newest in memory, and says so; Find looks for a name in this list. 50 rows at a time.
 */

const pill = (active: boolean) =>
  `rounded-md border px-2.5 py-0.5 text-xs ${
    active ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
  }`;

type Sort = { by: string; dir: "asc" | "desc" } | null;

export function ListTable({ list, team, total, stageCounts }: { list: ListDefinition; team: Team; total: number; stageCounts: Record<string, number> }) {
  const [stage, setStage] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>(null);
  const [q, setQ] = useState("");
  const [find, setFind] = useState("");
  const [rows, setRows] = useState<EntryRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [sorted, setSorted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = liveListFields(list);

  const load = useCallback(
    async (cursor: string | null) => {
      const r = await loadTable(list.key, { stage, sort: sort?.by, dir: sort?.dir, q: find || null, cursor });
      if (!r.ok) return setError(errorWords(r.data));
      setError(null);
      setRows((cur) => (cursor && cur ? [...cur, ...r.data.rows] : r.data.rows));
      setNext(r.data.next);
      setSorted(r.data.sorted);
    },
    [list.key, stage, sort, find],
  );
  useEffect(() => {
    void load(null);
  }, [load]);

  const sortBy = (by: string) => setSort((s) => (s?.by === by ? (s.dir === "desc" ? { by, dir: "asc" } : null) : { by, dir: "desc" }));
  const head = (by: string, text: string) => (
    <th scope="col" className="px-2 py-1.5 text-left font-medium">
      <button type="button" onClick={() => sortBy(by)} className="hover:underline">
        {text}
        {sort?.by === by ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={pill(stage === null)} onClick={() => setStage(null)}>
          {LIST_WORDS.all} {total.toLocaleString("en-GB")}
        </button>
        {liveStages(list).map((s) => (
          <button key={s.id} type="button" className={pill(stage === s.id)} onClick={() => setStage(s.id)}>
            {s.label} {(stageCounts[s.id] ?? 0).toLocaleString("en-GB")}
          </button>
        ))}
        <form
          className="ml-auto"
          onSubmit={(e) => {
            e.preventDefault();
            setFind(q.trim());
          }}
        >
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={LIST_WORDS.findInList} aria-label={LIST_WORDS.findInList} className={`${inputClass} w-56`} />
        </form>
      </div>
      {sorted ? <p className="text-xs text-neutral-500">{LIST_MESSAGES.sorted}</p> : null}
      {error ? <Banner tone="err">{error}</Banner> : null}
      <div className="overflow-x-auto rounded-md border border-neutral-200 dark:border-neutral-800">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
            <tr>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                {list.object === "company" ? "Company" : "Person"}
              </th>
              {head("stage", LIST_WORDS.stage)}
              {fields.map((f) => (
                <th key={f.key} scope="col" className="px-2 py-1.5 text-left font-medium">
                  <button type="button" onClick={() => sortBy(f.key)} className="hover:underline">
                    {f.label}
                    {sort?.by === f.key ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
              {head("in_stage", LIST_WORDS.inStage)}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-neutral-900">
            {rows === null ? (
              <tr>
                <td colSpan={fields.length + 3} className="px-2 py-3 text-neutral-500">
                  {LIST_WORDS.loading}
                </td>
              </tr>
            ) : rows.length ? (
              rows.map((r) => {
                const title = r.name ?? r.sub ?? "Unnamed";
                return (
                  <tr key={r.entryId}>
                    <td className="px-2 py-1.5">
                      {list.object === "person" && !r.gone ? (
                        <Link href={personHref(r.recordId)} className="font-medium hover:underline">
                          {title}
                        </Link>
                      ) : (
                        <span className="font-medium">{title}</span>
                      )}
                      {r.sub && r.name ? <span className="block text-xs text-neutral-500">{r.sub}</span> : null}
                    </td>
                    <td className="px-2 py-1.5">
                      <Chip tone="neutral">{stageName(list, r.stage)}</Chip>
                    </td>
                    {fields.map((f) => (
                      <td key={f.key} className="px-2 py-1.5 text-neutral-700 dark:text-neutral-300">
                        {listValueText(f, r.values[f.key], team) ?? <span className="text-neutral-400">{LIST_WORDS.notSet}</span>}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 tabular-nums text-neutral-500">{inStageText(r.stageAt)}</td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={fields.length + 3} className="px-2 py-3 text-neutral-500">
                  {find ? LIST_WORDS.noneFound(find) : LIST_WORDS.noneHere(list.object)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows && rows.length ? (
        <p className="flex items-center gap-3 text-xs text-neutral-500">
          {LIST_WORDS.showing(rows.length, stage ? (stageCounts[stage] ?? rows.length) : total)}
          {next ? (
            <button type="button" className="underline underline-offset-2" onClick={() => void load(next)}>
              {LIST_WORDS.loadMore}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
