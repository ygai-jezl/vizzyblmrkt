"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BlockPage } from "@/components/sites/blocks/BlockPage";
import type { BlockEdit } from "@/components/sites/blocks/edit";
import { INERT } from "@/components/sites/blocks/inert";
import type { DraftPageParts } from "@/components/sites/blocks/types";
import { isAllSaved, type SaveStatus } from "@/components/sites/editor/autosave";
import { AskBlock } from "@/components/sites/editor/AskBlock";
import { askAfterSave, blockToFix, type AskOutcome } from "@/components/sites/editor/askFlow";
import { BlockFrame, FRAME_CSS } from "@/components/sites/editor/BlockFrame";
import { BlockPanel, type PanelActions } from "@/components/sites/editor/BlockPanel";
import { BlockPicker } from "@/components/sites/editor/BlockPicker";
import { DeviceToggle, frameFor, type Device } from "@/components/sites/editor/DeviceToggle";
import { addQuestion, addQuote, removeQuestion, removeQuote, setField, setHidden, setLook } from "@/components/sites/editor/draftEdits";
import { EDITOR_CSS, EditableText } from "@/components/sites/editor/EditableText";
import { LookPicker } from "@/components/sites/editor/LookPicker";
import { escapeSelection, liveSelection, selectBlock, selectedBlock, selectingOn, setAskingFor, type Selection } from "@/components/sites/editor/selection";
import { adoptFromServer, canRedo, canUndo, recordChange, redo, startHistory, undo, undoKey, type History } from "@/components/sites/editor/undo";
import { useDraftAutosave } from "@/components/sites/editor/useDraftAutosave";
import type { PageLookKey } from "@/lib/looks/keys";
import type { Block, PageDraft } from "@/lib/sites/blocks/schema";
import type { SitePageView as View } from "@/lib/sites/pages/admin";
import type { PageCheck } from "@/lib/types/sitePage";
import { SITE_EDITOR_WORDS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { editorHears } from "../chat/cardData";
import { useShell } from "../nav/ShellProvider";
import { Badge, Banner, Button, Section } from "../connect/ui";
import { sitePageError } from "./SitePageCard";

type Dialog = { kind: "publish" } | { kind: "restore"; version: number } | null;

/**
 * A finding's row: what it says, and whether it stops Publish. House words advice on a block Vizzy
 * can reword has Fix with Vizzy (VIZZY_SITES_ENABLED), which asks as Ask Vizzy about this block does.
 */
export function CheckRow({ check, fix, fixing = false }: { check: PageCheck; fix?: () => void; fixing?: boolean }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <Badge tone={check.stops ? "red" : "amber"}>{check.stops ? SITE_PAGE_WORDS.stops : SITE_PAGE_WORDS.advice}</Badge>
      <span className="min-w-0 flex-1">{check.message}</span>
      {fix ? (
        <Button onClick={fix} disabled={fixing} className="shrink-0">
          {fixing ? EDITOR_WORDS.asking : EDITOR_WORDS.fix}
        </Button>
      ) : null}
    </li>
  );
}

/** Whether two drafts hold the same look and words: both come from the same schema, in its order. */
export function sameDraftWords(a: PageDraft, b: PageDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A version's day, as the list shows it. */
export function versionDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/** The quiet line beside the editor's buttons for where saving stands, or null when a banner says it. */
export function saveLine(status: SaveStatus): string | null {
  if (status === "saved") return SITE_EDITOR_WORDS.saved;
  if (status === "saving") return SITE_EDITOR_WORDS.saving;
  if (status === "waiting") return SITE_EDITOR_WORDS.waiting;
  return null;
}

/**
 * An idea's page (SITES_EDITOR_ENABLED): the draft drawn in its look, the checks, Publish with what
 * it changes, Preview, and Versions with Restore. Admins edit, publish and restore; members look.
 *
 * Edit page draws the same blocks with every field editable in place and a panel beside them with
 * every field as an input, show and hide, the look and the size. Changes save as the person types
 * and Undo takes them back; a draft someone else changed since stops saving with a line to reload,
 * and Publish waits until every change is saved, so it publishes what the person sees.
 */
export function SitePageView({
  initial,
  parts,
  one,
  canEdit,
  address,
  previewUrl,
  startEditing = false,
  vizzy = null,
}: {
  initial: View;
  /** What the draft is drawn with, worked out on the server. */
  parts: DraftPageParts;
  one: string;
  canEdit: boolean;
  address: string;
  previewUrl: string;
  /** Open in the editor (Edit page on the page card). */
  startEditing?: boolean;
  /**
   * Where Vizzy can change this page (VIZZY_SITES_ENABLED, the brand's site_build and an admin):
   * the idea's name, for what Ask sends, and what a block change costs. Null hides selecting and
   * asking.
   */
  vizzy?: { idea: string; credits: number } | null;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [history, setHistory] = useState<History<PageDraft>>(() => startHistory(initial.draft));
  const [editing, setEditing] = useState(canEdit && startEditing);
  const [device, setDevice] = useState<Device>("desktop");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [askProblem, setAskProblem] = useState<{ blockId: string; text: string } | null>(null);
  // The blocks Fix with Vizzy is asking about, each waiting for its own ask.
  const [fixing, setFixing] = useState<ReadonlySet<string>>(() => new Set());
  // Where the keyboard goes after the next render: a picked block's bar, or back to the Blocks
  // list when the selected block is let go from its bar.
  const focusNext = useRef<{ to: "bar" | "pick"; blockId: string } | null>(null);
  const api = `/api/admin/campaigns/${encodeURIComponent(view.campaignId)}/site-page`;
  const autosave = useDraftAutosave({
    api,
    updatedAt: initial.updatedAt,
    onSaved: (saved) => setView((v) => ({ ...v, checks: saved.checks, draftChanged: saved.draftChanged, updatedAt: saved.updatedAt })),
  });
  const draft = history.present;
  const conflict = autosave.state.status === "conflict";

  // Vizzy answered about this idea's page in the chat (VIZZY_SITES_ENABLED). The editor reads the
  // page again and does nothing when the draft is the one it has (the same look, the same words).
  // It shows Vizzy's draft only when nothing waits to save and no publish or restore is open or on
  // its way, as an Undo step of its own, so Undo brings back the words from before; otherwise a
  // line says so, the person's words stay, and Publish still refuses a draft they haven't seen.
  const shell = useShell();
  const subscribe = shell?.onCanvasSaved ?? null;
  const saveStateRef = useRef(autosave.state);
  saveStateRef.current = autosave.state;
  const holdRef = useRef(false);
  holdRef.current = dialog !== null || busy;
  const adoptRef = useRef<() => Promise<void>>(async () => undefined);
  adoptRef.current = async () => {
    const base = saveStateRef.current.updatedAt;
    const res = await fetch(api, { cache: "no-store" }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { page?: View | null } | null;
    if (!res?.ok || !out?.page) return;
    if (out.page.updatedAt === saveStateRef.current.updatedAt) return;
    if (holdRef.current || !isAllSaved(saveStateRef.current) || saveStateRef.current.updatedAt !== base) {
      setNotice(EDITOR_WORDS.waiting);
      return;
    }
    const arrived = out.page.draft;
    setView(out.page);
    setHistory((h) => adoptFromServer(h, arrived, Date.now(), sameDraftWords));
    autosave.reset(out.page.updatedAt, arrived);
    setNotice(EDITOR_WORDS.adopted);
  };
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((card) => {
      if (editorHears(card, initial.campaignId)) void adoptRef.current();
    });
  }, [subscribe, initial.campaignId]);
  // Editing pauses while a publish or restore is on its way, so nothing typed meanwhile is lost
  // when the draft comes back from the server.
  const canChange = editing && !conflict && !busy;
  const stops = view.checks.some((c) => c.stops);
  const allSaved = isAllSaved(autosave.state);
  const locked = busy || view.takenDown;
  const next = (view.liveVersion ?? 0) + 1;

  // Selecting a block (VIZZY_SITES_ENABLED): on the page or in the Blocks list, only where Vizzy
  // can change this page. A block no longer drawn is let go.
  const selecting = selectingOn({ canChange, vizzy: vizzy !== null, shell: shell !== null });
  const sel = selecting ? liveSelection(selection, draft) : null;
  const selected = selecting ? selectedBlock(selection, draft) : null;
  const choose = (blockId: string) => setSelection((s) => selectBlock(s, blockId));
  const letGo = () => setSelection((s) => escapeSelection(s));
  /** Escape on the page: as letGo, and when the block goes, the keyboard goes back to its place in the list. */
  const letGoFromPage = () => {
    if (sel && !sel.asking) focusNext.current = { to: "pick", blockId: sel.blockId };
    letGo();
  };
  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const root = rootRef.current;
    if (!root) return;
    if (want.to === "bar") {
      root.querySelector<HTMLElement>(`[data-yge-block="${want.blockId}"] .yge-bar button`)?.focus();
      return;
    }
    // Only when the keyboard was on the bar that went; someone typing in the block keeps their place.
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) root.querySelector<HTMLElement>(`[data-yge-pick="${want.blockId}"]`)?.focus();
  });

  /** A change to the draft: kept for Undo and saved once typing stops. Typing in one field joins one step. */
  function change(nextDraft: PageDraft, joinKey: string | null = null) {
    if (!canChange || nextDraft === draft) return;
    setHistory((h) => recordChange(h, nextDraft, Date.now(), joinKey));
    autosave.edited(nextDraft);
  }

  function step(kind: "undo" | "redo") {
    if (!canChange) return;
    const moved = kind === "undo" ? undo(history) : redo(history);
    if (moved === history) return;
    setHistory(moved);
    autosave.edited(moved.present);
  }

  // Ctrl or Cmd Z is the editor's own Undo, before a field's own undo sees it: anywhere in the
  // editor, or with nothing focused. A field elsewhere on the screen keeps its own.
  const rootRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!canChange) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const kind = undoKey(e);
      if (!kind) return;
      const target = e.target instanceof Node ? e.target : null;
      // The ask box keeps its own Undo for what is typed in it.
      if (target instanceof Element && target.closest("[data-yge-own-undo]")) return;
      const here = target === null || target === document.body || target === document.documentElement || !!rootRef.current?.contains(target);
      if (!here) return;
      e.preventDefault();
      stepRef.current(kind);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [canChange]);

  // The canvas column's width, so a desktop page is laid out wide and zoomed to fit.
  const canvasRef = useRef<HTMLDivElement>(null);
  const [column, setColumn] = useState(0);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver((entries) => setColumn(Math.floor(entries[0]?.contentRect.width ?? 0)));
    seen.observe(el);
    return () => seen.disconnect();
  }, [editing]);

  const on: PanelActions = {
    field: (blockId, path, text) => change(setField(draft, blockId, path, text), `${blockId}.${path}`),
    hidden: (kind, hidden) => change(setHidden(draft, kind, hidden)),
    addQuote: () => change(addQuote(draft)),
    removeQuote: (i) => change(removeQuote(draft, i)),
    addQuestion: () => change(addQuestion(draft)),
    removeQuestion: (i) => change(removeQuestion(draft, i)),
  };

  const edit: BlockEdit = (f) => (
    <EditableText
      value={f.value}
      label={f.label}
      max={f.max}
      multiline={f.multiline}
      invalid={autosave.problems.some((p) => p.blockId === f.blockId && p.path === f.path)}
      onChange={(text) => on.field(f.blockId, f.path, text)}
    />
  );

  function done() {
    autosave.flush();
    setEditing(false);
  }

  async function send(path: string, body: unknown, after: (n: number) => string) {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const res = await fetch(`${api}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; page?: View; version?: number; checks?: PageCheck[] } | null;
    setBusy(false);
    setDialog(null);
    if (res?.ok && out?.page && out.version) {
      setView(out.page);
      // A restore brings back an earlier draft; a publish keeps this one. Either way the draft
      // changed on the server, so saving starts again from it.
      if (path === "restore") setHistory(startHistory(out.page.draft));
      autosave.reset(out.page.updatedAt, path === "restore" ? out.page.draft : draft);
      // A save from another tab landed mid publish: the version holds these words, and theirs
      // stay the draft, so this tab stops saving over them.
      if (path === "publish" && out.page.draftChanged) autosave.conflict();
      setNotice(after(out.version));
      router.refresh();
      return;
    }
    // Someone saved, published or restored since this draft was read: say so as a save would,
    // so nobody publishes words they haven't seen.
    if (out?.error === "draft_changed") {
      autosave.conflict();
      return;
    }
    if (out?.error === "checks_failed" && out.checks) setView((v) => ({ ...v, checks: out.checks! }));
    setProblem(sitePageError(out?.error, one));
  }

  /** Pick a block in the Blocks list: selected, and brought into view on the page. */
  function pick(blockId: string) {
    choose(blockId);
    focusNext.current = { to: "bar", blockId };
    canvasRef.current?.querySelector(`[data-yge-block="${blockId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  /**
   * Ask Vizzy about one block: wait for every change to save, so Vizzy reads what the person sees,
   * then ask in the Vizzy panel, which opens. The page stays editable meanwhile.
   */
  function askAbout(block: Block, text: string) {
    const idea = vizzy?.idea ?? "";
    return askAfterSave({
      text,
      whenSaved: autosave.whenSaved,
      send: (words) => shell?.ask(words),
      words: (ask) => EDITOR_WORDS.askWords(SITE_EDITOR_WORDS.blocks[block.kind], idea, ask),
    });
  }

  /**
   * Ask from a block's bar. The ask can finish after the person moved on, so its outcome is tied to
   * its block: it closes only that block's box, and says why it didn't go in that box while it is
   * still open, else as the page's line.
   */
  async function askFromBar(block: Block, text: string): Promise<AskOutcome> {
    setAskProblem(null);
    const outcome = await askAbout(block, text);
    if (outcome === "asked") setSelection((s) => setAskingFor(s, block.id, false));
    else if (outcome !== "empty") {
      const now = selectionRef.current;
      const line = EDITOR_WORDS.notSaved[outcome];
      if (now?.blockId === block.id && now.asking) setAskProblem({ blockId: block.id, text: line });
      else setProblem(line);
    }
    return outcome;
  }

  /** Fix with Vizzy on a check: asks about its block as Ask does, and says so when the ask can't go. */
  async function fixWithVizzy(check: PageCheck, block: Block) {
    setFixing((f) => new Set(f).add(block.id));
    setProblem(null);
    const outcome = await askAbout(block, EDITOR_WORDS.fixAsk(check.message));
    setFixing((f) => {
      const left = new Set(f);
      left.delete(block.id);
      return left;
    });
    if (outcome !== "asked" && outcome !== "empty") setProblem(EDITOR_WORDS.notSaved[outcome]);
  }
  const canFix = vizzy !== null && shell !== null && canEdit && !view.takenDown;

  const frameBlock = selecting
    ? (block: Block, node: ReactNode) => {
        const on = sel?.blockId === block.id;
        const bar =
          on && vizzy ? (
            <AskBlock
              blockId={block.id}
              blockName={SITE_EDITOR_WORDS.blocks[block.kind]}
              credits={vizzy.credits}
              asking={sel?.asking ?? false}
              problem={askProblem?.blockId === block.id ? askProblem.text : null}
              onAsking={(open) => {
                setAskProblem(null);
                setSelection((s) => setAskingFor(s, block.id, open));
              }}
              onAsk={(text) => askFromBar(block, text)}
            />
          ) : undefined;
        return (
          <BlockFrame block={block} selected={on} onSelect={choose} onEscape={letGoFromPage} bar={bar}>
            {node}
          </BlockFrame>
        );
      }
    : undefined;

  const status = autosave.state.status;
  const frame = frameFor(device, column);
  const page = (
    <BlockPage
      draft={draft}
      tokens={parts.tokens[draft.look]}
      locale={parts.locale}
      dir={parts.dir}
      brandName={parts.brandName}
      t={(key) => parts.words[key] ?? key}
      count={parts.count}
      notes={parts.notes}
      form={parts.form}
      footer={parts.footer}
      edit={canChange ? edit : undefined}
      frame={frameBlock}
    />
  );

  return (
    <div ref={rootRef} className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">{SITE_PAGE_WORDS.viewTitle}</h2>
          <p className="text-sm text-neutral-500">{editing ? SITE_EDITOR_WORDS.intro : sitePageLine(SITE_PAGE_WORDS.viewIntro, { one })}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Badge tone={view.liveVersion ? "green" : "neutral"}>{view.liveVersion ? sitePageLine(SITE_PAGE_WORDS.live, { n: view.liveVersion }) : SITE_PAGE_WORDS.notLive}</Badge>
            {view.liveVersion && view.draftChanged ? <Badge tone="amber">{SITE_PAGE_WORDS.draftChanged}</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && !editing ? (
            <Button onClick={() => setEditing(true)} disabled={conflict}>
              {SITE_PAGE_WORDS.edit}
            </Button>
          ) : null}
          <a href={previewUrl} target="_blank" rel="noopener" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
            {SITE_PAGE_WORDS.preview}
          </a>
          {canEdit ? (
            <Button tone="primary" disabled={locked || stops || !allSaved} title={allSaved ? undefined : SITE_EDITOR_WORDS.publishWaits} onClick={() => setDialog({ kind: "publish" })}>
              {SITE_PAGE_WORDS.publish}
            </Button>
          ) : null}
        </div>
      </div>

      {!canEdit ? <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.memberNote}</p> : null}
      {view.takenDown ? <Banner tone="err">{SITE_PAGE_WORDS.takenDown}</Banner> : null}
      {conflict ? (
        <div className="flex flex-wrap items-center gap-3">
          <Banner tone="err">{SITE_EDITOR_WORDS.conflict}</Banner>
          <Button onClick={() => window.location.reload()}>{SITE_EDITOR_WORDS.reload}</Button>
        </div>
      ) : null}
      {editing && status === "failed" ? <Banner tone="err">{SITE_EDITOR_WORDS.failed}</Banner> : null}
      {editing && status === "invalid" ? <Banner tone="err">{SITE_EDITOR_WORDS.invalid}</Banner> : null}
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {problem ? <Banner tone="err">{problem}</Banner> : null}

      {dialog?.kind === "publish" ? (
        <div role="dialog" aria-labelledby="publish-title" className="space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
          <h3 id="publish-title" className="text-sm font-semibold">
            {sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: next })}
          </h3>
          <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishLine, { address })}</p>
          {!view.liveVersion ? <p className="text-sm">{SITE_PAGE_WORDS.publishFirst}</p> : null}
          {view.exploring ? <p className="text-sm">{sitePageLine(SITE_PAGE_WORDS.publishTesting, { one })}</p> : null}
          <div className="flex gap-2 pt-1">
            <Button tone="primary" disabled={busy || !allSaved} onClick={() => send("publish", { expectVersion: view.liveVersion ?? 0, expectUpdatedAt: autosave.state.updatedAt }, (n) => sitePageLine(SITE_PAGE_WORDS.published, { n }))}>
              {busy ? SITE_PAGE_WORDS.publishing : SITE_PAGE_WORDS.publish}
            </Button>
            <Button onClick={() => setDialog(null)}>{SITE_PAGE_WORDS.cancel}</Button>
          </div>
        </div>
      ) : null}

      <Section title={SITE_PAGE_WORDS.checks}>
        {view.checks.length === 0 ? (
          <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.checksNone}</p>
        ) : (
          <ul className="space-y-2">
            {view.checks.map((c, i) => {
              const block = canFix ? blockToFix(c, draft) : null;
              return <CheckRow key={`${c.code}-${i}`} check={c} fix={block ? () => void fixWithVizzy(c, block) : undefined} fixing={block !== null && fixing.has(block.id)} />;
            })}
          </ul>
        )}
      </Section>

      {editing ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="primary" onClick={done}>
              {SITE_EDITOR_WORDS.done}
            </Button>
            <Button onClick={() => step("undo")} disabled={!canChange || !canUndo(history)}>
              {SITE_EDITOR_WORDS.undo}
            </Button>
            <Button onClick={() => step("redo")} disabled={!canChange || !canRedo(history)}>
              {SITE_EDITOR_WORDS.redo}
            </Button>
            <span className="text-sm text-neutral-500" aria-live="polite">
              {saveLine(status)}
            </span>
            <span className="ml-auto">
              <DeviceToggle value={device} onChange={setDevice} />
            </span>
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            {/* While a block can be selected, room above the page for the first block's name and bar (Bold's page starts at its top). */}
            <div ref={canvasRef} className={`max-h-[80vh] overflow-auto rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900${selecting ? " pt-6" : ""}`}>
              <style>{EDITOR_CSS}</style>
              {selecting ? <style>{FRAME_CSS}</style> : null}
              <div className="mx-auto" style={frame.width ? { width: frame.width, zoom: frame.zoom } : undefined}>
                {page}
              </div>
            </div>
            <div className="space-y-4 lg:max-h-[80vh] lg:overflow-auto lg:pr-1">
              {selecting ? <BlockPicker draft={draft} selectedId={sel?.blockId ?? null} onSelect={pick} onEscape={letGo} /> : null}
              <span className="sr-only" aria-live="polite">
                {selected ? SITE_EDITOR_WORDS.selectedLine(SITE_EDITOR_WORDS.blocks[selected.kind]) : ""}
              </span>
              <LookPicker value={draft.look} tokens={parts.tokens} onChange={(key: PageLookKey) => change(setLook(draft, key))} disabled={!canChange} />
              <fieldset disabled={!canChange} className="min-w-0">
                <BlockPanel draft={draft} problems={autosave.problems} on={on} />
              </fieldset>
            </div>
          </div>
        </div>
      ) : (
        <div {...INERT} aria-hidden="true" className="max-h-[720px] overflow-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          {page}
        </div>
      )}

      <Section title={SITE_PAGE_WORDS.versions}>
        {view.versions.length === 0 ? (
          <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.versionsNone}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {view.versions.map((v) => (
              <li key={v.number} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {sitePageLine(SITE_PAGE_WORDS.versionLine, { n: v.number })} · {versionDay(v.publishedAt)}
                  {v.restoredFrom ? ` · ${sitePageLine(SITE_PAGE_WORDS.restoredFrom, { n: v.restoredFrom })}` : ""}
                  {v.draftedByVizzy ? ` · ${SITE_PAGE_WORDS.draftedByVizzy}` : ""}
                </span>
                {v.number === view.liveVersion ? (
                  <Badge tone="green">{SITE_PAGE_WORDS.liveBadge}</Badge>
                ) : canEdit ? (
                  <Button disabled={locked || !allSaved} onClick={() => setDialog({ kind: "restore", version: v.number })}>
                    {SITE_PAGE_WORDS.restore}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {dialog?.kind === "restore" ? (
          <div role="dialog" aria-labelledby="restore-title" className="mt-3 space-y-2 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
            <h3 id="restore-title" className="text-sm font-semibold">
              {sitePageLine(SITE_PAGE_WORDS.restoreTitle, { n: dialog.version })}
            </h3>
            <p className="text-sm">{SITE_PAGE_WORDS.restoreLine}</p>
            <div className="flex gap-2 pt-1">
              <Button tone="primary" disabled={busy || !allSaved} onClick={() => send("restore", { version: dialog.version, expectVersion: view.liveVersion ?? 0, expectUpdatedAt: autosave.state.updatedAt }, (n) => sitePageLine(SITE_PAGE_WORDS.restored, { n }))}>
                {SITE_PAGE_WORDS.restore}
              </Button>
              <Button onClick={() => setDialog(null)}>{SITE_PAGE_WORDS.cancel}</Button>
            </div>
          </div>
        ) : null}
      </Section>
    </div>
  );
}
