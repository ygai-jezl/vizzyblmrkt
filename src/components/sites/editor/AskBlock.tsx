"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { EDITOR_WORDS as W } from "@/lib/sites/vizzy/words";
import { ASK_MAX, type AskOutcome } from "./askFlow";

/**
 * The selected block's bar and its ask box (VIZZY_SITES_ENABLED): Ask Vizzy about this block opens
 * "What should change in the Hero?" with Ask. Ask waits for the person's changes to save, then
 * asks in the Vizzy panel; the page stays editable meanwhile. Escape closes the box (BlockFrame)
 * and puts the keyboard back on the bar. The box keeps its own Undo for what is typed in it.
 */
export function AskBlock({
  blockId,
  blockName,
  credits,
  asking,
  onAsking,
  onAsk,
}: {
  blockId: string;
  /** The block's name as the editor shows it: Hero, FAQ. */
  blockName: string;
  /** What a block change costs, from the price table. */
  credits: number;
  asking: boolean;
  onAsking: (open: boolean) => void;
  onAsk: (text: string) => Promise<AskOutcome>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasAsking = useRef(asking);

  // Opening puts the keyboard in the box; closing puts it back on the bar, if it was in the box.
  useEffect(() => {
    if (asking && !wasAsking.current) inputRef.current?.focus();
    if (!asking && wasAsking.current) {
      const active = document.activeElement;
      if (!active || active === document.body || !document.contains(active)) toggleRef.current?.focus();
    }
    wasAsking.current = asking;
  }, [asking]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await onAsk(text);
    setBusy(false);
    if (outcome === "asked") {
      setText("");
      onAsking(false);
      return;
    }
    if (outcome !== "empty") setProblem(W.notSaved[outcome]);
  }

  const id = `yge-ask-${blockId}`;
  return (
    <>
      <div className="yge-bar">
        <button ref={toggleRef} type="button" aria-expanded={asking} aria-controls={asking ? id : undefined} onClick={() => onAsking(!asking)}>
          <span aria-hidden="true">✦ </span>
          {W.askButton}
        </button>
      </div>
      {asking ? (
        <form id={id} className="yge-ask" data-yge-own-undo="" aria-label={W.askLabel(blockName)} onSubmit={(e) => void submit(e)}>
          <label htmlFor={`${id}-text`}>{W.askLabel(blockName)}</label>
          <div className="yge-ask-row">
            <input ref={inputRef} id={`${id}-text`} type="text" value={text} maxLength={ASK_MAX} aria-describedby={`${id}-note`} onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={busy || !text.trim()}>
              {busy ? W.asking : W.ask}
            </button>
          </div>
          <p id={`${id}-note`} className="yge-ask-note">
            {W.askNote(credits)}
          </p>
          {problem ? (
            <p role="alert" className="yge-ask-problem">
              {problem}
            </p>
          ) : null}
        </form>
      ) : null}
    </>
  );
}
