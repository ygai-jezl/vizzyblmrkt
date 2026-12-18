"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import type { PageCheck } from "@/lib/types/sitePage";
import { AUTOSAVE_DELAY_MS, canSendNow, mayLoseChanges, settledNow, shouldSave, startSave, stepSave, waiterStep, type SaveEvent, type SaveState, type SaveStatus } from "./autosave";
import { draftProblems, type DraftProblem } from "./draftEdits";

/** What the server answers to a save. */
export interface SavedDraftReply {
  updatedAt: string;
  checks: PageCheck[];
  draftChanged: boolean;
}

/** The server's reasons a draft won't save, as the panel marks them. */
export function issuesToProblems(draft: PageDraft, issues: unknown): DraftProblem[] {
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue) => {
    const path = typeof issue?.path === "string" ? issue.path : "";
    const [top, index, ...rest] = path.split(".");
    const block = top === "blocks" && index !== undefined ? draft.blocks[Number(index)] : undefined;
    return block ? [{ blockId: block.id, path: rest.join("."), problem: typeof issue?.problem === "string" ? issue.problem : "invalid" }] : [];
  });
}

/**
 * Saves the editor's draft as the person works (SITES_EDITOR_ENABLED): AUTOSAVE_DELAY_MS after
 * typing stops, and when they leave the page or close the editor. Each save sends the draft's
 * `updatedAt` from the last save; a 409 means someone else changed the draft, and saving stops.
 * A field that won't save is caught here first, with the server's own schema. Closing the page
 * while a change could be lost asks first.
 */
export function useDraftAutosave({ api, updatedAt, onSaved }: { api: string; updatedAt: string; onSaved: (reply: SavedDraftReply, sent: PageDraft) => void }) {
  const [state, setState] = useState<SaveState>(() => startSave(updatedAt));
  const [problems, setProblems] = useState<DraftProblem[]>([]);
  const draftRef = useRef<PageDraft | null>(null);
  const stateRef = useRef<SaveState>(state);
  // True while the page is hidden or going, or the editor is gone: the wait for typing to stop
  // won't run then, so a change made mid save is sent straight after it, kept alive.
  const leavingRef = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  // Those waiting for saving to settle (whenSaved), and the send to call when a change made mid save
  // still waits: someone is waiting, so it goes at once rather than after the usual pause.
  const waitersRef = useRef<Array<(status: SaveStatus) => void>>([]);
  const sendRef = useRef<(now?: boolean) => Promise<void>>(async () => undefined);

  // Steps the state at once, not at the next render, so two calls in one tick (pagehide straight
  // after visibilitychange) see each other and only one save goes.
  const dispatch = useCallback((event: SaveEvent) => {
    stateRef.current = stepSave(stateRef.current, event);
    setState(stateRef.current);
    if (waitersRef.current.length === 0) return;
    const status = stateRef.current.status;
    const next = waiterStep(status);
    if (next === "answer") {
      const waiting = waitersRef.current;
      waitersRef.current = [];
      for (const resolve of waiting) resolve(status);
    } else if (next === "send") {
      queueMicrotask(() => void sendRef.current(true));
    }
  }, []);

  const send = useCallback(
    async (now = false) => {
      let ready = now ? canSendNow : shouldSave;
      while (draftRef.current && ready(stateRef.current)) {
        const draft = draftRef.current;
        const found = draftProblems(draft);
        setProblems(found);
        if (found.length > 0) {
          dispatch({ type: "invalid" });
          return;
        }
        const expectUpdatedAt = stateRef.current.updatedAt;
        dispatch({ type: "send" });
        const res = await fetch(`${api}/draft`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ draft, expectUpdatedAt }),
          keepalive: leavingRef.current,
        }).catch(() => null);
        const out = (await res?.json().catch(() => null)) as { saved?: SavedDraftReply; error?: string; issues?: unknown } | null;
        if (res?.ok && out?.saved) {
          dispatch({ type: "saved", updatedAt: out.saved.updatedAt });
          onSavedRef.current(out.saved, draft);
        } else if (res?.status === 409 && out?.error === "draft_changed") {
          dispatch({ type: "conflict" });
          return;
        } else if (res?.status === 400 && out?.error === "invalid_draft") {
          setProblems(issuesToProblems(draft, out.issues));
          dispatch({ type: "invalid" });
          return;
        } else {
          dispatch({ type: "failed" });
        }
        // Still here? A change made while that save was on its way is now waiting, and leaving
        // means nothing else will send it.
        if (!leavingRef.current) return;
        ready = shouldSave;
      }
    },
    [api, dispatch],
  );

  sendRef.current = send;

  // Save once typing stops: each change starts the wait again.
  useEffect(() => {
    if (!shouldSave(state)) return;
    const timer = setTimeout(() => void send(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state, send]);

  // Save straight away when the person leaves: the page hides, closes, or the editor goes. A save
  // that failed is tried once more then.
  useEffect(() => {
    leavingRef.current = false;
    const leave = () => {
      leavingRef.current = true;
      void send(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
      else leavingRef.current = false;
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      leave();
    };
  }, [send]);

  // Closing the page while a change could be lost asks first.
  const atRisk = mayLoseChanges(state);
  useEffect(() => {
    if (!atRisk) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  /** The draft changed: save it once typing stops. */
  const edited = useCallback(
    (draft: PageDraft) => {
      draftRef.current = draft;
      dispatch({ type: "edit" });
    },
    [dispatch],
  );

  /** The draft was replaced from the server (a publish or a restore). */
  const reset = useCallback(
    (nextUpdatedAt: string, draft: PageDraft) => {
      draftRef.current = draft;
      setProblems([]);
      dispatch({ type: "reset", updatedAt: nextUpdatedAt });
    },
    [dispatch],
  );

  /** A publish or restore found the draft changed elsewhere: saving stops, as for a save. */
  const conflict = useCallback(() => dispatch({ type: "conflict" }), [dispatch]);

  /** Save now if anything waits, or try a failed save again (Done). */
  const flush = useCallback(() => void send(true), [send]);

  /**
   * Save now and answer once saving settles: "saved" when every change is saved, else why not
   * ("failed", "invalid" or "conflict"). Asking Vizzy about a block waits on it, so Vizzy reads
   * the words the person sees.
   */
  const whenSaved = useCallback((): Promise<SaveStatus> => {
    const now = settledNow(stateRef.current.status);
    if (now) return Promise.resolve(now);
    const settled = new Promise<SaveStatus>((resolve) => waitersRef.current.push(resolve));
    void send(true);
    return settled;
  }, [send]);

  return { state, problems, edited, reset, conflict, flush, whenSaved };
}
