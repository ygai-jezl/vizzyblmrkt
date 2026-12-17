"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EDITOR_WORDS as W } from "@/lib/sites/vizzy/words";
import { ASK_MAX, type AskOutcome } from "./askFlow";

/**
 * The selected block's bar and its ask box (VIZZY_SITES_ENABLED): Ask Vizzy about this block opens
 * "What should change in the Hero?" with Ask. Ask waits for the person's changes to save, then
 * asks in the Vizzy panel; the page stays editable meanwhile. Escape closes the box (BlockFrame)
 * and puts the keyboard back on the bar. The box keeps its own Undo for what is typed in it. The
 * editor decides what an ask's outcome does (closing this box, or saying why it didn't go), since it
 * can finish after the person moved to another block. In the full editor (SITES_FULL_EDITOR_ENABLED)
 * the bar also carries the block's tools, before Ask. With `kept`, what is typed and whether the
 * ask waits live in the editor, so a box drawn again (its block moved) keeps them.
 */
export function AskBlock({
  blockId,
  blockName,
  credits,
  asking,
  problem = null,
  onAsking,
  onAsk,
  tools = null,
  kept,
}: {
  blockId: string;
  /** The block's name as the editor shows it: Hero, FAQ. */
  blockName: string;
  /** What a block change costs, from the price table. */
  credits: number;
  asking: boolean;
  /** Why the last ask from this box didn't go, or null. */
  problem?: string | null;
  onAsking: (open: boolean) => void;
  onAsk: (text: string) => Promise<AskOutcome>;
  /** The full editor's tools for this block (BlockTools), drawn on the bar before Ask. */
  tools?: ReactNode;
  /** What the box holds, kept by the editor: it then marks the ask waiting and empties the box once it went. */
  kept?: { text: string; busy: boolean; setText: (text: string) => void };
}) {
  const [ownText, setOwnText] = useState("");
  const [ownBusy, setOwnBusy] = useState(false);
  const text = kept ? kept.text : ownText;
  const setText = kept ? kept.setText : setOwnText;
  const busy = kept ? kept.busy : ownBusy;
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
    if (kept) {
      await onAsk(text);
      return;
    }
    setOwnBusy(true);
    const outcome = await onAsk(text);
    setOwnBusy(false);
    if (outcome === "asked") setOwnText("");
  }

  const id = `yge-ask-${blockId}`;
  return (
    <>
      <div className="yge-bar">
        {tools}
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
