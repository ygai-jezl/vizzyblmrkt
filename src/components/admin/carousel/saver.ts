import { useEffect, useRef, useState } from "react";
import { AUTOSAVE_DELAY_MS, canSendNow, isSettled, mayLoseChanges, settledNow, shouldSave, startSave, stepSave, type SaveEvent, type SaveStatus } from "@/components/sites/editor/autosave";
import { sameWords, wordsOf } from "@/lib/carousel/edit";
import type { Carousel, CarouselWords } from "@/lib/carousel/types";
import { EDITOR_WORDS as W } from "@/lib/carousel/words";

/** Where saving a carousel stands. */
export interface Saving {
  status: SaveStatus;
  /** The version that's saved, 0 for none yet. */
  version: number;
  /** Leaving now could lose a change. */
  atRisk: boolean;
  /** Why the last save failed, as the server names it. */
  why?: string;
  /** What somebody else saved meanwhile, until the person says which one to keep. Null when they took it away. */
  theirs?: Carousel | null;
}

/**
 * Saves a carousel as somebody changes it: a moment after typing stops, over the version they
 * changed, by the page editor's own steps (sites/editor/autosave.ts). When somebody else has saved
 * since, it stops until the person has chosen which one to keep.
 */
export function carouselSaver(url: string, version: number, onChange: (saving: Saving) => void) {
  let state = startSave(String(version));
  let words: CarouselWords | null = null;
  let why: string | undefined;
  let theirs: Carousel | null | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: ((saving: Saving) => void)[] = [];
  let leaving = false;
  /** Saves that never got an answer. Any of them may have been kept all the same. */
  let unanswered: CarouselWords[] = [];

  const saving = (): Saving => ({
    status: state.status,
    version: Number(state.updatedAt),
    atRisk: mayLoseChanges(state) || state.status === "conflict",
    ...(why ? { why } : {}),
    ...(theirs === undefined ? {} : { theirs }),
  });

  function step(event: SaveEvent): void {
    state = stepSave(state, event);
    clearTimeout(timer);
    if (shouldSave(state)) timer = setTimeout(() => void send(), AUTOSAVE_DELAY_MS);
    if (isSettled(state.status)) for (const tell of waiting.splice(0)) tell(saving());
    onChange(saving());
  }

  async function send(): Promise<void> {
    while (words && canSendNow(state)) {
      const sent = words;
      const body = JSON.stringify({ base: Number(state.updatedAt), carousel: sent });
      step({ type: "send" });
      // Kept alive when the page goes, up to what a browser takes for that.
      const keepalive = leaving && new TextEncoder().encode(body).length < 60_000;
      const res = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as { carousel?: Carousel | null; error?: string } | null;
      why = undefined;
      if (res?.ok && out?.carousel) {
        unanswered = [];
        step({ type: "saved", updatedAt: String(out.carousel.version) });
      } else if (out?.error === "changed") {
        const { carousel = null } = out;
        if (carousel && unanswered.some((mine) => sameWords(mine, wordsOf(carousel)))) goOnFrom(carousel.version);
        else somebodyElse(carousel);
      } else {
        why = out?.error ?? "no_answer";
        if (!out?.error) unanswered.push(sent);
        step({ type: "failed" });
      }
      // What changed meanwhile waits for typing to stop, unless the person is leaving or something waits for it.
      if (!shouldSave(state) || !(leaving || waiting.length)) return;
    }
  }

  /** It was this page's own save that came in between, and only its answer was lost. What's written since goes over it. */
  function goOnFrom(version: number): void {
    unanswered = [];
    state = stepSave(state, { type: "reset", updatedAt: String(version) });
    step({ type: "edit" });
  }

  function somebodyElse(carousel: Carousel | null): void {
    theirs = carousel;
    step({ type: "conflict" });
  }

  return {
    edited(next: CarouselWords): void {
      words = next;
      step({ type: "edit" });
    },
    /** Saves what isn't saved yet, a failed save too, and answers once it's saved or can't be. */
    now(): Promise<Saving> {
      if (settledNow(state.status)) return Promise.resolve(saving());
      const settled = new Promise<Saving>((tell) => waiting.push(tell));
      void send();
      return settled;
    },
    /** The connection is back: a save that got no answer goes again. */
    online(): void {
      if (state.status === "failed" && why === "no_answer") void send();
    },
    /** Somebody else's change came to light another way, such as when making the files. */
    somebodyElse,
    /** A newer version came from elsewhere, such as Vizzy's from the chat, to go on from. No while something here isn't saved yet: saving it finds the other one. */
    adopt(version: number): boolean {
      if (state.status !== "saved" || version <= Number(state.updatedAt)) return false;
      step({ type: "reset", updatedAt: String(version) });
      return true;
    },
    /** The person has chosen. The next save goes over the other one, whichever they kept. */
    chosen(): void {
      const over = theirs?.version ?? 0;
      theirs = undefined;
      unanswered = [];
      step({ type: "reset", updatedAt: String(over) });
    },
    leaving(now: boolean): void {
      leaving = now;
      if (now) void send();
    },
  };
}

/** Whether a click follows a link that leaves this page in this tab. */
export function leaves(e: Pick<MouseEvent, "target" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, here: string): boolean {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download") || !["", "_self"].includes(link.target)) return false;
  return link.href.split("#")[0] !== here.split("#")[0];
}

/**
 * The saver for one post, which also saves when the person leaves, and asks them to stay while a
 * change could be lost. `onLeft`: they have gone to another page, and something was saved here.
 */
export function useCarouselSaver(url: string, version: number, onLeft: () => void) {
  const [saving, setSaving] = useState<Saving>({ status: "saved", version, atRisk: false });
  const [saver] = useState(() => carouselSaver(url, version, setSaving));
  const left = useRef(onLeft);
  left.current = onLeft;

  useEffect(() => {
    saver.leaving(false);
    const leave = () => saver.leaving(true);
    const hidden = () => saver.leaving(document.visibilityState === "hidden");
    window.addEventListener("pagehide", leave);
    window.addEventListener("online", saver.online);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("online", saver.online);
      document.removeEventListener("visibilitychange", hidden);
      leave();
      void saver.now().then((last) => last.version !== version && left.current());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the one this page opened with.
  }, [saver]);

  useEffect(() => {
    if (!saving.atRisk) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [saving.atRisk]);

  // Going to another page of the app doesn't unload this one. A save on its way still arrives then, and these two wouldn't.
  // The last answer counts, also while somebody types on after a save that failed.
  const stuck = saving.status === "conflict" || saving.why !== undefined;
  useEffect(() => {
    if (!stuck) return;
    const ask = (e: MouseEvent) => {
      if (!leaves(e, location.href) || window.confirm(W.leave)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("click", ask, true);
    return () => document.removeEventListener("click", ask, true);
  }, [stuck]);

  return { saving, saver };
}
