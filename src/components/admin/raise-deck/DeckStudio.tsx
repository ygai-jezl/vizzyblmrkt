"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/admin/email/Modal";
import { useShell } from "@/components/admin/nav/ShellProvider";
import type { DeckView } from "@/lib/raise/docs/adminApi";
import { deckChecks } from "@/lib/raise/docs/checks";
import { addSlide, dismissNeed, insertBlock, insertRefusal, isChanged, moveSlide, needsCount, removeBlock, removeSlide, saveBody, typedLocalBlock, withWanted, withoutAnsweredNeeds, type TextField } from "@/lib/raise/docs/edit";
import type { EvidenceAction, EvidenceView, EvidenceViewRow, TypeAs } from "@/lib/raise/docs/evidenceView";
import type { ScriptView } from "@/lib/raise/docs/scriptView";
import { outlineIdFor } from "@/lib/raise/docs/outlines";
import { RAISE_KIT_HREF, raiseDocHref } from "@/lib/raise/docs/paths";
import { talkSeconds, wordsOf } from "@/lib/raise/docs/text";
import { RAISE_DOC_LIMITS as L, type MetricBlock, type ScriptMinutes, type SectionKey, type Slide } from "@/lib/raise/docs/types";
import { BLOCK_NAME, CHECKS_TAB, EDITOR_WORDS, LIST_WORDS, RAISE_MESSAGES, SLIDES_WORDS, STUDIO_WORDS } from "@/lib/raise/docs/words";
import { changeLook, deleteDeck, exportHref, messageFor, readDeck, readEvidence, refreshNumbers, saveDeck, saveMessageFor, saveToSlides, scriptMessageFor, writeScript } from "./api";
import { LookPanel } from "./LookPanel";
import { carryLookResults } from "./lookCarry";
import { withScriptsFrom } from "./scriptCarry";
import { DeckFonts } from "./DeckFonts";
import { InsertNumberDialog } from "./InsertNumberDialog";
import { InsertNumberMenu } from "./InsertNumberMenu";
import { PitchScripts } from "./PitchScripts";
import { PresentView } from "./PresentView";
import { ScriptRehearse } from "./ScriptRehearse";
import { PrintDeck } from "./PrintDeck";
import { SideTabs } from "./SideTabs";
import { SlideEditor } from "./SlideEditor";
import { FitSlide } from "./SlideFrame";
import { SlideRail } from "./SlideRail";
import { SlideView } from "./SlideView";
import { SlidesDialog } from "./SlidesDialog";
import { UkReminderDialog } from "./UkReminderDialog";
import { VersionsDrawer } from "./VersionsDrawer";
import { WhereItLives } from "./WhereItLives";

/** The deck's currency: its last amount's, as the server takes it. */
function lastCurrency(slides: readonly Slide[]): NonNullable<MetricBlock["currency"]> | null {
  for (const s of [...slides].reverse()) for (const b of [...s.blocks].reverse()) if (b.unit === "money" && b.currency) return b.currency;
  return null;
}

const BUTTON = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white hover:opacity-90 disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900";
const MENU_ITEM = "block w-full px-3 py-1.5 text-left text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-900";

export interface DeckStudioProps {
  initial: DeckView;
  /** The slide to open first, 0 based (from ?slide=n, as brand search links a slide). */
  initialSlide?: number;
  /** Vizzy can work on decks here (VIZZY_RAISE_ENABLED). */
  vizzy: boolean;
  /** Where the look comes from: Brand. */
  brandHref: string;
  /** New deck saved the outline without Vizzy's words. */
  outlineNotice?: boolean;
}

type Panel = null | "versions" | "delete" | "insert" | "look" | "more" | "pdf" | "slides";
/** A line over the deck; a Google Slides save adds its file's link and what it changed. */
type Message = { tone: "ok" | "error"; text: string; link?: { href: string; text: string }; extra?: string[] };

/**
 * The deck studio (Content › Raise kit › Deck): the slides down the left, the slide and its words in
 * the middle, This slide, Sources, Checks and Talk track on the right. Admins change it and save a
 * new version with a note; members open, present and save it as a PDF. Every change is a draft: a
 * deck is never sent or shared from here.
 */
export function DeckStudio({ initial, initialSlide = 0, vizzy, brandHref, outlineNotice = false }: DeckStudioProps) {
  const router = useRouter();
  const shell = useShell();
  const [now] = useState(() => new Date());
  const [view, setView] = useState<DeckView>(initial);
  // CONNECTOR_MONTHS_ENABLED, from the server: month rows in Needs, the insert menu and the chart drawn.
  const monthRows = view.monthRows === true;
  const [title, setTitle] = useState(initial.title);
  const [slides, setSlides] = useState<Slide[]>(initial.slides);
  const [index, setIndex] = useState(() => Math.max(0, Math.min(initial.slides.length - 1, initialSlide)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "save" | "refresh" | "delete" | "look" | "slides">(null);
  const [message, setMessage] = useState<Message | null>(outlineNotice ? { tone: "error", text: RAISE_MESSAGES.outlineOnly } : null);
  const [incoming, setIncoming] = useState<DeckView | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [field, setField] = useState<TextField | null>(null);
  const [ask, setAsk] = useState("");
  const [present, setPresent] = useState<null | { start: number; rehearse: boolean }>(null);
  const [rehearsing, setRehearsing] = useState<ScriptView | null>(null);
  // Pitch scripts: kept here, as the Talk track tab's card goes when another tab opens mid write.
  const [scriptBusy, setScriptBusy] = useState<ScriptMinutes | null>(null);
  const [scriptMessage, setScriptMessage] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // RAISE_NUMBERS_ENABLED: the numbers the deck can ask for and what its readers look for, read on
  // opening; a save or a refresh doesn't read them again, so the last ones are kept.
  const [menu, setMenu] = useState(initial.menu);
  const [evidence, setEvidence] = useState<EvidenceView | null>(initial.evidence);
  const [where, setWhere] = useState<{ needId: string | null; row: EvidenceViewRow } | null>(null);
  const [preset, setPreset] = useState<TypeAs | null>(null);

  const canEdit = view.canEdit;
  const dirty = isChanged(view, { title, slides });
  const slide = slides[index] ?? slides[0]!;

  const checks = useMemo(() => deckChecks({ audience: view.audience, slides, language: view.language }), [view.audience, view.language, slides]);
  // A deck in another language names its title's language and direction; an English deck's title is as before.
  const titleLanguage = view.language === "en" ? {} : { lang: view.language, dir: view.dir };
  const talk = useMemo(() => {
    const per = slides.map((s) => wordsOf(s, view.language));
    const words = per.reduce((n, w) => n + w, 0);
    return { per, words, seconds: talkSeconds(words) };
  }, [slides, view.language]);

  const adopt = useCallback((next: DeckView) => {
    // Which looks land's lines are counted on opening the page only: keep them across saves and look changes.
    setView((prev) => carryLookResults(prev, next));
    if (next.menu) setMenu(next.menu);
    if (next.evidence) setEvidence(next.evidence);
    setTitle(next.title);
    setSlides(next.slides);
    setIndex((i) => Math.max(0, Math.min(next.slides.length - 1, i)));
    setIncoming(null);
    setNote("");
  }, []);

  // Save to Google Slides: the saved version, never unsaved changes (the dialog says so first).
  async function saveSlides(connectionId: string) {
    if (dirty) return;
    setBusy("slides");
    setMessage(null);
    const r = await saveToSlides(view.id, view.version, connectionId);
    setBusy(null);
    setPanel(null);
    const saved = r.ok ? r.data.saved : undefined;
    if (saved) {
      const copies = r.data.copies;
      if (copies) setView((prev) => ({ ...prev, copies }));
      setMessage({ tone: "ok", text: saved.message, link: { href: saved.url, text: SLIDES_WORDS.open }, extra: r.data.notes ?? [] });
      return;
    }
    // A newer version saved meanwhile: the studio's own words for that, whatever the reply says.
    const text = r.data.error === "stale_version" ? messageFor(r.data.error) : (r.data.message ?? messageFor(r.data.error));
    setMessage({ tone: "error", text, ...(r.data.url ? { link: { href: r.data.url, text: SLIDES_WORDS.open } } : {}) });
  }

  // A pitch script from the saved version (RAISE_SCRIPTS_ENABLED): only the scripts change on the page.
  async function writePitchScript(minutes: ScriptMinutes): Promise<boolean> {
    if (scriptBusy) return false;
    setScriptBusy(minutes);
    setScriptMessage(null);
    const r = await writeScript(view.id, { minutes });
    setScriptBusy(null);
    const doc = r.ok ? r.data.doc : undefined;
    if (doc) {
      setView((prev) => ({ ...prev, scripts: doc.scripts, canScript: doc.canScript }));
      return true;
    }
    setScriptMessage(scriptMessageFor(r.data.error));
    return false;
  }

  // A newer version saved elsewhere (Vizzy in the chat): show it, unless there are changes here.
  // The same version can still bring a pitch script Vizzy wrote: take only the scripts.
  const latest = useRef({ version: view.version, dirty });
  latest.current = { version: view.version, dirty };
  const receive = useCallback(
    (next: DeckView) => {
      if (next.version === latest.current.version) {
        setView((prev) => withScriptsFrom(prev, next));
        return;
      }
      if (next.version < latest.current.version) return;
      if (latest.current.dirty) setIncoming(next);
      else adopt(next);
    },
    [adopt],
  );
  // The shell refreshes the page when Vizzy saves this deck: the server's newer render arrives here.
  useEffect(() => {
    receive(initial);
  }, [initial, receive]);
  const subscribe = shell?.onCanvasSaved ?? null;
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((card) => {
      if (card.kind !== "raise_deck" || card.id !== view.id) return;
      void readDeck(view.id).then((r) => {
        if (r.ok && r.data.doc) receive(r.data.doc);
      });
    });
  }, [subscribe, view.id, receive]);

  // New deck's outline notice shows once: take ?outline=1 off the address, keeping ?slide=n.
  useEffect(() => {
    if (!outlineNotice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("outline");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [outlineNotice]);

  // What the readers look for, read again (rows only, so unsaved changes stay): after a save, and
  // when this tab gets focus back from a tool connected or shared in another.
  const hasEvidence = evidence !== null;
  const reloadEvidence = useCallback(() => {
    void readEvidence(view.id).then((r) => {
      if (r.ok && r.data.evidence) setEvidence(r.data.evidence);
    });
  }, [view.id]);
  useEffect(() => {
    if (!hasEvidence) return;
    window.addEventListener("focus", reloadEvidence);
    return () => window.removeEventListener("focus", reloadEvidence);
  }, [hasEvidence, reloadEvidence]);

  // Leaving with unsaved changes uses the browser's own prompt.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  const changeSlide = (next: Slide) => setSlides((all) => all.map((s, i) => (i === index ? next : s)));

  async function save() {
    setBusy("save");
    setMessage(null);
    const r = await saveDeck(view.id, saveBody(view.version, title, slides, note));
    setBusy(null);
    if (r.ok && r.data.doc) {
      adopt(r.data.doc);
      setMessage({ tone: "ok", text: r.data.saved === false ? EDITOR_WORDS.noteSaved : STUDIO_WORDS.saved(r.data.doc.version), extra: r.data.warnings });
      if (hasEvidence) reloadEvidence();
      return;
    }
    setMessage({ tone: "error", text: saveMessageFor(r.data.error) });
  }

  /**
   * The tool a person names on the pick card, kept on the Need. With nothing else changed it is
   * saved now; otherwise it joins the changes and goes with Save.
   */
  async function noteTool(needId: string, tool: string): Promise<{ error: string } | { staged: boolean }> {
    const next = slides.map((s, i) => (i === index ? withWanted(s, needId, tool) : s));
    if (dirty) {
      setSlides(next);
      return { staged: true };
    }
    const r = await saveDeck(view.id, saveBody(view.version, title, next));
    if (r.ok && r.data.doc) {
      adopt(r.data.doc);
      return { staged: false };
    }
    return { error: saveMessageFor(r.data.error) };
  }

  function needAction(needId: string, row: EvidenceViewRow, action: EvidenceAction) {
    if (action.kind === "where") return setWhere({ needId, row });
    if (action.kind === "type" && row.typeAs) {
      setPreset(row.typeAs);
      return setPanel("insert");
    }
    if (action.kind === "none") {
      insert(typedLocalBlock({ name: BLOCK_NAME.debtRepayments, value: 0, unit: "money", about: "debtRepayments", none: true }));
    }
  }

  /** RAISE_REASONS_ENABLED: a new look is a new version; the default is the brand's. */
  async function applyLook(look: string, makeDefault: boolean) {
    setBusy("look");
    setMessage(null);
    const r = await changeLook(view.id, { look, baseVersion: view.version, ...(makeDefault ? { makeDefault: true } : {}) });
    setBusy(null);
    if (r.ok && r.data.doc) {
      const next = r.data.doc;
      adopt(next);
      setPanel(null);
      const label = next.look?.label ?? look;
      setMessage({ tone: "ok", text: r.data.saved ? STUDIO_WORDS.lookSaved(label, next.version) : STUDIO_WORDS.lookDefaultSaved(label) });
      return;
    }
    setMessage({ tone: "error", text: messageFor(r.data.error) });
  }

  async function refresh() {
    setPanel(null);
    setBusy("refresh");
    setMessage(null);
    const r = await refreshNumbers(view.id, view.version);
    setBusy(null);
    if (r.ok && r.data.doc) {
      adopt(r.data.doc);
      // With nothing changed and a reason under it, the numbers aren't all up to date: say only that none changed.
      const text = r.data.changed?.length ? STUDIO_WORDS.refreshed(r.data.doc.version) : r.data.warnings?.length ? STUDIO_WORDS.nothingNew : STUDIO_WORDS.upToDate;
      setMessage({ tone: "ok", text, extra: r.data.warnings });
      return;
    }
    setMessage({ tone: "error", text: messageFor(r.data.error) });
  }

  async function remove() {
    setBusy("delete");
    const r = await deleteDeck(view.id);
    if (r.ok) {
      router.push(RAISE_KIT_HREF);
      router.refresh();
      return;
    }
    setBusy(null);
    setPanel(null);
    setMessage({ tone: "error", text: messageFor(r.data.error) });
  }

  function insert(block: MetricBlock) {
    const at = field ?? undefined;
    const next = insertBlock(slide, block, at);
    setPanel(null);
    setPreset(null);
    if (next) {
      // A number of an item a Need asks for answers it.
      changeSlide(withoutAnsweredNeeds(next, outlineIdFor(view.audience, view.stage), monthRows));
      return;
    }
    setMessage({ tone: "error", text: insertRefusal(slide, block, at) === "no_room" ? EDITOR_WORDS.noRoom : EDITOR_WORDS.full });
  }

  function add(section: SectionKey) {
    const next = addSlide(slides, index, section);
    if (!next) return;
    setSlides(next.slides);
    setIndex(next.index);
    setField(null);
  }

  function move(by: -1 | 1) {
    setSlides(moveSlide(slides, index, by));
    setIndex((i) => Math.max(0, Math.min(slides.length - 1, i + by)));
  }

  function removeCurrent() {
    const next = removeSlide(slides, index);
    if (!next) return;
    setSlides(next);
    setIndex((i) => Math.min(i, next.length - 1));
  }

  function sendAsk(e: React.FormEvent) {
    e.preventDefault();
    const text = ask.trim();
    if (!text || dirty || !shell) return;
    shell.ask(STUDIO_WORDS.askPrefix(index + 1, text));
    setAsk("");
  }

  const vizzyHere = vizzy && Boolean(shell);
  // The foot ask, and the Needs callouts' "or tell Vizzy", only where Vizzy can change this deck.
  const askHere = canEdit && view.canDraft && vizzyHere;
  const savedVersion = view.versions.find((v) => v.n === view.version);
  // Present and the PDF show the slides as they are here; the footer names a version only when they are that version.
  const shownVersion = dirty ? null : { n: view.version, at: savedVersion?.at ?? view.updatedAt };
  const endPrint = useCallback(() => setPrinting(false), []);
  const closePresent = useCallback(() => setPresent(null), []);
  const closeRehearse = useCallback(() => setRehearsing(null), []);

  return (
    <div className="space-y-4">
      <DeckFonts theme={view.theme} />

      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <input
            aria-label={STUDIO_WORDS.deckName}
            value={title}
            {...titleLanguage}
            maxLength={L.title}
            onChange={(e) => setTitle(e.target.value)}
            className="min-w-[12rem] flex-1 rounded-md border border-transparent px-2 py-1 text-lg font-semibold hover:border-neutral-300 focus:border-neutral-400 dark:bg-transparent dark:hover:border-neutral-700"
          />
        ) : (
          <h1 {...titleLanguage} className="min-w-[12rem] flex-1 text-lg font-semibold">{title}</h1>
        )}
        <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700">{view.kindLabel}</span>
        {view.languageName ? (
          <span data-language={view.language} className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700">
            {view.languageName}
          </span>
        ) : null}
        <span className="text-xs text-neutral-500">{LIST_WORDS.row.draft(view.version)}</span>
        {view.fund ? (
          <span className="text-xs text-neutral-500">
            {STUDIO_WORDS.fundDeck(view.fund.name)}
            {view.fund.copyOf ? (
              <>
                {" · "}
                {view.fund.sourceGone ? (
                  STUDIO_WORDS.fundFromGone
                ) : (
                  <Link href={raiseDocHref(view.fund.copyOf.docId)} className="underline">
                    {STUDIO_WORDS.fundFrom(view.fund.sourceTitle, view.fund.copyOf.n)}
                  </Link>
                )}
              </>
            ) : null}
          </span>
        ) : null}
        <div className="relative">
          <button type="button" className={BUTTON} onClick={() => setPanel(panel === "look" ? null : "look")} aria-expanded={panel === "look"}>
            {view.look ? STUDIO_WORDS.lookNamed(view.look.label) : STUDIO_WORDS.look}
          </button>
          {panel === "look" ? (
            <div className="absolute right-0 top-full z-30 mt-1 w-72 space-y-2 rounded-md border border-neutral-200 bg-white p-3 text-sm shadow-lg dark:border-neutral-800 dark:bg-neutral-950">
              {view.look ? (
                <LookPanel key={`${view.version}-${view.look.key}`} look={view.look} brandHref={brandHref} canEdit={canEdit} dirty={dirty} busy={busy !== null} onApply={(k, d) => void applyLook(k, d)} />
              ) : (
                <>
                  <p>{STUDIO_WORDS.lookLine}</p>
                  <Link href={brandHref} className="font-medium text-blue-700 hover:underline dark:text-blue-300">
                    {STUDIO_WORDS.openBrand}
                  </Link>
                </>
              )}
            </div>
          ) : null}
        </div>
        {vizzyHere ? (
          <button type="button" className={BUTTON} onClick={() => shell?.setVizzyOpen(true)}>
            {STUDIO_WORDS.askVizzy}
          </button>
        ) : null}
        <button type="button" className={BUTTON} onClick={() => setPresent({ start: index, rehearse: false })}>
          {STUDIO_WORDS.present}
        </button>
        <button type="button" className={BUTTON} onClick={() => setPanel("pdf")}>
          {STUDIO_WORDS.savePdf}
        </button>
        {view.slidesSave ? (
          <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => setPanel("slides")}>
            {SLIDES_WORDS.button}
          </button>
        ) : null}
        <div className="relative">
          <button type="button" className={BUTTON} onClick={() => setPanel(panel === "more" ? null : "more")} aria-expanded={panel === "more"} aria-haspopup="menu">
            {STUDIO_WORDS.more}
          </button>
          {panel === "more" ? (
            <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-52 rounded-md border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-800 dark:bg-neutral-950">
              {canEdit ? (
                <button type="button" role="menuitem" className={MENU_ITEM} disabled={busy !== null || dirty} title={dirty ? STUDIO_WORDS.saveFirst : undefined} onClick={() => void refresh()}>
                  {STUDIO_WORDS.refresh}
                </button>
              ) : null}
              <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => setPanel("versions")}>
                {STUDIO_WORDS.versions}
              </button>
              {canEdit ? (
                <a role="menuitem" className={MENU_ITEM} href={exportHref(view.id)} download onClick={() => setPanel(null)}>
                  {STUDIO_WORDS.download}
                </a>
              ) : null}
              {canEdit ? (
                <button type="button" role="menuitem" className={`${MENU_ITEM} text-red-700 dark:text-red-400`} onClick={() => setPanel("delete")}>
                  {STUDIO_WORDS.delete}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {!canEdit ? (
        <p role="note" className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
          {RAISE_MESSAGES.memberOnly}
        </p>
      ) : null}
      {incoming ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <span>{STUDIO_WORDS.vizzySaved(incoming.version)}</span>
          <button type="button" className="font-medium underline" onClick={() => adopt(incoming)}>
            {STUDIO_WORDS.discardMine}
          </button>
        </div>
      ) : null}
      {message ? (
        <div role={message.tone === "error" ? "alert" : "status"} className="space-y-1 text-sm">
          <p className={message.tone === "error" ? "text-red-700 dark:text-red-400" : "text-green-700 dark:text-green-400"}>
            {message.text}
            {message.link ? (
              <>
                {" "}
                <a href={message.link.href} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                  {message.link.text}
                </a>
              </>
            ) : null}
          </p>
          {(message.extra ?? []).map((line) => (
            <p key={line} className="text-neutral-600 dark:text-neutral-400">
              {line}
            </p>
          ))}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[184px_minmax(0,1fr)_300px]">
        <div className="max-h-[80vh] overflow-y-auto">
          <SlideRail
            slides={slides}
            index={index}
            checks={checks}
            theme={view.theme}
            title={title}
            audience={view.audience}
            stage={view.stage}
            canEdit={canEdit}
            now={now}
            monthRows={monthRows}
            language={view.language}
            languageWords={view.languageWords}
            onSelect={(i) => {
              setIndex(i);
              setField(null);
            }}
            onAdd={add}
            onMove={move}
            onRemove={removeCurrent}
          />
        </div>

        <div className="min-w-0 space-y-4">
          <FitSlide className="overflow-hidden rounded-md border border-neutral-200 shadow-sm dark:border-neutral-800">
            <SlideView
              slide={slide}
              theme={view.theme}
              n={index + 1}
              total={slides.length}
              title={title}
              audience={view.audience}
              stage={view.stage}
              mode="edit"
              version={shownVersion}
              now={now}
              monthRows={monthRows}
              language={view.language}
              languageWords={view.languageWords}
              askVizzy={askHere}
              onDismissNeed={canEdit ? (id) => changeSlide(dismissNeed(slide, id)) : undefined}
              evidence={evidence?.rows}
              onNeedAction={canEdit ? needAction : undefined}
            />
          </FitSlide>

          <SlideEditor
            slide={slide}
            n={index + 1}
            stage={view.stage}
            canEdit={canEdit}
            now={now}
            onChange={changeSlide}
            onFocusField={setField}
            onRemoveBlock={(id) => changeSlide(removeBlock(slide, id))}
            onInsertNumber={() => setPanel("insert")}
          />

          {canEdit && dirty ? (
            <div className="flex flex-wrap items-end gap-2 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
              <label className="min-w-[12rem] flex-1 text-xs">
                {STUDIO_WORDS.whatChanged}
                <input value={note} maxLength={L.note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
              </label>
              <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void save()}>
                {busy === "save" ? EDITOR_WORDS.saving : STUDIO_WORDS.save}
              </button>
            </div>
          ) : null}

          {askHere ? (
            <form onSubmit={sendAsk} className="space-y-1">
              <label htmlFor="rd-ask" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
                {STUDIO_WORDS.ask}
              </label>
              <div className="flex gap-2">
                <input
                  id="rd-ask"
                  value={ask}
                  maxLength={500}
                  disabled={dirty}
                  onChange={(e) => setAsk(e.target.value)}
                  placeholder={STUDIO_WORDS.askPlaceholder}
                  className="flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-900"
                />
                <button type="submit" className={BUTTON} disabled={dirty || !ask.trim()}>
                  {STUDIO_WORDS.askVizzy}
                </button>
              </div>
              {dirty ? <p className="text-xs text-neutral-500">{STUDIO_WORDS.saveFirst}</p> : null}
            </form>
          ) : null}
        </div>

        <aside className="min-w-0">
          <SideTabs
            slide={slide}
            audience={view.audience}
            checks={checks}
            unchecked={view.unchecked}
            sources={view.sources}
            talk={{ slide: { words: talk.per[index] ?? 0, seconds: talkSeconds(talk.per[index] ?? 0) }, deck: { words: talk.words, seconds: talk.seconds } }}
            now={now}
            onRehearse={() => setPresent({ start: index, rehearse: true })}
            onFix={askHere && hasEvidence && !dirty ? (message) => shell?.ask(STUDIO_WORDS.askPrefix(index + 1, CHECKS_TAB.fixAsk(message))) : undefined}
            scripts={
              view.scripts ? (
                <PitchScripts
                  scripts={view.scripts}
                  version={view.version}
                  canWrite={view.canScript}
                  isAdmin={view.canEdit}
                  busy={scriptBusy}
                  message={scriptMessage}
                  dirty={dirty}
                  language={view.language}
                  dir={view.dir}
                  now={now}
                  onWrite={writePitchScript}
                  onRehearse={setRehearsing}
                />
              ) : undefined
            }
          />
        </aside>
      </div>

      {menu ? (
        <InsertNumberMenu
          key={`${slide.id}-${panel === "insert"}-${preset?.about ?? ""}`}
          open={panel === "insert"}
          menu={menu}
          evidence={evidence}
          section={slide.section}
          currency={lastCurrency(slides)}
          currencies={view.currencies}
          preset={preset}
          now={now}
          onClose={() => {
            setPanel(null);
            setPreset(null);
          }}
          onInsert={insert}
        />
      ) : (
        <InsertNumberDialog key={`${slide.id}-${panel === "insert"}`} open={panel === "insert"} options={view.numberOptions} currencies={view.currencies} onClose={() => setPanel(null)} onInsert={insert} />
      )}
      {where ? (
        <WhereItLives
          row={where.row}
          onClose={() => setWhere(null)}
          onType={
            where.row.typeAs
              ? () => {
                  setPreset(where.row.typeAs);
                  setWhere(null);
                  setPanel("insert");
                }
              : undefined
          }
          onNotYet={
            where.needId
              ? () => {
                  changeSlide(dismissNeed(slide, where.needId!));
                  setWhere(null);
                }
              : undefined
          }
          onSend={where.needId ? (tool) => noteTool(where.needId!, tool) : undefined}
        />
      ) : null}
      <VersionsDrawer
        open={panel === "versions"}
        onClose={() => setPanel(null)}
        deckId={view.id}
        versions={view.versions}
        version={view.version}
        canEdit={canEdit}
        theme={view.theme}
        audience={view.audience}
        stage={view.stage}
        now={now}
        monthRows={monthRows}
        language={view.language}
        languageWords={view.languageWords}
        dirty={dirty}
        copies={view.copies}
        onRestored={(doc) => {
          setPanel(null);
          adopt(doc);
          setMessage({ tone: "ok", text: STUDIO_WORDS.saved(doc.version) });
        }}
      />
      {view.slidesSave ? (
        <SlidesDialog
          open={panel === "slides"}
          busy={busy === "slides"}
          state={view.slidesSave.state}
          account={view.slidesSave.state === "ready" ? view.slidesSave.account : null}
          connectionId={view.slidesSave.state === "ready" ? view.slidesSave.connectionId : null}
          dirty={dirty}
          audience={view.audience}
          title={view.title}
          version={view.version}
          language={view.language}
          needs={needsCount(view.slides)}
          onCancel={() => setPanel(null)}
          onSave={(connectionId) => void saveSlides(connectionId)}
        />
      ) : null}
      <UkReminderDialog
        open={panel === "pdf"}
        audience={view.audience}
        needs={needsCount(slides)}
        onCancel={() => setPanel(null)}
        onSave={() => {
          setPanel(null);
          setPrinting(true);
        }}
      />
      {printing ? <PrintDeck slides={slides} theme={view.theme} title={title} audience={view.audience} stage={view.stage} version={shownVersion} now={now} monthRows={monthRows} language={view.language} languageWords={view.languageWords} onDone={endPrint} /> : null}
      {present ? (
        <PresentView
          slides={slides}
          theme={view.theme}
          title={title}
          audience={view.audience}
          stage={view.stage}
          version={shownVersion}
          perSlideSeconds={talk.per.map((w) => talkSeconds(w))}
          start={present.start}
          rehearse={present.rehearse}
          monthRows={monthRows}
          language={view.language}
          languageWords={view.languageWords}
          onClose={closePresent}
        />
      ) : null}
      {rehearsing ? <ScriptRehearse script={rehearsing} kindLabel={view.kindLabel} language={view.language} dir={view.dir} onClose={closeRehearse} /> : null}
      <Modal open={panel === "delete"} onClose={() => setPanel(null)} title={STUDIO_WORDS.delete}>
        <p className="text-sm">{STUDIO_WORDS.deleteConfirm}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={BUTTON} onClick={() => setPanel(null)}>
            {STUDIO_WORDS.cancel}
          </button>
          <button type="button" className="rounded-md border border-red-700 bg-red-700 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={busy === "delete"} onClick={() => void remove()}>
            {STUDIO_WORDS.delete}
          </button>
        </div>
      </Modal>
    </div>
  );
}
