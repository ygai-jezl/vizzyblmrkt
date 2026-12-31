"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BlockPage } from "@/components/sites/blocks/BlockPage";
import type { BlockEdit } from "@/components/sites/blocks/edit";
import { INERT } from "@/components/sites/blocks/inert";
import type { DraftPageParts } from "@/components/sites/blocks/types";
import { isAllSaved, type SaveStatus } from "@/components/sites/editor/autosave";
import { AskBlock } from "@/components/sites/editor/AskBlock";
import { askAfterSave, type AskOutcome } from "@/components/sites/editor/askFlow";
import { BlockFrame, FRAME_CSS } from "@/components/sites/editor/BlockFrame";
import { BlockPanel, type PanelActions } from "@/components/sites/editor/BlockPanel";
import { BlockPicker } from "@/components/sites/editor/BlockPicker";
import { BlockTools, ToolBar, type Tool } from "@/components/sites/editor/BlockTools";
import { AddBlockDrawer } from "@/components/sites/editor/AddBlockDrawer";
import { movedLine, stepLine } from "@/components/sites/editor/arrange";
import { DeviceToggle, frameFor, type Device } from "@/components/sites/editor/DeviceToggle";
import { addEntry, addQuestion, addQuote, moveEntryUp, removeEntry, removeQuestion, removeQuote, setField, setHidden, setLook, setPicture } from "@/components/sites/editor/draftEdits";
import { EDITOR_CSS, EditableText, readyToType } from "@/components/sites/editor/EditableText";
import { LookPicker } from "@/components/sites/editor/LookPicker";
import { PicturePicker } from "@/components/sites/editor/PicturePicker";
import { barParts, escapeSelection, liveSelection, selectBlock, selectedBlock, selectingOn, setAskingFor, type Selection } from "@/components/sites/editor/selection";
import { adoptFromServer, canRedo, canUndo, recordChange, redo, startHistory, undo, undoKey, type History } from "@/components/sites/editor/undo";
import { useDraftAutosave } from "@/components/sites/editor/useDraftAutosave";
import type { PageLookKey } from "@/lib/looks/keys";
import type { Picture } from "@/lib/sites/blocks/schema";
import type { PagePictureChoice, PagePictures } from "@/lib/sites/blocks/pictures";
import { startingBlock } from "@/lib/sites/blocks/starting";
import { addBlock, freeBlockId, moveBlock, moveBy, removeBlock, setHidden as setBlockHidden } from "@/lib/sites/blocks/order";
import { pictureIdsOf, type Block, type HideableKind, type PageDraft } from "@/lib/sites/blocks/schema";
import type { SitePageVersionView, SitePageView as View } from "@/lib/sites/pages/admin";
import type { PageCheck } from "@/lib/types/sitePage";
import { SITE_CANVAS_WORDS, SITE_EDITOR_WORDS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { EDITOR_WORDS } from "@/lib/sites/vizzy/words";
import { editorHears } from "../chat/cardData";
import { useShell } from "../nav/ShellProvider";
import { Badge, Banner, Button } from "../connect/ui";
import { ChecksList } from "./ChecksList";
import { DraftSaved } from "./DraftSaved";
import { PublishDialog } from "./PublishDialog";
import { sitePageError } from "./SitePageCard";
import { RestoreDialog, versionShortDay, VersionsTab } from "./VersionsTab";

// A restore opened while looking at a version (from: "view") is drawn under that version.
type Dialog = { kind: "publish" } | { kind: "restore"; version: number; from?: "view"; gone?: number } | null;

/** Whether two drafts hold the same look and words: both come from the same schema, in its order. */
export function sameDraftWords(a: PageDraft, b: PageDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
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
 *
 * The full editor (SITES_FULL_EDITOR_ENABLED) selects blocks with or without Vizzy. The selected
 * one moves with Move up and Move down on its bar, or by its handle in the Blocks list, and hides
 * or comes off the page from its bar; Add a block puts one below it with its starting words. Each
 * change is an Undo step of its own and is said aloud for a screen reader. View on a version draws
 * it read only in place of the draft, with Restore and Back to your draft; the draft waits as it was.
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
  full = false,
  canvas = null,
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
  /** The full editor (SITES_FULL_EDITOR_ENABLED): move blocks, by the bar or by dragging. */
  full?: boolean;
  /** The page canvas's address (SITES_CANVAS_ENABLED), for Open canvas beside Edit page; null without it. */
  canvas?: string | null;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  // Every page picture the page view has sent, so an Undo back to an earlier draft, or a restored
  // one, still draws its pictures.
  const [pictures, setPictures] = useState<PagePictures>(() => initial.pictures ?? {});
  useEffect(() => {
    if (view.pictures) setPictures((p) => ({ ...p, ...view.pictures }));
  }, [view.pictures]);
  // Pictures surely deleted: as the server last said, and any deleted in the picker since. A
  // picture missing only because its read failed isn't here, so the editor never calls it deleted.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set(initial.gonePictures ?? []));
  useEffect(() => {
    const said = view.gonePictures;
    if (said?.length) setGone((g) => new Set([...g, ...said]));
  }, [view.gonePictures]);
  // The block the picture picker is open for (the full editor), and the Choose a picture the
  // keyboard goes back to once it closes.
  const [picking, setPicking] = useState<string | null>(null);
  const backToChoose = useRef<string | null>(null);
  // The version being looked at (the full editor), the one View is fetching, and the View the
  // keyboard goes back to once it closes.
  const [viewing, setViewing] = useState<SitePageVersionView | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const viewingLineRef = useRef<HTMLParagraphElement>(null);
  const backToView = useRef<number | null>(null);
  const [history, setHistory] = useState<History<PageDraft>>(() => startHistory(initial.draft));
  const [editing, setEditing] = useState(canEdit && startEditing);
  const [device, setDevice] = useState<Device>("desktop");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A failed publish, restore or View is said aloud; when the control that asked has gone (a
  // dialog closed), the keyboard lands on the problem too, not on the page's start.
  // Said once: by the keyboard landing on it, or else through the alert line below.
  const problemRef = useRef<HTMLDivElement>(null);
  const [problemSay, setProblemSay] = useState({ say: "", n: 0 });
  useEffect(() => {
    if (!problem) {
      setProblemSay((was) => (was.say ? { say: "", n: was.n + 1 } : was));
      return;
    }
    const at = document.activeElement;
    if (!at || at === document.body) problemRef.current?.focus();
    else setProblemSay((was) => ({ say: problem, n: was.n + 1 }));
  }, [problem]);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [askProblem, setAskProblem] = useState<{ blockId: string; text: string } | null>(null);
  // What each block's ask box holds, and whether its ask waits on a save, in the full editor: kept
  // here, so a box drawn again (the Waitlist moved into or out of the Hero's pair) keeps them.
  const [askBoxes, setAskBoxes] = useState<Record<string, { text: string; busy: boolean }>>({});
  const askBoxOf = (blockId: string) => askBoxes[blockId] ?? { text: "", busy: false };
  // Each ask from a bar holds a ticket for its block. Only taking the block off the page (Remove,
  // or an Undo or Redo that takes it away) tears its tickets up, so an ask still waiting on a save
  // then sends nothing and never touches the box of a block added back in its place. Another ask
  // on the same block never tears up one already waiting.
  const askTickets = useRef(new Map<string, Set<number>>());
  const askSeq = useRef(0);
  const setAskBox = (blockId: string, part: Partial<{ text: string; busy: boolean }>) =>
    setAskBoxes((boxes) => ({ ...boxes, [blockId]: { ...(boxes[blockId] ?? { text: "", busy: false }), ...part } }));
  // The blocks Fix with Vizzy is asking about, each waiting for its own ask.
  const [fixing, setFixing] = useState<ReadonlySet<string>>(() => new Set());
  // Where the keyboard goes after the next render: a picked block's bar, back to the Blocks list
  // when the selected block is let go from its bar, back to the tool that just moved a block, to
  // a new block's first field, to Show on a block just hidden, or to Add a block for one removed.
  // After Undo or Redo it stays where it is, unless what it was on went: then it goes to the
  // block's place in the list, its Show or Remove there, or to Add a block when it left the page.
  const focusNext = useRef<
    | { to: "bar" | "pick" | "field" | "show"; blockId: string }
    | { to: "tool"; blockId: string; tool: Tool }
    | { to: "add"; kind: HideableKind }
    | { to: "kept"; blockId: string; kind: string }
    | null
  >(null);
  // What the last arranging did, for a screen reader: "How it works moved to place 4 of 8, below
  // Waitlist." Each line is drawn anew, so the same words twice are said twice.
  const [arrangedSay, setArrangedSay] = useState({ say: "", n: 0 });
  const sayArranged = (say: string) => setArrangedSay((was) => ({ say, n: was.n + 1 }));
  const api = `/api/admin/campaigns/${encodeURIComponent(view.campaignId)}/site-page`;
  const autosave = useDraftAutosave({
    api,
    updatedAt: initial.updatedAt,
    onSaved: (saved, sent) => {
      setView((v) => ({ ...v, checks: saved.checks, draftChanged: saved.draftChanged, updatedAt: saved.updatedAt }));
      // A picture the checks found deleted (by another admin, say): the panel says so and the
      // canvas stops drawing a copy the browser kept.
      const deleted = saved.checks.flatMap((c) => {
        // Read against the draft that was saved: an Undo meanwhile may have put another picture there.
        const block = c.code === "picture_gone" ? sent.blocks.find((b) => b.id === c.blockId) : undefined;
        return block && (block.kind === "hero" || block.kind === "image_band") && block.picture ? [block.picture.id] : [];
      });
      if (deleted.length === 0) return;
      setGone((g) => new Set([...g, ...deleted]));
      setPictures((p) => Object.fromEntries(Object.entries(p).filter(([id]) => !deleted.includes(id))));
    },
  });
  const draft = history.present;
  const draftRef = useRef(draft);
  draftRef.current = draft;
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
  // Vizzy's draft waits too while a version is shown, so Back finds the draft as it was left.
  holdRef.current = dialog !== null || busy || viewing !== null;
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
  // when the draft comes back from the server, and while a version is being looked at.
  const canChange = editing && !conflict && !busy && viewing === null;
  const stops = view.checks.some((c) => c.stops);
  const allSaved = isAllSaved(autosave.state);
  const locked = busy || view.takenDown;
  const next = (view.liveVersion ?? 0) + 1;

  // Selecting a block: on the page or in the Blocks list, where Vizzy can change this page
  // (VIZZY_SITES_ENABLED) or in the full editor. A block no longer drawn is let go.
  const selecting = selectingOn({ canChange, vizzy: vizzy !== null, shell: shell !== null, full });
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
    if (want.to === "add") {
      (root.querySelector<HTMLElement>(`[data-yge-add="${want.kind}"]:not(:disabled)`) ?? root.querySelector<HTMLElement>("#yge-add-title"))?.focus();
      return;
    }
    if (want.to === "show") {
      root.querySelector<HTMLElement>(`[data-yge-show="${want.blockId}"]`)?.focus();
      return;
    }
    if (want.to === "kept") {
      // Lost: gone from the page, or a button that turned off under the keyboard (a block's place
      // in the list once Undo hides it).
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected && !active.matches(":disabled")) return;
      (
        root.querySelector<HTMLElement>(`[data-yge-pick="${want.blockId}"]:not(:disabled)`) ??
        root.querySelector<HTMLElement>(`[data-yge-show="${want.blockId}"]`) ??
        root.querySelector<HTMLElement>(`[data-yge-remove="${want.blockId}"]`) ??
        root.querySelector<HTMLElement>(`[data-yge-add="${want.kind}"]:not(:disabled)`) ??
        root.querySelector<HTMLElement>("#yge-add-title")
      )?.focus();
      return;
    }
    if (want.to === "field") {
      // A new block: its first field on the page, else its first in Every field, ready to type in
      // (its starting words selected, so typing replaces them).
      const field =
        root.querySelector<HTMLElement>(`[data-yge-block="${want.blockId}"] [contenteditable]`) ??
        root.querySelector<HTMLElement>(`[data-yge-fields="${want.blockId}"] input, [data-yge-fields="${want.blockId}"] textarea`);
      if (!field) return;
      field.focus();
      readyToType(field);
      field.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (want.to === "bar") {
      root.querySelector<HTMLElement>(`[data-yge-block="${want.blockId}"] .yge-bar button:not(:disabled)`)?.focus();
      return;
    }
    if (want.to === "tool") {
      // The block was drawn again in its new place: the keyboard goes back to the tool it used, or
      // to the other one when the block can't go further that way.
      const block = root.querySelector<HTMLElement>(`[data-yge-block="${want.blockId}"]`);
      const other: Tool = want.tool === "up" ? "down" : "up";
      (block?.querySelector<HTMLElement>(`[data-yge-tool="${want.tool}"]:not(:disabled)`) ?? block?.querySelector<HTMLElement>(`[data-yge-tool="${other}"]`))?.focus();
      block?.scrollIntoView?.({ block: "nearest" });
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

  /**
   * Arrange the page (the full editor): move, add, hide, show or remove a block. An Undo step of its
   * own, saved as any change is, and said aloud. False when nothing changed.
   */
  function arrange(nextDraft: PageDraft, say: string | null): boolean {
    if (!canChange || nextDraft === draft) return false;
    change(nextDraft);
    sayArranged(say ?? "");
    return true;
  }
  const nameOf = (block: Block) => SITE_EDITOR_WORDS.blocks[block.kind];

  /** Move up or Move down on the selected block's bar. */
  function moveFromBar(blockId: string, by: -1 | 1, tool: Tool) {
    const moved = moveBy(draft, blockId, by);
    if (arrange(moved, movedLine(moved, blockId))) focusNext.current = { to: "tool", blockId, tool };
  }

  /** A block dragged in the Blocks list and let go: it moves there, selected, and comes into view on the page. */
  function moveFromList(blockId: string, to: number) {
    const moved = moveBlock(draft, blockId, to);
    arrange(moved, movedLine(moved, blockId));
    choose(blockId);
    canvasRef.current?.querySelector(`[data-yge-block="${blockId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  /** Add a block: below the selected one, or above the Footer, with its starting words, selected with the keyboard in its first field. */
  function addFromDrawer(kind: HideableKind) {
    const block = startingBlock(kind, (key) => parts.words[key] ?? "", freeBlockId(draft, kind));
    const added = addBlock(draft, block, sel?.blockId ?? null);
    const above = added.blocks[added.blocks.findIndex((b) => b.id === block.id) - 1];
    if (!arrange(added, above ? SITE_EDITOR_WORDS.addedSay(nameOf(block), nameOf(above)) : null)) return;
    choose(block.id);
    focusNext.current = { to: "field", blockId: block.id };
  }

  /** Hide on the bar: the words stay, and the keyboard goes to Show in the Blocks list. */
  function hideFromBar(block: Block) {
    if (arrange(setBlockHidden(draft, block.id, true), SITE_EDITOR_WORDS.hiddenSay(nameOf(block)))) focusNext.current = { to: "show", blockId: block.id };
  }

  /**
   * Show in the Blocks list: the block is drawn again, and the keyboard goes to its place in the
   * list, or to its Remove there when it is an empty Proof or FAQ, which still isn't drawn.
   */
  function showFromList(blockId: string) {
    const block = draft.blocks.find((b) => b.id === blockId);
    if (block && arrange(setBlockHidden(draft, blockId, false), SITE_EDITOR_WORDS.shownSay(nameOf(block)))) focusNext.current = { to: "kept", blockId, kind: block.kind };
  }

  /** Remove on an empty block's row in the Blocks list, which the page doesn't draw: as Remove on a bar. */
  function removeFromList(blockId: string) {
    const block = draft.blocks.find((b) => b.id === blockId);
    if (block) removeFromBar(block);
  }

  /** Add a quote or Add a question on an empty Proof or FAQ in the list: the keyboard goes to that button in Every field. */
  function fillFromList(blockId: string) {
    const add = rootRef.current?.querySelector<HTMLElement>(`[data-yge-new-item="${blockId}"]`);
    if (!add) return;
    add.focus();
    add.scrollIntoView?.({ block: "center" });
  }

  /**
   * Remove on the bar: off the page and back in Add a block, where the keyboard goes. Undo brings it
   * back. Its selection and ask box go with it, so a block of that kind added again starts afresh.
   */
  function removeFromBar(block: Block) {
    if (block.kind === "hero" || block.kind === "waitlist" || block.kind === "footer") return;
    if (!arrange(removeBlock(draft, block.id), SITE_EDITOR_WORDS.removedSay(nameOf(block)))) return;
    focusNext.current = { to: "add", kind: block.kind };
  }

  // A block that left the page, whichever way (Remove, an Undo or Redo, a restore, Vizzy's draft):
  // its selection, its ask box and any ask still waiting go with it, so a block of that kind added
  // again starts afresh.
  const onPage = useRef(new Set(draft.blocks.map((b) => b.id)));
  useEffect(() => {
    const now = new Set(draft.blocks.map((b) => b.id));
    for (const blockId of onPage.current) {
      if (now.has(blockId)) continue;
      askTickets.current.delete(blockId);
      setPicking((p) => (p === blockId ? null : p));
      setSelection((s) => (s?.blockId === blockId ? null : s));
      setAskBoxes(({ [blockId]: _gone, ...rest }) => rest);
      setAskProblem((p) => (p?.blockId === blockId ? null : p));
    }
    onPage.current = now;
  }, [draft]);

  function step(kind: "undo" | "redo") {
    if (!canChange) return;
    const moved = kind === "undo" ? undo(history) : redo(history);
    if (moved === history) return;
    setHistory(moved);
    autosave.edited(moved.present);
    // A step that arranged the page is said aloud, as the arranging was.
    const line = full ? stepLine(history.present, moved.present, kind, sel?.blockId ?? null) : null;
    if (line) {
      sayArranged(line.say);
      focusNext.current = { to: "kept", blockId: line.block.id, kind: line.block.kind };
    }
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
  // The canvas is drawn while editing, and comes back after a version is shown: it's watched again then.
  const canvasShown = editing && viewing === null;
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver((entries) => setColumn(Math.floor(entries[0]?.contentRect.width ?? 0)));
    seen.observe(el);
    return () => seen.disconnect();
  }, [canvasShown]);

  const on: PanelActions = {
    field: (blockId, path, text) => change(setField(draft, blockId, path, text), `${blockId}.${path}`),
    hidden: (kind, hidden) => change(setHidden(draft, kind, hidden)),
    addQuote: () => change(addQuote(draft)),
    removeQuote: (i) => change(removeQuote(draft, i)),
    addQuestion: () => change(addQuestion(draft)),
    removeQuestion: (i) => change(removeQuestion(draft, i)),
    addEntry: (blockId) => change(addEntry(draft, blockId)),
    removeEntry: (blockId, i) => change(removeEntry(draft, blockId, i)),
    moveEntryUp: (blockId, i) => change(moveEntryUp(draft, blockId, i)),
    choosePicture: full ? (blockId) => setPicking(blockId) : undefined,
    picking,
    pictureGone: (id) => gone.has(id),
  };

  /** Close the picture picker, and put the keyboard back on the block's Choose a picture. */
  function closePicker() {
    backToChoose.current = picking;
    setPicking(null);
  }
  // Once the picker has gone, the keyboard goes back to the block's Choose a picture, unless it is
  // already somewhere else (on the bar that hid the block, say). If Choose is gone or turned off,
  // it goes to the block's Show on the page, then to Reload after a conflict.
  useEffect(() => {
    const id = backToChoose.current;
    if (!id || picking) return;
    backToChoose.current = null;
    const at = document.activeElement;
    if (at && at !== document.body) return;
    const root = rootRef.current;
    const target = [`[data-yge-choose="${id}"]`, `[data-yge-fields="${id}"] input`, "[data-yge-reload]"]
      .map((s) => root?.querySelector<HTMLElement>(s) ?? null)
      .find((el) => el !== null && !el.matches(":disabled"));
    target?.focus();
  });

  /** A picture chosen in the picker: drawn at once, and an Undo step of its own. */
  function putPicture(blockId: string, picture: Picture, choice: PagePictureChoice) {
    setPictures((p) => ({ ...p, [choice.id]: { src: choice.src, width: choice.width, height: choice.height, byteSize: choice.byteSize } }));
    change(setPicture(draft, blockId, picture));
    closePicker();
  }
  const pickingBlock = picking ? draft.blocks.find((b) => b.id === picking) : undefined;
  const pickerFor = pickingBlock && (pickingBlock.kind === "hero" || pickingBlock.kind === "image_band") ? pickingBlock : null;
  // When editing pauses (a publish on its way, a conflict) or the block is hidden, the picker
  // closes rather than wait hidden, and the keyboard goes back as it does on Cancel.
  const pickerShut = picking !== null && (!canChange || !pickerFor || ("hidden" in pickerFor && pickerFor.hidden));
  useEffect(() => {
    if (pickerShut) closePicker();
  });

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
    askingRef.current++;
    autosave.flush();
    setEditing(false);
  }

  const restore = (version: number) =>
    void send("restore", { version, expectVersion: view.liveVersion ?? 0, expectUpdatedAt: autosave.state.updatedAt }, (n) => sitePageLine(SITE_PAGE_WORDS.restored, { n }));

  /**
   * Restore from the Versions list. In the full editor it first finds how many of the version's
   * pictures were deleted since, so the dialog says so as View's does; if that read fails, the
   * dialog opens without it, and the checks say so after.
   */
  async function askRestore(n: number) {
    const mine = ++askingRef.current;
    if (!full) {
      setDialog({ kind: "restore", version: n });
      return;
    }
    const res = await fetch(`${api}/versions/${n}`, { cache: "no-store" }).catch(() => null);
    const out = (res?.ok ? await res.json().catch(() => null) : null) as { version?: SitePageVersionView } | null;
    // Something else was asked meanwhile (View, Publish, another Restore): that one stands.
    if (mine !== askingRef.current) return;
    setDialog({ kind: "restore", version: n, gone: out?.version?.gonePictures ?? 0 });
  }
  // Counts what was last asked of the dialogs, so a Restore read that lands late opens nothing.
  const askingRef = useRef(0);

  /** View: fetch one version and draw it in place of the draft. */
  async function openVersion(n: number) {
    const mine = ++askingRef.current;
    setOpening(n);
    setProblem(null);
    const res = await fetch(`${api}/versions/${n}`, { cache: "no-store" }).catch(() => null);
    const out = (res?.ok ? await res.json().catch(() => null) : null) as { version?: SitePageVersionView } | null;
    setOpening(null);
    // Something else was asked meanwhile (Publish, a Restore, another View): that one stands.
    if (mine !== askingRef.current) return;
    if (!out?.version) {
      setProblem(SITE_EDITOR_WORDS.viewFailed);
      return;
    }
    backToView.current = n;
    // Nothing waits behind the version: an open Publish or Restore, or the picture picker, closes.
    setDialog(null);
    setPicking(null);
    setViewing(out.version);
  }
  /** Back to your draft: the draft as it was, and the keyboard back on View. */
  function closeVersion() {
    // A View still on its way is let go with the version: Back means the draft.
    askingRef.current++;
    setDialog((d) => (d?.kind === "restore" && d.from === "view" ? null : d));
    setViewing(null);
  }
  // Opening a version puts the keyboard on the line that says which; closing it, back on its View.
  const shownVersion = viewing?.number ?? null;
  const wasShown = useRef<number | null>(null);
  useEffect(() => {
    const was = wasShown.current;
    wasShown.current = shownVersion;
    if (shownVersion !== null) {
      if (shownVersion !== was) viewingLineRef.current?.focus();
      return;
    }
    const back = backToView.current;
    backToView.current = null;
    if (was !== null && back !== null) rootRef.current?.querySelector<HTMLElement>(`[data-yge-view="${back}"]`)?.focus();
  }, [shownVersion]);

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
      if (path === "restore") {
        setHistory(startHistory(out.page.draft));
        setViewing(null);
      }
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
    // Picking the block already selected draws nothing new, so its bar is focused now rather
    // than after a render that may come much later.
    const again = sel?.blockId === blockId;
    choose(blockId);
    if (again) rootRef.current?.querySelector<HTMLElement>(`[data-yge-block="${blockId}"] .yge-bar button:not(:disabled)`)?.focus();
    else focusNext.current = { to: "bar", blockId };
    canvasRef.current?.querySelector(`[data-yge-block="${blockId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  /**
   * Ask Vizzy about one block: wait for every change to save, so Vizzy reads what the person sees,
   * then ask in the Vizzy panel, which opens. The page stays editable meanwhile.
   */
  function askAbout(block: Block, text: string, wanted: () => boolean) {
    const idea = vizzy?.idea ?? "";
    return askAfterSave({
      text,
      wanted,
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
    const ticket = ++askSeq.current;
    const tickets = askTickets.current.get(block.id) ?? new Set<number>();
    askTickets.current.set(block.id, tickets.add(ticket));
    setAskProblem(null);
    setAskBox(block.id, { busy: true });
    const outcome = await askAbout(block, text, () => askTickets.current.get(block.id)?.has(ticket) === true);
    // Let go while it waited: its block left the page, and anything there now isn't its business.
    if (outcome === "cancelled") return outcome;
    askTickets.current.get(block.id)?.delete(ticket);
    setAskBox(block.id, outcome === "asked" ? { busy: false, text: "" } : { busy: false });
    if (outcome === "asked") setSelection((s) => setAskingFor(s, block.id, false));
    else if (outcome !== "empty") {
      // In the full editor the block may have been hidden while the ask waited: then its box isn't drawn.
      const now = full ? liveSelection(selectionRef.current, draftRef.current) : selectionRef.current;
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
    // Never about a block taken off the page while the ask waited.
    const outcome = await askAbout(block, EDITOR_WORDS.fixAsk(check.message), () => draftRef.current.blocks.some((b) => b.id === block.id));
    setFixing((f) => {
      const left = new Set(f);
      left.delete(block.id);
      return left;
    });
    if (outcome !== "asked" && outcome !== "empty" && outcome !== "cancelled") setProblem(EDITOR_WORDS.notSaved[outcome]);
  }
  const canFix = vizzy !== null && shell !== null && canEdit && !view.takenDown;

  const frameBlock = selecting
    ? (block: Block, node: ReactNode) => {
        const on = sel?.blockId === block.id;
        const has = barParts({ block, full, vizzy: vizzy !== null, shell: shell !== null });
        const tools =
          on && has.tools ? (
            <BlockTools draft={draft} blockId={block.id} onMove={(by, tool) => moveFromBar(block.id, by, tool)} onHide={() => hideFromBar(block)} onRemove={() => removeFromBar(block)} />
          ) : null;
        const bar = !on ? undefined : has.ask && vizzy ? (
            <AskBlock
              tools={tools}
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
              kept={full ? { ...askBoxOf(block.id), setText: (text) => setAskBox(block.id, { text }) } : undefined}
            />
          ) : tools ? (
            <ToolBar>{tools}</ToolBar>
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
  // While nothing can change (a conflict, or a publish or restore on its way) the page is drawn
  // without its editing, so in the full editor its forms are put out of reach on their own; the
  // words around them can still be selected and copied before Reload.
  const lockForms = full && editing && !canChange;
  const outOfReach = (node: ReactNode) => (lockForms ? <div {...INERT}>{node}</div> : node);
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
      status={parts.status && lockForms ? { link: outOfReach(parts.status.link), open: outOfReach(parts.status.open) } : parts.status}
      leaderboard={parts.leaderboard}
      pictures={pictures}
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
            <DraftSaved updatedAt={view.updatedAt} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canvas && !editing ? (
            <Link href={canvas} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900" data-yge-open-canvas="">
              {SITE_CANVAS_WORDS.open}
            </Link>
          ) : null}
          {canEdit && !editing ? (
            <Button onClick={() => setEditing(true)} disabled={conflict}>
              {SITE_PAGE_WORDS.edit}
            </Button>
          ) : null}
          <a href={previewUrl} target="_blank" rel="noopener" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
            {SITE_PAGE_WORDS.preview}
          </a>
          {canEdit ? (
            <Button tone="primary" disabled={locked || stops || !allSaved || viewing !== null} title={allSaved ? undefined : SITE_EDITOR_WORDS.publishWaits} onClick={() => {
                askingRef.current++;
                setDialog({ kind: "publish" });
              }}
            >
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
          <Button onClick={() => window.location.reload()} data-yge-reload="">
            {SITE_EDITOR_WORDS.reload}
          </Button>
        </div>
      ) : null}
      {editing && status === "failed" ? <Banner tone="err">{SITE_EDITOR_WORDS.failed}</Banner> : null}
      {editing && status === "invalid" ? <Banner tone="err">{SITE_EDITOR_WORDS.invalid}</Banner> : null}
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {problem ? (
        <div ref={problemRef} tabIndex={-1} className="outline-none" data-yge-problem="">
          <Banner tone="err">{problem}</Banner>
        </div>
      ) : null}
      <span className="sr-only" role="alert" data-yge-problem-say="">
        <span key={problemSay.n}>{problemSay.say}</span>
      </span>

      {dialog?.kind === "publish" ? (
        <PublishDialog
          next={next}
          address={address}
          one={one}
          firstTime={!view.liveVersion}
          exploring={view.exploring}
          busy={busy}
          allSaved={allSaved}
          onPublish={() => send("publish", { expectVersion: view.liveVersion ?? 0, expectUpdatedAt: autosave.state.updatedAt }, (n) => sitePageLine(SITE_PAGE_WORDS.published, { n }))}
          onCancel={() => setDialog(null)}
        />
      ) : null}

      {viewing ? null : <ChecksList checks={view.checks} draft={draft} canFix={canFix} fixing={fixing} onFix={(c, block) => void fixWithVizzy(c, block)} />}

      {viewing ? (
        <section aria-labelledby="yge-viewing-line" data-yge-viewing={viewing.number} className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/40">
            <p id="yge-viewing-line" ref={viewingLineRef} tabIndex={-1} className="min-w-0 flex-1 text-sm font-medium outline-none">
              {SITE_EDITOR_WORDS.viewingLine(viewing.number, versionShortDay(viewing.publishedAt), canEdit && viewing.number !== view.liveVersion)}
            </p>
            {canEdit && viewing.number !== view.liveVersion ? (
              <Button tone="primary" disabled={locked || !allSaved} onClick={() => {
                  askingRef.current++;
                  setDialog({ kind: "restore", version: viewing.number, from: "view" });
                }}
              >
                {SITE_PAGE_WORDS.restore}
              </Button>
            ) : null}
            <Button onClick={closeVersion}>{SITE_EDITOR_WORDS.backToDraft}</Button>
          </div>
          {dialog?.kind === "restore" && dialog.from === "view" ? (
            <RestoreDialog version={dialog.version} gone={viewing.gonePictures} busy={busy} allSaved={allSaved} onConfirm={restore} onCancel={() => setDialog(null)} />
          ) : null}
          {/* Read only: its words can be read and copied; its forms are out of reach. */}
          <div className="max-h-[720px] overflow-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
            <BlockPage
              draft={viewing.draft}
              tokens={parts.tokens[viewing.draft.look]}
              locale={parts.locale}
              dir={parts.dir}
              brandName={parts.brandName}
              t={(key) => parts.words[key] ?? key}
              count={parts.count}
              notes={parts.notes}
              form={<div {...INERT}>{parts.form}</div>}
              status={parts.status ? { link: <div {...INERT}>{parts.status.link}</div>, open: <div {...INERT}>{parts.status.open}</div> } : null}
              leaderboard={parts.leaderboard}
              pictures={viewing.pictures}
              footer={parts.footer}
            />
          </div>
        </section>
      ) : editing ? (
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
              <DeviceToggle value={device} onChange={setDevice} tablet={full} />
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
            {/* Positioned, so what is hidden in it for screen readers scrolls with it and doesn't make the page longer. */}
            <div className="space-y-4 lg:relative lg:max-h-[80vh] lg:overflow-auto lg:pr-1">
              {selecting ? (
                <BlockPicker draft={draft} selectedId={sel?.blockId ?? null} onSelect={pick} onEscape={letGo} onMove={full ? moveFromList : undefined} onShow={full ? showFromList : undefined} onRemove={full ? removeFromList : undefined} onFill={full ? fillFromList : undefined} />
              ) : null}
              {selecting && full ? <AddBlockDrawer draft={draft} leaderboard={parts.leaderboard !== null} onAdd={addFromDrawer} /> : null}
              <span className="sr-only" aria-live="polite">
                {selected ? SITE_EDITOR_WORDS.selectedLine(SITE_EDITOR_WORDS.blocks[selected.kind]) : ""}
              </span>
              {full ? (
                <span className="sr-only" aria-live="polite" data-yge-arranged="">
                  <span key={arrangedSay.n}>{arrangedSay.say}</span>
                </span>
              ) : null}
              {full && canChange && pickerFor ? (
                <PicturePicker
                  key={pickerFor.id}
                  blockName={SITE_EDITOR_WORDS.blocks[pickerFor.kind]}
                  current={pickerFor.picture ?? null}
                  held={pictureIdsOf(draft)}
                  saveFirst={autosave.whenSaved}
                  onDeleted={(deleted) => {
                    setPictures(({ [deleted]: _deleted, ...rest }) => rest);
                    setGone((g) => new Set([...g, deleted]));
                  }}
                  onUse={(picture, choice) => putPicture(pickerFor.id, picture, choice)}
                  onTakeOff={
                    pickerFor.picture
                      ? () => {
                          change(setPicture(draft, pickerFor.id, null));
                          closePicker();
                        }
                      : null
                  }
                  onClose={closePicker}
                />
              ) : null}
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

      <VersionsTab
        versions={view.versions}
        liveVersion={view.liveVersion}
        canEdit={canEdit}
        locked={locked}
        busy={busy}
        allSaved={allSaved}
        restoring={dialog?.kind === "restore" && dialog.from !== "view" ? dialog.version : null}
        restoringGone={dialog?.kind === "restore" && dialog.from !== "view" ? dialog.gone : undefined}
        onRestore={(version) => void askRestore(version)}
        onConfirm={restore}
        onCancel={() => setDialog(null)}
        onView={full ? (version) => void openVersion(version) : undefined}
        opening={opening}
      />
    </div>
  );
}
