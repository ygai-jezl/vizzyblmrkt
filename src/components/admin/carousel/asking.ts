import { useEffect, useRef, useState } from "react";
import { changeSlide, withCovers } from "@/lib/carousel/edit";
import type { CarouselSlide, CarouselWords, Cover } from "@/lib/carousel/types";
import { ASK_WORDS as W, FILE_WORDS } from "@/lib/carousel/words";

export type AskFor = "words" | "picture";
/** What Vizzy was asked about one slide, and what came of it. */
export interface Asked {
  slide: string;
  /** Vizzy is still at it. */
  working?: true;
  /** What to say about it once it's done. */
  say?: string;
  failed?: true;
}

/** Why nothing came of it, by the server's name for it. Anything else is worth trying again. */
const WHY: Record<string, string> = { rate_limited: W.rateLimited, not_included: W.notIncluded, busy: FILE_WORDS.busy };

/**
 * Asks Vizzy to change one slide, one at a time. What comes back goes through `change`, as the
 * person's own changes do, so it is one step of Undo. The slide may have moved meanwhile, and the
 * person may be working on another one.
 */
export function useAsking(url: string, words: () => CarouselWords, change: (make: (words: CarouselWords) => CarouselWords) => void) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const busy = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  /** Yes when the slide was changed. */
  async function ask(slide: string, what: AskFor, text: string): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setAsked({ slide, working: true });
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ carousel: words(), slide, what, ask: text }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { slide?: CarouselSlide; covers?: Cover[]; guessed?: true; same?: true; error?: string } | null;
    busy.current = false;
    if (!here.current) return false;
    const fresh = res?.ok ? out?.slide : undefined;
    if (fresh && words().slides.some(({ id }) => id === slide)) {
      change((now) => withCovers(changeSlide(now, slide, () => fresh), out?.covers ?? []));
      setAsked({ slide, say: out?.guessed ? W.guessed : W.done });
      return true;
    }
    setAsked(res?.ok && (fresh || out?.same) ? { slide, say: fresh ? W.gone : W.same } : { slide, say: WHY[out?.error ?? ""] ?? W.failed, failed: true });
    return false;
  }
  return { asked, ask, /** A change by hand has come since, so what was said of Vizzy's is old. */ settle: () => setAsked((now) => (now?.working ? now : null)) };
}
