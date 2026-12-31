import { useEffect, useState } from "react";
import { AUTOSAVE_DELAY_MS, canSendNow, isSettled, mayLoseChanges, settledNow, shouldSave, startSave, stepSave, type SaveEvent, type SaveStatus } from "@/components/sites/editor/autosave";
import type { Carousel, CarouselWords } from "@/lib/carousel/types";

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
      const body = JSON.stringify({ base: Number(state.updatedAt), carousel: words });
      step({ type: "send" });
      // Kept alive when the page goes, up to what a browser takes for that.
      const keepalive = leaving && new TextEncoder().encode(body).length < 60_000;
      const res = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as { carousel?: Carousel | null; error?: string } | null;
      why = undefined;
      if (res?.ok && out?.carousel) step({ type: "saved", updatedAt: String(out.carousel.version) });
      else if (out?.error === "changed") somebodyElse(out.carousel ?? null);
      else {
        why = out?.error ?? "no_answer";
        step({ type: "failed" });
      }
      // What changed meanwhile waits for typing to stop, unless the person is leaving or something waits for it.
      if (!shouldSave(state) || !(leaving || waiting.length)) return;
    }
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
    /** Somebody else's change came to light another way, such as when making the files. */
    somebodyElse,
    /** The person has chosen. The next save goes over the other one, whichever they kept. */
    chosen(): void {
      const over = theirs?.version ?? 0;
      theirs = undefined;
      step({ type: "reset", updatedAt: String(over) });
    },
    leaving(now: boolean): void {
      leaving = now;
      if (now) void send();
    },
  };
}

/** The saver for one post, which also saves when the person leaves, and asks them to stay while a change could be lost. */
export function useCarouselSaver(url: string, version: number) {
  const [saving, setSaving] = useState<Saving>({ status: "saved", version, atRisk: false });
  const [saver] = useState(() => carouselSaver(url, version, setSaving));

  useEffect(() => {
    saver.leaving(false);
    const leave = () => saver.leaving(true);
    const hidden = () => saver.leaving(document.visibilityState === "hidden");
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      leave();
    };
  }, [saver]);

  useEffect(() => {
    if (!saving.atRisk) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [saving.atRisk]);

  return { saving, saver };
}
