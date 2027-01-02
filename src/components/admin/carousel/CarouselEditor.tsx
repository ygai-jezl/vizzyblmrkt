"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Copy, Download, Eye, Plus, Redo2, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { carouselHears } from "@/components/admin/chat/cardData";
import { Banner, Button } from "@/components/admin/connect/ui";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { adoptFromServer, canRedo, canUndo, recordChange, redo, startHistory, undo, undoKey } from "@/components/sites/editor/undo";
import { addSlide, changeSlide, coverPicture, coversOf, emptySlide, moveSlide, newId, removeSlide, wordsOf, type Tried } from "@/lib/carousel/edit";
import { unfinished, unfinishedOn } from "@/lib/carousel/checks";
import { CAROUSEL_LIMITS as L, cutsOn, type Carousel, type CarouselSlide, type CarouselWords } from "@/lib/carousel/types";
import { ASK_WORDS, CHECK_WORDS, EDITOR_WORDS as W, FILE_WORDS, saysLeft } from "@/lib/carousel/words";
import { useAsking } from "./asking";
import { AskVizzy } from "./AskVizzy";
import { CarouselDownload } from "./CarouselDownload";
import { CarouselPreview } from "./CarouselPreview";
import { useLooks } from "./looker";
import type { ShowOptions } from "@/lib/productScreens/access";
import type { EditorPicture, Shelf } from "./pictures";
import { useCarouselSaver } from "./saver";
import { SlideChecks } from "./SlideChecks";
import { SlideFields } from "./SlideFields";
import { inTurn, readOut, SlideShown } from "./SlideShown";
import { makeFiles, type Files } from "./takeFiles";

/** What's wrong with the last save, by the server's name for it. Anything else is worth trying again. */
const NOT_SAVED: Record<string, string> = { too_big: W.tooBig, not_found: W.notYours, not_linkedin: W.notYours, not_included: W.notYours, unauthorized: W.notYours };
/** Why a slide doesn't show, by the server's name for it. The looker only asks again for the first two. */
const NOT_SHOWN: Record<string, string> = { busy: W.busy, no_answer: W.behind, font_too_detailed: W.font };

/**
 * A LinkedIn post's carousel, to make by hand: its slides on the left, the one being worked on in
 * the middle, and what it says and shows on the right. It saves itself, and Undo takes back any
 * change made here. How a slide looks always comes from the server (looker.ts), so it is what the
 * files will show.
 */
export function CarouselEditor({
  workspaceId,
  planId,
  nodeId,
  start,
  saved,
  version,
  approved,
  body,
  pictures: listed,
  show: showing = null,
}: {
  workspaceId: string;
  planId: string;
  nodeId: string;
  /** What the post has, or what its first carousel starts from. */
  start: CarouselWords;
  /** The post has it. Otherwise it is only where a first one starts. */
  saved: boolean;
  /** The saved version, 0 when there was never one. */
  version: number;
  approved: boolean;
  /** The post's own words. */
  body: string;
  /** What there is to choose from. Null when that couldn't be read. */
  pictures: readonly EditorPicture[] | null;
  show?: ShowOptions | null;
}) {
  const api = `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${nodeId}/carousel`;
  const [history, setHistory] = useState(() => startHistory(start));
  // The latest, for two changes in one go.
  const latest = useRef(history);
  const words = history.present;
  const [selected, setSelected] = useState(start.slides[0]?.id);
  const [pictures, setPictures] = useState(listed);
  const [open, setOpen] = useState<"preview" | "download" | null>(null);
  /** What to say when what's on screen came from elsewhere, until it's changed here. */
  const [came, setCame] = useState<string | null>(null);
  const router = useRouter();
  // The canvas was drawn before this carousel changed, and Back would show it as it was.
  const { saving, saver } = useCarouselSaver(api, version, () => router.refresh());
  /** What's on screen is on the post, or was. */
  const kept = saved || saving.version !== version;
  const tried = useRef(new Map<string, Tried>()).current;
  const looks = useLooks(`${api}/preview`, words, pictures);

  const count = words.slides.length;
  const at = Math.max(0, words.slides.findIndex(({ id }) => id === selected));
  const slide = words.slides[at];
  const look = slide && looks.slides.get(slide.id);
  const asking = useAsking(`${api}/ask`, () => latest.current.present, (make) => change(make));
  /** The number of the slide Vizzy was asked about last. 0 for one taken away since. */
  const askedAt = words.slides.findIndex(({ id }) => id === asking.asked?.slide) + 1;
  /** What is typed for Vizzy on each slide, by its id: somebody may look at another one before they ask. */
  const [typed, setTyped] = useState<Record<string, string>>({});

  // Vizzy chooses from the brand's screenshots. A phone shows the whole of one, and a third picture would be left out.
  const cuts = slide && (slide.kind === "cover" || slide.kind === "screens") ? cutsOn(slide) : [];
  const canSuggest = cuts.length > 0 && cuts.length < 3 && cuts.every((cut) => pictures?.find(({ id }) => id === cut.picture)?.kind === "screenshot");

  function show(next: typeof history): void {
    latest.current = next;
    setHistory(next);
    setCame(null);
    asking.settle(slide?.id);
  }
  /** Every change goes through here: on screen, into Undo, and to be saved. */
  function change(make: (words: CarouselWords) => CarouselWords, typing?: string): void {
    const next = recordChange(latest.current, make(latest.current.present), Date.now(), typing ?? null);
    if (next === latest.current) return;
    show(next);
    saver.edited(next.present);
  }
  const shelf: Shelf = {
    pictures,
    show: showing,
    covers: (picture) => coversOf(words, picture),
    roomToCover: (words.covers?.length ?? 0) < L.covers,
    onCovers: (picture, make, typing) => change((now) => coverPicture(now, picture, make(coversOf(now, picture))), typing),
    onAdded: (picture) => setPictures((all) => all && [picture, ...all]),
    onMadeUp: (id, madeUp) => setPictures((all) => all && all.map((picture) => (picture.id === id ? { ...picture, madeUp } : picture))),
  };
  function add(fresh: CarouselSlide): void {
    if (count >= L.slides) return;
    change((now) => addSlide(now, fresh, slide?.id));
    setSelected(fresh.id);
  }
  function remove({ id }: CarouselSlide): void {
    setSelected((words.slides[at + 1] ?? words.slides[at - 1])?.id);
    change((now) => removeSlide(now, id));
  }
  function step(kind: "undo" | "redo"): void {
    const before = latest.current;
    const next = kind === "undo" ? undo(before) : redo(before);
    if (next === before) return;
    show(next);
    saver.edited(next.present);
    // To the slide it changed, or brought back.
    const changed = next.present.slides.find((s) => !before.present.slides.includes(s));
    if (changed) setSelected(changed.id);
  }

  /** Somebody else saved in between: go on from theirs, or put mine over it. */
  function keepMine(mine: boolean): void {
    const theirs = saving.theirs ? wordsOf(saving.theirs) : { title: "", slides: [] };
    saver.chosen();
    if (mine) return saver.edited(latest.current.present);
    show(adoptFromServer(latest.current, theirs, Date.now(), () => false));
    setCame(W.tookTheirs);
  }

  async function files(): Promise<Files | string> {
    if (!latest.current.present.slides.length) return FILE_WORDS.noSlides;
    const left = unfinished(latest.current.present);
    if (left) return saysLeft(left);
    // Nothing was changed yet, so what it starts from isn't saved either.
    if (!kept && saving.status === "saved") saver.edited(latest.current.present);
    const last = await saver.now();
    if (last.status !== "saved") return FILE_WORDS.saveFirst;
    const made = await makeFiles(`${api}/files`, last.version);
    if ("files" in made) return made.files;
    if (made.theirs !== undefined) saver.somebodyElse(made.theirs);
    return made.say;
  }

  // Vizzy changed this carousel from the chat beside it. With something here not saved yet, saving that finds Vizzy's, and the person says which one to keep.
  const subscribe = useShell()?.onCanvasSaved;
  const hear = useRef(async () => {});
  hear.current = async () => {
    const res = await fetch(api, { cache: "no-store" }).catch(() => null);
    const { carousel } = ((await res?.json().catch(() => null)) ?? {}) as { carousel?: Carousel | null };
    if (!res?.ok || !carousel || !saver.adopt(carousel.version)) return;
    show(adoptFromServer(latest.current, wordsOf(carousel), Date.now(), () => false));
    setCame(ASK_WORDS.fromChat);
  };
  useEffect(() => subscribe?.((card) => void (carouselHears(card, nodeId) && hear.current())), [subscribe, nodeId]);

  // Ctrl or Cmd Z is the editor's own, before a field's. A dialog keeps its fields' own.
  const root = useRef<HTMLDivElement>(null);
  const stepNow = useRef(step);
  stepNow.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = undoKey(e);
      const here = root.current;
      if (!kind || !here || here.querySelector('[role="dialog"]')) return;
      if (e.target instanceof Node && e.target !== document.body && !here.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest("[data-own-undo]")) return;
      e.preventDefault();
      stepNow.current(kind);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div ref={root} className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <Link href={`/admin/workspace/${workspaceId}/create/${planId}`} className="text-xs text-neutral-500 hover:underline">
            {W.back}
          </Link>
          <input
            aria-label={W.name}
            placeholder={W.namePlaceholder}
            value={words.title}
            maxLength={L.title}
            onChange={(e) => change((now) => ({ ...now, title: e.target.value }), "title")}
            className="mt-0.5 block w-full rounded border border-transparent bg-transparent py-0.5 text-lg font-semibold hover:border-neutral-300 focus:border-neutral-400 dark:hover:border-neutral-700"
          />
        </div>
        <span role="status" className="py-2 text-xs text-neutral-500">
          {saving.status === "waiting" || saving.status === "saving" ? W.saving : saving.status !== "saved" ? "" : kept ? W.saved : W.notSavedYet}
        </span>
        <div className="flex">
          <Icon of={Undo2} label={W.undo} disabled={!canUndo(history)} onClick={() => step("undo")} />
          <Icon of={Redo2} label={W.redo} disabled={!canRedo(history)} onClick={() => step("redo")} />
        </div>
        <Button disabled={!count} onClick={() => setOpen("download")}>
          <Download size={14} />
          {FILE_WORDS.download}
        </Button>
        <Button disabled={!count} onClick={() => setOpen("preview")}>
          <Eye size={14} />
          {FILE_WORDS.preview}
        </Button>
      </div>

      {saving.status === "conflict" ? (
        <Notice tone="err" text={W.changed}>
          <Button onClick={() => keepMine(false)}>{W.useTheirs}</Button>
          <Button onClick={() => keepMine(true)}>{W.keepMine}</Button>
        </Notice>
      ) : saving.status === "failed" ? (
        <Notice tone="err" text={NOT_SAVED[saving.why ?? ""] ?? W.notSaved}>
          <Button onClick={() => void saver.now()}>{W.tryAgain}</Button>
        </Notice>
      ) : came ? (
        <Notice tone="info" text={came} />
      ) : approved && saving.version === version && saving.status === "saved" ? (
        <Notice tone="info" text={W.approved} />
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[86px_minmax(0,6fr)_minmax(0,7fr)]">
        <ol aria-label={W.slides} className="flex gap-2 overflow-x-auto p-1 lg:max-h-[calc(100dvh-8rem)] lg:flex-col lg:self-start lg:overflow-y-auto">
          {words.slides.map((each, i) => {
            const its = looks.slides.get(each.id);
            return (
              <li key={each.id} className="w-[70px] shrink-0">
                <button
                  type="button"
                  aria-label={inTurn([readOut(each, i + 1, count, its), ...(unfinishedOn(each).length ? [CHECK_WORDS.slideLeft] : [])])}
                  aria-current={i === at}
                  onClick={() => setSelected(each.id)}
                  className={`relative block w-full overflow-hidden rounded ring-2 ${i === at ? "ring-blue-600" : "ring-transparent hover:ring-neutral-300 dark:hover:ring-neutral-700"}`}
                >
                  <SlideShown look={its} logos={looks.logos} className="block w-full" />
                  {unfinishedOn(each).length ? <span aria-hidden title={CHECK_WORDS.slideLeft} className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-amber-500" /> : null}
                </button>
              </li>
            );
          })}
          <li className="w-[70px] shrink-0">
            <button
              type="button"
              aria-label={W.add}
              title={count < L.slides ? W.add : W.full(L.slides)}
              disabled={count >= L.slides}
              onClick={() => add(emptySlide("screens"))}
              className="flex aspect-[4/5] w-full items-center justify-center rounded border border-dashed border-neutral-300 text-neutral-500 hover:border-neutral-500 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:hover:text-neutral-100"
            >
              <Plus size={18} />
            </button>
          </li>
        </ol>

        <div className="space-y-3 rounded-lg bg-neutral-100 p-4 dark:bg-neutral-900 lg:sticky lg:top-4 lg:self-start">
          {slide ? (
            <>
              <SlideShown look={look} logos={looks.logos} label={readOut(slide, at + 1, count, look)} className="mx-auto w-full max-w-[390px] shadow-lg" />
              <div className="flex items-center justify-center gap-1">
                <Icon of={ArrowLeft} label={W.earlier} disabled={!at} onClick={() => change((now) => moveSlide(now, slide.id, -1))} />
                <span className="px-2 text-xs text-neutral-500">{W.slide(at + 1, count)}</span>
                <Icon of={ArrowRight} label={W.later} disabled={at === count - 1} onClick={() => change((now) => moveSlide(now, slide.id, 1))} />
                <Icon of={Copy} label={W.copy} disabled={count >= L.slides} onClick={() => add({ ...slide, id: newId() })} />
                <Icon of={Trash2} label={W.remove} onClick={() => remove(slide)} />
              </div>
              {looks.why ? (
                <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
                  {NOT_SHOWN[looks.why] ?? W.notShown}
                </p>
              ) : null}
              <AskVizzy
                key={`ask.${slide.id}`}
                slide={slide.id}
                pictures={canSuggest}
                text={typed[slide.id] ?? ""}
                onText={(make) => setTyped((now) => ({ ...now, [slide.id]: make(now[slide.id] ?? "") }))}
                asked={asking.asked}
                askedAt={askedAt}
                onAsk={(what, text) => asking.ask(slide.id, what, text)}
              />
              <SlideChecks slide={slide} look={look} brand={looks.brand} madeUp={cutsOn(slide).some((cut) => pictures?.find(({ id }) => id === cut.picture)?.madeUp)} />
            </>
          ) : (
            <div className="space-y-3 py-16 text-center text-sm text-neutral-500">
              <p>{W.none}</p>
              <Button onClick={() => add(emptySlide("cover"))}>
                <Plus size={14} />
                {W.add}
              </Button>
            </div>
          )}
        </div>

        {slide ? (
          <SlideFields
            key={slide.id}
            slide={slide}
            alt={look?.alt}
            shelf={shelf}
            tried={tried}
            onSuggest={canSuggest ? () => void asking.ask(slide.id, "picture", "") : undefined}
            working={!!asking.asked?.working}
            onChange={(make, typing) => change((now) => changeSlide(now, slide.id, make), typing && `${slide.id}.${typing}`)}
          />
        ) : null}
      </div>

      {open === "preview" ? <CarouselPreview body={body} words={words} looks={looks} onClose={() => setOpen(null)} /> : null}
      {open === "download" ? <CarouselDownload title={words.title} workspaceId={workspaceId} make={files} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

const Icon = ({ of: Drawn, label, ...rest }: { of: LucideIcon; label: string; disabled?: boolean; onClick: () => void }) => (
  <button type="button" aria-label={label} title={label} className="rounded p-2 text-neutral-600 hover:bg-neutral-200 disabled:opacity-30 disabled:hover:bg-transparent dark:text-neutral-300 dark:hover:bg-neutral-800" {...rest}>
    <Drawn size={16} />
  </button>
);

const Notice = ({ tone, text, children }: { tone: "err" | "info"; text: string; children?: ReactNode }) => (
  <div role={tone === "err" ? "alert" : "status"} className="flex flex-wrap items-center gap-2">
    <Banner tone={tone}>{text}</Banner>
    {children}
  </div>
);
