"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LIST_ERRORS, LIST_MESSAGES, LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import type { ListDefinition } from "@/lib/types/list";
import { Banner, Button } from "../connect/ui";
import { PasteListSheet } from "../crm/PasteListSheet";
import { AddToListSheet } from "./AddToListSheet";
import { ListBoard } from "./ListBoard";
import { ListSettings } from "./ListSettings";
import { ListTable } from "./ListTable";
import { listHref, loadDraft, loadList, type ListAnswer, type ListDraft } from "./listsApi";
import { AddCardSheet } from "./AddCardSheet";

/**
 * One list (piece E): its name, what it holds and how many, Table or Board, Add, and List settings
 * for admins. The view is in the address (?view=board or ?view=settings), so a link opens it there.
 */

const pill = (active: boolean) =>
  `rounded-md border px-3 py-1 text-sm ${
    active ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
  }`;

type View = "table" | "board" | "settings";

export function ListPage({
  listId,
  initialView,
  canPaste = false,
  draftId = null,
  addCardId = null,
}: {
  listId: string;
  initialView: View;
  canPaste?: boolean;
  /** List settings filled in by Vizzy (?draft=, LISTS_VIZZY_ENABLED). */
  draftId?: string | null;
  /** An add card from Review (?add=, LISTS_VIZZY_ENABLED). */
  addCardId?: string | null;
}) {
  const router = useRouter();
  const [data, setData] = useState<ListAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>(initialView);
  const [adding, setAdding] = useState(false);
  const [pasting, setPasting] = useState<{ stage: string | null } | null>(null);
  const [version, setVersion] = useState(0);
  const [settingsDraft, setSettingsDraft] = useState<ListDraft | null>(null);
  /** The version List settings just saved, so the form opened again on it says "Saved.". */
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [card, setCard] = useState<string | null>(addCardId);
  /** Cards dismissed here, kept off the "Vizzy suggested" lines until the list is read again. */
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    if (!draftId) return;
    void loadDraft(draftId).then((r) => r.ok && r.data.draft.listId === listId && setSettingsDraft(r.data.draft));
  }, [draftId, listId]);

  const load = useCallback(() => {
    void loadList(listId).then((r) => (r.ok ? setData(r.data) : setFailed(true)));
  }, [listId]);
  useEffect(() => load(), [load]);

  const go = (next: View) => {
    setView(next);
    const url = new URL(window.location.href);
    if (next === "table") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.replaceState(null, "", url);
  };

  if (failed) return <Banner tone="err">{LIST_ERRORS.not_found}</Banner>;
  if (!data) return <p className="text-sm text-neutral-500">{LIST_WORDS.loading}</p>;
  const { list, counts, team, canChange } = data;
  const refresh = () => {
    load();
    setVersion((v) => v + 1);
  };
  const stageCounts = Object.fromEntries(counts.stages.map((s) => [s.id, s.count]));
  // The box decides or is closed: either way it no longer belongs in the address, and the list's
  // "Vizzy suggested" lines are read again.
  const closeCard = () => {
    setCard(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("add")) {
      url.searchParams.delete("add");
      window.history.replaceState(null, "", url);
    }
    load();
  };
  const waiting = canChange ? (data.waiting ?? []).filter((w) => w.id !== card && !dismissed.includes(w.id)) : [];

  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500" aria-label="Breadcrumb">
        <Link href="/admin/crm?tab=lists" className="hover:underline">
          {LIST_WORDS.tab}
        </Link>{" "}
        › {list.label}
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{list.label}</h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {LIST_WORDS.count(list.object, counts.total)} · {counts.stale ? LIST_WORDS.staleAny(counts.stale) : LIST_WORDS.everyone}
          </p>
          {list.description ? <p className="text-sm text-neutral-600 dark:text-neutral-300">{list.description}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={pill(view === "table")} onClick={() => go("table")}>
            {LIST_WORDS.table}
          </button>
          <button type="button" className={pill(view === "board")} onClick={() => go("board")}>
            {LIST_WORDS.board}
          </button>
          {canChange ? (
            <>
              <Button tone="primary" onClick={() => setAdding(true)}>
                {LIST_WORDS.addPeople(list.object)}
              </Button>
              <button type="button" className={pill(view === "settings")} onClick={() => go("settings")}>
                {LIST_WORDS.settings}
              </button>
            </>
          ) : null}
        </div>
      </div>
      {!canChange ? <p className="text-xs text-neutral-500">{LIST_MESSAGES.adminsOnly}</p> : null}
      {waiting.map((w) => (
        <div
          key={w.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
        >
          <span>{LIST_REVIEW.waiting(w.count, list.object, w.stage)}</span>
          <Button tone="primary" onClick={() => setCard(w.id)}>
            {LIST_REVIEW.waitingAction}
          </Button>
        </div>
      ))}
      {view === "settings" && canChange ? (
        <ListSettings
          key={`settings:${list.version}:${settingsDraft?.id ?? ""}`}
          list={list}
          draftId={settingsDraft?.id ?? null}
          justSaved={savedVersion === list.version}
          initial={
            settingsDraft
              ? {
                  name: settingsDraft.name ?? undefined,
                  description: settingsDraft.description,
                  // Vizzy's stages and fields join the list's own: nothing it had is lost.
                  stages: settingsDraft.stages ? [...list.stage.options, ...settingsDraft.stages.filter((s) => !list.stage.options.some((x) => x.label === s.label))] : undefined,
                  fields: settingsDraft.fields ? [...list.fields, ...settingsDraft.fields.filter((f) => !list.fields.some((x) => x.label === f.label))] : undefined,
                }
              : null
          }
          onSaved={(next: ListDefinition) => {
            setSavedVersion(next.version);
            setData({ ...data, list: next });
            refresh();
          }}
          onArchived={() => router.push("/admin/crm?tab=lists")}
        />
      ) : view === "board" ? (
        <ListBoard key={`board:${version}`} list={list} team={team} onChanged={load} />
      ) : (
        <ListTable key={`table:${version}`} list={list} team={team} total={counts.total} stageCounts={stageCounts} />
      )}
      {adding ? (
        <AddToListSheet
          list={list}
          onClose={() => setAdding(false)}
          onAdded={refresh}
          onPaste={
            canPaste
              ? (stage) => {
                  setAdding(false);
                  setPasting({ stage });
                }
              : undefined
          }
        />
      ) : null}
      {card ? <AddCardSheet key={card} id={card} onClose={closeCard} onAdded={refresh} onDismissed={() => setDismissed((d) => [...d, card])} /> : null}
      {pasting ? <PasteListSheet open batchId={null} target={{ listId: list.key, stage: pasting.stage, name: list.label }} onClose={() => setPasting(null)} onAdded={refresh} /> : null}
    </div>
  );
}

export { listHref };
