"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HINT_MS, deckTarget, presentAction, stepTo } from "@/lib/raise/docs/present";
import { partTargets, partTimerLines, type ScriptView } from "@/lib/raise/docs/scriptView";
import { renderText } from "@/lib/raise/docs/text";
import { PRESENT_WORDS, SCRIPT_WORDS } from "@/lib/raise/docs/words";

export interface ScriptRehearseProps {
  script: ScriptView;
  /** "Investor deck, seed", under the script's title. */
  kindLabel: string;
  language: string;
  dir: "ltr" | "rtl";
  onClose: () => void;
}

const CONTROL = "rounded-md border border-white/30 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-40";

/**
 * Rehearse a pitch script: full screen, one part at a time, with a timer for the part and the whole.
 * Each part's target is how long its words take to say. If the browser refuses full screen, it fills
 * the window instead.
 */
export function ScriptRehearse({ script, kindLabel, language, dir, onClose }: ScriptRehearseProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(0);
  const [hint, setHint] = useState(true);
  const [allStart, setAllStart] = useState(() => Date.now());
  const [partStart, setPartStart] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const total = script.parts.length;

  const go = useCallback(
    (action: "next" | "back" | "first" | "last") => {
      const next = stepTo(index, total, action);
      if (next === index) return;
      setIndex(next);
      setPartStart(Date.now());
    },
    [index, total],
  );
  const restart = useCallback(() => {
    const t = Date.now();
    setAllStart(t);
    setPartStart(t);
    setNow(t);
  }, []);

  useEffect(() => {
    const el = root.current;
    let entered = false;
    const onChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) onClose();
    };
    document.addEventListener("fullscreenchange", onChange);
    if (el?.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    };
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = presentAction(e.key);
      if (!action || action === "notes") return;
      e.preventDefault();
      if (action === "leave") onClose();
      else if (action === "timer") restart();
      else go(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose, restart]);

  useEffect(() => {
    const t = window.setTimeout(() => setHint(false), HINT_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 500);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(tick);
    };
  }, []);

  return (
    <RehearseScreen
      rootRef={root}
      script={script}
      kindLabel={kindLabel}
      language={language}
      dir={dir}
      index={index}
      hint={hint}
      elapsed={{ part: (now - partStart) / 1000, total: (now - allStart) / 1000 }}
      onGo={go}
      onRestart={restart}
      onClose={onClose}
    />
  );
}

export interface RehearseScreenProps extends Omit<ScriptRehearseProps, "onClose"> {
  rootRef?: React.Ref<HTMLDivElement>;
  index: number;
  hint: boolean;
  /** Seconds on this part and on the whole. */
  elapsed: { part: number; total: number };
  onGo: (action: "next" | "back") => void;
  onRestart: () => void;
  onClose: () => void;
}

/** The screen itself. No hooks. */
export function RehearseScreen({ rootRef, script, kindLabel, language, dir, index, hint, elapsed, onGo, onRestart, onClose }: RehearseScreenProps) {
  const part = script.parts[index] ?? script.parts[0]!;
  const targets = partTargets(script.parts);
  const timer = partTimerLines({ partElapsed: elapsed.part, partTarget: targets[index] ?? 0, totalElapsed: elapsed.total, totalTarget: deckTarget(targets) });
  const said = renderText(part.text, script.blocks).trim();
  const title = SCRIPT_WORDS.title(script.minutes);
  return (
    <div ref={rootRef} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] !mt-0 flex flex-col bg-neutral-950 text-white">
      <div className="px-6 pt-5 text-sm text-white/70">
        {title} · {kindLabel}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col justify-center gap-4 overflow-y-auto px-6 py-8 sm:px-16">
        <span className="text-xs font-semibold uppercase tracking-widest text-white/60">{part.label}</span>
        <p {...(language === "en" ? {} : { lang: language, dir })} className="max-w-4xl whitespace-pre-wrap text-2xl leading-relaxed sm:text-4xl">
          {said}
        </p>
        {hint ? (
          <p role="status" className="pointer-events-none absolute inset-x-0 bottom-6 mx-auto w-fit rounded-md bg-black/70 px-4 py-2 text-sm">
            {SCRIPT_WORDS.rehearseWords.hint}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-white/15 px-4 py-2 text-sm">
        <span className="text-white/70">{SCRIPT_WORDS.rehearseWords.partOf(index + 1, script.parts.length)}</span>
        <span data-over={timer.over ? "true" : undefined} className={timer.over ? "font-semibold text-amber-400" : "text-white/90"}>
          {timer.part}
        </span>
        <span className="text-white/70">{timer.total}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" className={CONTROL} onClick={() => onGo("back")} disabled={index === 0}>
            {PRESENT_WORDS.back}
          </button>
          <button type="button" className={CONTROL} onClick={() => onGo("next")} disabled={index === script.parts.length - 1}>
            {PRESENT_WORDS.next}
          </button>
          <button type="button" className={CONTROL} onClick={onRestart}>
            {PRESENT_WORDS.restart}
          </button>
          <button type="button" className={CONTROL} onClick={onClose}>
            {PRESENT_WORDS.leave}
          </button>
        </span>
      </div>
    </div>
  );
}
