import { useEffect, useRef, useState } from "react";
import { AUTOSAVE_DELAY_MS, canSendNow, isSettled, mayLoseChanges, settledNow, shouldSave, startSave, stepSave, type SaveEvent, type SaveStatus } from "@/components/sites/editor/autosave";

/**
 * Saving something with a version as somebody changes it, such as a carousel or a press release: a
 * moment after typing stops, over the version they changed, by the page editor's own steps
 * (sites/editor/autosave.ts). When somebody else has saved since, it stops until the person has
 * chosen which one to keep.
 */

/** What is saved this way: `Words` is what somebody changes, `Kept` what the server keeps of it. */
export interface Saved<Words, Kept extends { version: number }> {
  /** Its name in what is sent and in the answer. */
  name: string;
  /** Whether somebody's words are what the server keeps, which tidies them first. */
  isKept: (words: Words, kept: Kept) => boolean;
  /** What else goes with each save, such as the approval this page knows of. */
  also?: () => object;
  /** What is asked before they go to another page without their last changes. */
  leave: string;
}

/** Where saving stands. */
export interface Saving<Kept> {
  status: SaveStatus;
  /** The version that's saved, 0 for none yet. */
  version: number;
  /** Leaving now could lose a change. */
  atRisk: boolean;
  /** Why the last save failed, as the server names it. */
  why?: string;
  /** What somebody else saved meanwhile, until the person says which one to keep. It can be the same version, with an approval on it. Null when they took it away. */
  theirs?: Kept | null;
}

/** `onKept` gets what the server keeps, each time it has kept something. */
export function versionSaver<Words, Kept extends { version: number }>({ name, isKept, also }: Saved<Words, Kept>, url: string, version: number, onChange: (saving: Saving<Kept>) => void, onKept?: (kept: Kept) => void) {
  let state = startSave(String(version));
  let words: Words | null = null;
  let why: string | undefined;
  let theirs: Kept | null | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: ((saving: Saving<Kept>) => void)[] = [];
  let leaving = false;
  /** Saves that never got an answer. Any of them may have been kept all the same. */
  let unanswered: Words[] = [];

  const saving = (): Saving<Kept> => ({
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
      const body = JSON.stringify({ base: Number(state.updatedAt), ...also?.(), [name]: sent });
      step({ type: "send" });
      // Kept alive when the page goes, up to what a browser takes for that.
      const keepalive = leaving && new TextEncoder().encode(body).length < 60_000;
      const res = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as ({ error?: string } & Record<string, unknown>) | null;
      const kept = (out?.[name] ?? null) as Kept | null;
      why = undefined;
      if (res?.ok && kept) {
        unanswered = [];
        onKept?.(kept);
        step({ type: "saved", updatedAt: String(kept.version) });
      } else if (out?.error === "changed") {
        if (kept && unanswered.some((mine) => isKept(mine, kept))) goOnFrom(kept.version);
        else somebodyElse(kept);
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

  function somebodyElse(kept: Kept | null): void {
    theirs = kept;
    step({ type: "conflict" });
  }

  /** The server changed it from the version saved here, and the page shows that now. The next save goes over it. */
  function took(version: number): void {
    theirs = undefined;
    unanswered = [];
    step({ type: "reset", updatedAt: String(version) });
  }

  return {
    edited(next: Words): void {
      words = next;
      step({ type: "edit" });
    },
    /** Saves what isn't saved yet, a failed save too, and answers once it's saved or can't be. */
    now(): Promise<Saving<Kept>> {
      if (settledNow(state.status)) return Promise.resolve(saving());
      const settled = new Promise<Saving<Kept>>((tell) => waiting.push(tell));
      void send();
      return settled;
    },
    /** The connection is back: a save that got no answer goes again. */
    online(): void {
      if (state.status === "failed" && why === "no_answer") void send();
    },
    /** Somebody else's change came to light another way, such as when making the files. */
    somebodyElse,
    took,
    /** A newer version came from elsewhere, such as Vizzy's from the chat, to go on from. No while something here isn't saved yet: saving it finds the other one. */
    adopt(version: number): boolean {
      if (state.status !== "saved" || version <= Number(state.updatedAt)) return false;
      took(version);
      return true;
    },
    /** The person has chosen. The next save goes over the other one, whichever they kept. Gives back what was sent and never answered: the other one may have been made over any of it. */
    chosen(): readonly Words[] {
      const sent = unanswered;
      took(theirs?.version ?? 0);
      return sent;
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
 * The saver for one page, which also saves when the person leaves, and asks them to stay while a
 * change could be lost. `onLeft`: they have gone to another page, and something was saved here.
 */
export function useVersionSaver<Words, Kept extends { version: number }>(saved: Saved<Words, Kept>, url: string, version: number, onLeft: () => void, onKept?: (kept: Kept) => void) {
  const [saving, setSaving] = useState<Saving<Kept>>({ status: "saved", version, atRisk: false });
  const [saver] = useState(() => versionSaver(saved, url, version, setSaving, onKept));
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

  // Going to another page of the app doesn't unload this one. A save on its way still arrives then, and these two wouldn't.
  // The last answer counts, also while somebody types on after a save that failed.
  const stuck = saving.status === "conflict" || saving.why !== undefined;
  useAskToStay(saving.atRisk, stuck ? saved.leave : null);

  return { saving, saver };
}

/** Asks before somebody leaves: for another site, or this page again, in the browser's own words, and for another page of the app in ours. */
export function useAskToStay(unloading: boolean, going: string | null): void {
  useEffect(() => {
    if (!unloading) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unloading]);

  useEffect(() => {
    if (!going) return;
    const ask = (e: MouseEvent) => {
      if (!leaves(e, location.href) || window.confirm(going)) return;
      e.preventDefault();
      // A page can have two reasons to ask, and one no is enough.
      e.stopImmediatePropagation();
    };
    document.addEventListener("click", ask, true);
    return () => document.removeEventListener("click", ask, true);
  }, [going]);
}
