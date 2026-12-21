"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Minus, Plus, X } from "lucide-react";
import { BlockPage } from "@/components/sites/blocks/BlockPage";
import { INERT } from "@/components/sites/blocks/inert";
import type { DraftPageParts } from "@/components/sites/blocks/types";
import { AskBlock } from "@/components/sites/editor/AskBlock";
import { askAfterSave, blockToFix, type AskOutcome } from "@/components/sites/editor/askFlow";
import { isAllSaved } from "@/components/sites/editor/autosave";
import { BlockFrame, FRAME_CSS } from "@/components/sites/editor/BlockFrame";
import { canvasBarCss, canvasFrame, zoomIn, zoomOut, zoomPercent, ZOOM_STEPS, type CanvasZoom } from "@/components/sites/editor/canvasFrame";
import { DeviceToggle, type Device } from "@/components/sites/editor/DeviceToggle";
import { FORM_BUTTON_CSS } from "@/components/sites/editor/EditableText";
import { setLook } from "@/components/sites/editor/draftEdits";
import { barParts, escapeSelection, liveSelection, selectBlock, selectedBlock, setAskingFor, type Selection } from "@/components/sites/editor/selection";
import { useDraftAutosave } from "@/components/sites/editor/useDraftAutosave";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { PAGE_LOOK_WORDS } from "@/lib/looks/words";
import type { PagePictures } from "@/lib/sites/blocks/pictures";
import { isVizzyBlockKind, type Block } from "@/lib/sites/blocks/schema";
import { ideaPageHref } from "@/lib/sites/canvas";
import type { SitePageView as View } from "@/lib/sites/pages/admin";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { canvasLine, SITE_CANVAS_WORDS as W, SITE_EDITOR_WORDS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import type { PageCheck } from "@/lib/types/sitePage";
import { editorHears } from "../chat/cardData";
import { useShell } from "../nav/ShellProvider";
import { Badge, Banner, Button } from "../connect/ui";
import { CheckRow } from "./ChecksList";
import { DraftSaved } from "./DraftSaved";
import { PublishDialog } from "./PublishDialog";
import { sitePageError } from "./SitePageCard";

/** How long after opening the canvas reads the draft once more, for a save still landing from the page it came from. */
export const REREAD_MS = 1500;

const quiet =
  "inline-flex items-center gap-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";

/**
 * An idea's page canvas (SITES_CANVAS_ENABLED): the draft at full size in the main pane, beside the
 * Vizzy panel. Desktop, Tablet and Phone sizes, zoom out, zoom in and Fit, the look, the saved line,
 * Preview and Publish. Where Vizzy can change this page, clicking a block selects it and its bar
 * asks Vizzy about it, as in the editor, and Vizzy's changes show as they land. Changing words by
 * hand stays in the editor: Edit by hand opens it. ✕ or Escape goes back to where it was opened.
 *
 * The page is a preview: its forms are out of reach and its links don't go anywhere. The look is
 * the one change made here, and it saves as the editor's changes do; Publish waits until it has.
 * A selected block's bar and ask box stay full size whatever the zoom.
 */
export function PageCanvas({
  initial,
  parts,
  idea,
  one,
  canEdit,
  address,
  previewUrl,
  back,
  vizzy = null,
}: {
  initial: View;
  /** What the draft is drawn with, worked out on the server. */
  parts: DraftPageParts;
  /** The idea's name, for the canvas's title. */
  idea: string;
  one: string;
  canEdit: boolean;
  address: string;
  previewUrl: string;
  /** Where ✕ and Escape go: an admin page, checked on the server. */
  back: string;
  /** Where Vizzy can change this page: the idea's name for what Ask sends, and what a block change costs. */
  vizzy?: { idea: string; credits: number } | null;
}) {
  const router = useRouter();
  const shell = useShell();
  const [view, setView] = useState(initial);
  const [draft, setDraft] = useState(initial.draft);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Every page picture the server has sent, so a draft Vizzy changed still draws the ones it kept.
  const [pictures, setPictures] = useState<PagePictures>(() => initial.pictures ?? {});
  useEffect(() => {
    if (view.pictures) setPictures((p) => ({ ...p, ...view.pictures }));
  }, [view.pictures]);
  const [device, setDevice] = useState<Device>("desktop");
  const [zoom, setZoom] = useState<CanvasZoom>("fit");
  const [publishing, setPublishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [askProblem, setAskProblem] = useState<{ blockId: string; text: string } | null>(null);
  // What each block's ask box holds, and whether its ask waits on a save: kept here, so a box drawn
  // again (the frames come off while a publish is on its way) keeps its words.
  const [askBoxes, setAskBoxes] = useState<Record<string, { text: string; busy: boolean }>>({});
  const askBoxOf = (blockId: string) => askBoxes[blockId] ?? { text: "", busy: false };
  const setAskBox = (blockId: string, part: Partial<{ text: string; busy: boolean }>) =>
    setAskBoxes((boxes) => ({ ...boxes, [blockId]: { ...(boxes[blockId] ?? { text: "", busy: false }), ...part } }));
  // A block that left the page (Vizzy's change took it off): its selection, its ask box and its
  // problem line go with it, so a block added back with the same id starts afresh.
  const onPage = useRef(new Set(initial.draft.blocks.map((b) => b.id)));
  useEffect(() => {
    const now = new Set(draft.blocks.map((b) => b.id));
    const gone = [...onPage.current].filter((id) => !now.has(id));
    onPage.current = now;
    if (gone.length === 0) return;
    setAskBoxes((boxes) => Object.fromEntries(Object.entries(boxes).filter(([id]) => !gone.includes(id))));
    setSelection((s) => (s && gone.includes(s.blockId) ? null : s));
    setAskProblem((p) => (p && gone.includes(p.blockId) ? null : p));
  }, [draft]);
  const [fixing, setFixing] = useState<ReadonlySet<string>>(() => new Set());

  const api = `/api/admin/campaigns/${encodeURIComponent(view.campaignId)}/site-page`;
  const autosave = useDraftAutosave({
    api,
    updatedAt: initial.updatedAt,
    onSaved: (saved) => setView((v) => ({ ...v, checks: saved.checks, draftChanged: saved.draftChanged, updatedAt: saved.updatedAt })),
  });
  const status = autosave.state.status;
  const conflict = status === "conflict";
  const allSaved = isAllSaved(autosave.state);
  const canChange = canEdit && !conflict && !busy;
  const stops = view.checks.some((c) => c.stops);

  // Vizzy saved this idea's page in the chat: the canvas reads it again and shows it, unless a look
  // change still waits to save or a publish is open or on its way. Then a line says so, and Publish
  // still refuses a draft the person hasn't seen.
  const saveStateRef = useRef(autosave.state);
  saveStateRef.current = autosave.state;
  const holdRef = useRef(false);
  holdRef.current = publishing || busy;
  const adoptRef = useRef<(quiet?: boolean) => Promise<void>>(async () => undefined);
  adoptRef.current = async (quiet = false) => {
    const base = saveStateRef.current.updatedAt;
    const res = await fetch(api, { cache: "no-store" }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { page?: View | null } | null;
    if (!res?.ok || !out?.page) return;
    if (out.page.updatedAt === saveStateRef.current.updatedAt) return;
    if (holdRef.current || !isAllSaved(saveStateRef.current) || saveStateRef.current.updatedAt !== base) {
      if (!quiet) setNotice(W.waiting);
      return;
    }
    setView(out.page);
    setDraft(out.page.draft);
    autosave.reset(out.page.updatedAt, out.page.draft);
    if (!quiet) setNotice(W.adopted);
  };
  // Opened straight from the editor (Vizzy's card), the editor's last save can land just after this
  // page read the draft: read it once more a moment later, and take it quietly while nothing waits.
  useEffect(() => {
    const later = setTimeout(() => void adoptRef.current(true), REREAD_MS);
    return () => clearTimeout(later);
  }, []);
  const subscribe = shell?.onCanvasSaved ?? null;
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((card) => {
      if (editorHears(card, initial.campaignId)) void adoptRef.current();
    });
  }, [subscribe, initial.campaignId]);

  /** The look, from the Look list: drawn at once and saved as the editor saves. */
  function pickLook(key: PageLookKey) {
    if (!canChange || key === draft.look) return;
    const next = setLook(draft, key);
    setDraft(next);
    autosave.edited(next);
  }

  /** Leave for another page once the look has saved, so the page there reads the draft as it is. */
  function leave(href: string) {
    void autosave.whenSaved().finally(() => router.push(href));
  }
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const onLeave = (href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    leave(href);
  };

  // Selecting a block, where Vizzy can change this page: its bar asks Vizzy about it.
  const selecting = canEdit && vizzy !== null && shell !== null && !conflict && !busy;
  const sel = selecting ? liveSelection(selection, draft) : null;
  const selected = selecting ? selectedBlock(selection, draft) : null;
  const selectionRef = useRef(sel);
  selectionRef.current = sel;
  const choose = (blockId: string) => setSelection((s) => selectBlock(s, blockId));
  const letGo = () => setSelection((s) => escapeSelection(s));

  // Escape closes the canvas: an open Publish first, then a selected block is let go, then back to
  // where it was opened. Only from the canvas itself, so the Vizzy panel and ⌘K keep their own. The
  // canvas takes the keyboard when it opens with nothing else holding it, and a click anywhere on it
  // gives it back.
  const rootRef = useRef<HTMLDivElement>(null);
  const publishingRef = useRef(publishing);
  publishingRef.current = publishing;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Only with the keyboard on the canvas: Escape typed with it on the page's start (after a click
      // on plain words in the Vizzy panel or the How to drawer) is theirs.
      const target = e.target instanceof Node ? e.target : null;
      if (!target || !rootRef.current?.contains(target)) return;
      if (publishingRef.current) {
        setPublishing(false);
        return;
      }
      if (selectionRef.current) {
        setSelection((s) => escapeSelection(s));
        return;
      }
      leaveRef.current(back);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [back]);
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) rootRef.current?.focus({ preventScroll: true });
  }, []);

  /** Ask Vizzy about one block, once the look has saved, so Vizzy reads what the person sees. */
  function askAbout(block: Block, text: string) {
    return askAfterSave({
      text,
      wanted: () => draftRef.current.blocks.some((b) => b.id === block.id),
      whenSaved: autosave.whenSaved,
      send: (words) => shell?.ask(words),
      words: (ask) => EDITOR_WORDS.askWords(SITE_EDITOR_WORDS.blocks[block.kind], vizzy?.idea ?? "", ask),
    });
  }

  async function askFromBar(block: Block, text: string): Promise<AskOutcome> {
    setAskProblem(null);
    setAskBox(block.id, { busy: true });
    const outcome = await askAbout(block, text);
    setAskBox(block.id, outcome === "asked" ? { busy: false, text: "" } : { busy: false });
    if (outcome === "asked") setSelection((s) => setAskingFor(s, block.id, false));
    else if (outcome !== "empty" && outcome !== "cancelled") setAskProblem({ blockId: block.id, text: EDITOR_WORDS.notSaved[outcome] });
    return outcome;
  }

  /** Fix with Vizzy on a check: asks about its block as Ask does. */
  async function fixWithVizzy(check: PageCheck, block: Block) {
    setFixing((f) => new Set(f).add(block.id));
    setProblem(null);
    const outcome = await askAbout(block, EDITOR_WORDS.fixAsk(check.message));
    setFixing((f) => {
      const left = new Set(f);
      left.delete(block.id);
      return left;
    });
    if (outcome !== "asked" && outcome !== "empty" && outcome !== "cancelled") setProblem(EDITOR_WORDS.notSaved[outcome]);
  }
  const canFix = vizzy !== null && shell !== null && canEdit && !view.takenDown;

  async function publish() {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const res = await fetch(`${api}/publish`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectVersion: view.liveVersion ?? 0, expectUpdatedAt: autosave.state.updatedAt }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; page?: View; version?: number; checks?: PageCheck[] } | null;
    setBusy(false);
    setPublishing(false);
    if (res?.ok && out?.page && out.version) {
      setView(out.page);
      autosave.reset(out.page.updatedAt, draftRef.current);
      // A save from another tab landed mid publish: the version holds these words, and theirs stay
      // the draft, so this tab stops saving over them.
      if (out.page.draftChanged) autosave.conflict();
      setNotice(sitePageLine(SITE_PAGE_WORDS.published, { n: out.version }));
      router.refresh();
      return;
    }
    if (out?.error === "draft_changed") {
      autosave.conflict();
      return;
    }
    if (out?.error === "checks_failed" && out.checks) setView((v) => ({ ...v, checks: out.checks! }));
    setProblem(sitePageError(out?.error, one));
  }

  // The pane's width, so Fit zooms the page to it.
  const stageRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState(0);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver((entries) => setPane(Math.floor(entries[0]?.contentRect.width ?? 0)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const frame = canvasFrame(device, pane, zoom);

  // A preview: a link on the page goes nowhere from here.
  const stayHere = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest("a[href]")) e.preventDefault();
  };

  const frameBlock = selecting
    ? (block: Block, node: ReactNode) => {
        const on = sel?.blockId === block.id;
        const has = barParts({ block, full: false, vizzy: true, shell: true });
        const bar =
          on && has.ask && vizzy ? (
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
              kept={{ ...askBoxOf(block.id), setText: (text) => setAskBox(block.id, { text }) }}
            />
          ) : undefined;
        return (
          <BlockFrame block={block} selected={on} onSelect={choose} onEscape={letGo} bar={bar}>
            {node}
          </BlockFrame>
        );
      }
    : undefined;

  const outOfReach = (node: ReactNode) => <div {...INERT}>{node}</div>;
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
      form={outOfReach(parts.form)}
      status={parts.status ? { link: outOfReach(parts.status.link), open: outOfReach(parts.status.open) } : null}
      leaderboard={parts.leaderboard}
      pictures={pictures}
      footer={parts.footer}
      frame={frameBlock}
    />
  );
  const editHref = `${ideaPageHref(view.campaignId)}?edit=1`;

  return (
    <div ref={rootRef} tabIndex={-1} data-yge-canvas="" className="-mx-6 -my-6 flex h-[calc(100dvh-3rem)] min-h-[480px] flex-col outline-none">
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 bg-white px-4 py-2 dark:border-neutral-800 dark:bg-neutral-950">
        <Link href={back} onClick={onLeave(back)} aria-label={W.close} title={W.closeHint} className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-900 dark:hover:text-white" data-yge-canvas-close="">
          <X size={18} aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold">{canvasLine(W.title, { idea })}</h1>
        <DeviceToggle value={device} onChange={setDevice} tablet />
        {canEdit ? (
          <label className="flex items-center gap-1.5 text-sm">
            <span className="text-neutral-500">{W.look}</span>
            <select
              value={draft.look}
              onChange={(e) => pickLook(e.target.value as PageLookKey)}
              disabled={!canChange}
              data-yge-canvas-look=""
              className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"
            >
              {PAGE_LOOK_KEYS.map((key) => (
                <option key={key} value={key}>
                  {PAGE_LOOK_WORDS[key].label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Badge tone={view.liveVersion ? "green" : "neutral"}>{view.liveVersion ? sitePageLine(SITE_PAGE_WORDS.live, { n: view.liveVersion }) : SITE_PAGE_WORDS.notLive}</Badge>
          <DraftSaved updatedAt={view.updatedAt} />
          {canEdit && vizzy && shell && !shell.vizzyOpen ? (
            <button type="button" className={quiet} onClick={() => shell.setVizzyOpen(true)}>
              {W.askVizzy}
            </button>
          ) : null}
          {canEdit ? (
            <Link href={editHref} onClick={onLeave(editHref)} className={quiet} data-yge-canvas-edit="">
              {W.editByHand}
            </Link>
          ) : null}
          <a href={previewUrl} target="_blank" rel="noopener" className={quiet}>
            {SITE_PAGE_WORDS.preview}
          </a>
          {canEdit ? (
            <Button tone="primary" disabled={busy || view.takenDown || stops || !allSaved} title={allSaved ? undefined : SITE_EDITOR_WORDS.publishWaits} onClick={() => setPublishing(true)}>
              {SITE_PAGE_WORDS.publish}
            </Button>
          ) : null}
        </span>
      </div>

      <div className="space-y-2 px-4 pt-2 empty:hidden">
        {!canEdit ? <p className="text-sm text-neutral-500">{SITE_PAGE_WORDS.memberNote}</p> : null}
        {view.takenDown ? <Banner tone="err">{SITE_PAGE_WORDS.takenDown}</Banner> : null}
        {conflict ? (
          <div className="flex flex-wrap items-center gap-3">
            <Banner tone="err">{SITE_EDITOR_WORDS.conflict}</Banner>
            <Button onClick={() => window.location.reload()} data-yge-reload="">
              {SITE_EDITOR_WORDS.reload}
            </Button>
          </div>
        ) : null}
        {status === "failed" ? <Banner tone="err">{SITE_EDITOR_WORDS.failed}</Banner> : null}
        {notice ? <Banner tone="ok">{notice}</Banner> : null}
        {problem ? <Banner tone="err">{problem}</Banner> : null}
        {publishing ? (
          <PublishDialog
            next={(view.liveVersion ?? 0) + 1}
            address={address}
            one={one}
            firstTime={!view.liveVersion}
            exploring={view.exploring}
            busy={busy}
            allSaved={allSaved}
            onPublish={() => void publish()}
            onCancel={() => setPublishing(false)}
          />
        ) : null}
        {view.checks.length > 0 ? (
          <details className="rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800" data-yge-canvas-checks="">
            <summary className={`cursor-pointer text-sm font-medium ${stops ? "text-red-700 dark:text-red-400" : ""}`}>{W.checks(view.checks.length)}</summary>
            <ul className="mt-2 space-y-2">
              {view.checks.map((c, i) => {
                const block = canFix ? blockToFix(c, draft) : null;
                return <CheckRow key={`${c.code}-${i}`} check={c} fix={block ? () => void fixWithVizzy(c, block) : undefined} fixing={block !== null && fixing.has(block.id)} />;
              })}
            </ul>
          </details>
        ) : null}
      </div>

      {/* Room above the page, outside its zoom, for the first block's name and bar, which stay full size. */}
      {/* Reached by Tab, and kept after a click on the page, so the arrow keys and Page Down scroll it. */}
      <div
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label={canvasLine(W.title, { idea })}
        onClickCapture={stayHere}
        className="min-h-0 flex-1 overflow-auto bg-neutral-100 pt-6 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 dark:bg-neutral-900"
        data-yge-canvas-stage=""
      >
        <style>{FORM_BUTTON_CSS + (selecting ? FRAME_CSS + canvasBarCss(frame.zoom) : "")}</style>
        <div className="mx-auto mb-6 mt-2 bg-white shadow-sm" style={{ width: frame.width, zoom: frame.zoom }} data-yge-canvas-page="">
          {/* The same element either way, so a pause in selecting (a publish on its way) draws as little again as it can. */}
          <div {...(selecting ? {} : INERT)}>{page}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 bg-white px-4 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-950">
        <span className="min-w-0 flex-1 truncate text-neutral-500" aria-live="polite" data-yge-canvas-line="">
          {selected
            ? canvasLine(isVizzyBlockKind(selected.kind) ? W.selected : W.byHand, { block: SITE_EDITOR_WORDS.blocks[selected.kind] })
            : selecting
              ? W.pick
              : W.previewNote}
        </span>
        <div role="group" aria-label={W.zoom} className="inline-flex items-center gap-1">
          <button type="button" className={quiet} aria-label={W.zoomOut} onClick={() => setZoom(zoomOut(frame.zoom))} disabled={frame.zoom <= ZOOM_STEPS[0]} data-yge-zoom="out">
            <Minus size={14} aria-hidden="true" />
          </button>
          <span className="w-12 text-center tabular-nums" data-yge-zoom-at="">
            {canvasLine(W.zoomAt, { n: zoomPercent(frame.zoom) })}
          </span>
          <button type="button" className={quiet} aria-label={W.zoomIn} onClick={() => setZoom(zoomIn(frame.zoom))} disabled={frame.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]!} data-yge-zoom="in">
            <Plus size={14} aria-hidden="true" />
          </button>
          <button type="button" className={quiet} aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")} data-yge-zoom="fit">
            {W.fit}
          </button>
        </div>
      </div>
    </div>
  );
}
