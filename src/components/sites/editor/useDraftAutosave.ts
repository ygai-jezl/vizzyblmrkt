"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import type { PageCheck } from "@/lib/types/sitePage";
import { AUTOSAVE_DELAY_MS, shouldSave, startSave, stepSave, type SaveState } from "./autosave";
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
 * A field that won't save is caught here first, with the server's own schema.
 */
export function useDraftAutosave({ api, updatedAt, onSaved }: { api: string; updatedAt: string; onSaved: (reply: SavedDraftReply) => void }) {
  const [state, dispatch] = useReducer(stepSave, updatedAt, startSave);
  const [problems, setProblems] = useState<DraftProblem[]>([]);
  const draftRef = useRef<PageDraft | null>(null);
  const stateRef = useRef<SaveState>(state);
  stateRef.current = state;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const send = useCallback(
    async (keepalive = false) => {
      const draft = draftRef.current;
      if (!draft || !shouldSave(stateRef.current)) return;
      const found = draftProblems(draft);
      setProblems(found);
      if (found.length > 0) {
        dispatch({ type: "invalid" });
        return;
      }
      dispatch({ type: "send" });
      const res = await fetch(`${api}/draft`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft, expectUpdatedAt: stateRef.current.updatedAt }),
        keepalive,
      }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as { saved?: SavedDraftReply; error?: string; issues?: unknown } | null;
      if (res?.ok && out?.saved) {
        dispatch({ type: "saved", updatedAt: out.saved.updatedAt });
        onSavedRef.current(out.saved);
        return;
      }
      if (res?.status === 409 && out?.error === "draft_changed") {
        dispatch({ type: "conflict" });
        return;
      }
      if (res?.status === 400 && out?.error === "invalid_draft") {
        setProblems(issuesToProblems(draft, out.issues));
        dispatch({ type: "invalid" });
        return;
      }
      dispatch({ type: "failed" });
    },
    [api],
  );

  // Save once typing stops: each change starts the wait again.
  useEffect(() => {
    if (!shouldSave(state)) return;
    const timer = setTimeout(() => void send(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state, send]);

  // Save straight away when the person leaves: the page hides, closes, or the editor goes.
  useEffect(() => {
    const flush = () => void send(true);
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [send]);

  /** The draft changed: save it once typing stops. */
  const edited = useCallback((draft: PageDraft) => {
    draftRef.current = draft;
    dispatch({ type: "edit" });
  }, []);

  /** The draft was replaced from the server (a publish or a restore). */
  const reset = useCallback((nextUpdatedAt: string, draft: PageDraft) => {
    draftRef.current = draft;
    setProblems([]);
    dispatch({ type: "reset", updatedAt: nextUpdatedAt });
  }, []);

  /** Save now if anything waits (Done). */
  const flush = useCallback(() => void send(), [send]);

  return { state, problems, edited, reset, flush };
}
