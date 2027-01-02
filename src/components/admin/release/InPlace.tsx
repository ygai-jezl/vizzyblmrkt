"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent } from "react";
import { caretToEnd, putAtCaret, readText } from "@/components/sites/editor/EditableText";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";

// The server draws this page too, where there is nothing to lay out.
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** What stands in an empty field. It is drawn, so it is never read as the field's words, and English, whichever way the words round it run. */
const GAP = "after:content-[attr(data-gap)] after:[direction:ltr] after:[unicode-bidi:isolate]";
const ASKS = `${GAP} after:text-amber-800 dark:after:text-amber-300`;
const OFFERS = `${GAP} after:text-neutral-500 dark:after:text-neutral-400`;

/** Where the stretch that is different ends in the new words: where whoever changed them is. */
function endOfChange(was: string, now: string): number {
  const most = Math.min(was.length, now.length);
  let same = 0;
  while (same < most && was[same] === now[same]) same++;
  let after = 0;
  while (after < most - same && was.at(-1 - after) === now.at(-1 - after)) after++;
  return now.length - after;
}

/**
 * One text of a release, changed where it is read: no box, only the words in the look the release
 * gives them. Like the site builder's EditableText, but it can run on in a line with other words,
 * and it stops at what a release can hold, so nothing typed is ever refused later.
 */
export function InPlace({
  id,
  label,
  gap,
  optional,
  value,
  most,
  lines,
  block,
  lang,
  still,
  hint,
  className = "",
  onChange,
}: {
  id: string;
  /** Its name, which is only read out. */
  label: string;
  /** What stands there while it is empty. */
  gap: string;
  /** It may stay empty, so what stands there doesn't ask for attention. */
  optional?: boolean;
  value: string;
  most: number;
  /** It can have more than one line. */
  lines?: boolean;
  /** It is a paragraph of its own. Without it, it runs on in a line with other words. */
  block?: boolean;
  lang?: string;
  /** It can't be changed just now. */
  still: boolean;
  /** The id of what explains it. */
  hint?: string;
  className?: string;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // Drawn once with the page. From then on the words on screen are the browser's, and React leaves them alone.
  const [first] = useState(value);
  const [full, setFull] = useState(false);
  // Capitals that are only the look of it, as the place has, are never read as its words.
  const read = () => (lines ? readText(ref.current!) : ref.current!.textContent!);
  const empty = !value.trim();
  // Safari puts the caret beside an empty field that runs on in a line, so one is a box of its own until it has words.
  const shape = block ? "block" : empty ? "inline-block max-w-full" : "";
  const onOneLine = (text: string) => (lines ? text : text.replace(/\s*\n\s*/g, " "));

  function show(words: string): void {
    const field = ref.current!;
    const at = endOfChange(read(), words);
    field.textContent = words;
    if (document.activeElement === field) getSelection()?.collapse(field.firstChild ?? field, at);
  }
  // Undo, a newer version or the AI changed it.
  useBeforePaint(() => {
    if (read() !== value) show(value);
  }, [value]);
  // No browser puts a caret in a field that got the keyboard while it couldn't be changed.
  useEffect(() => {
    const field = ref.current!;
    if (!still && document.activeElement === field && !field.contains(getSelection()?.focusNode ?? null)) caretToEnd(field);
  }, [still]);

  /** `composing`: a word is still being put together by the keyboard, so what is on screen is left alone. */
  function take(composing = false): void {
    if (still) return show(value);
    const words = onOneLine(read());
    if (words.length > most) {
      if (composing) return;
      setFull(true);
      return show(value);
    }
    setFull(false);
    // What a browser leaves behind in an empty field would stand in its way.
    if (!words && !composing) ref.current!.replaceChildren();
    if (words !== value) onChange(words);
  }
  /** Only its words, and as many of them as there is room for. */
  function paste(e: ClipboardEvent): void {
    e.preventDefault();
    if (still) return;
    const text = onOneLine(e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n"));
    window.getSelection()?.deleteFromDocument();
    // Never half of a letter that takes two.
    const fits = text.slice(0, Math.max(0, most - read().length)).replace(/[\uD800-\uDBFF]$/, "");
    putAtCaret(fits);
    take();
    setFull(fits !== text);
  }

  return (
    <>
      <span
        ref={ref}
        id={id}
        role="textbox"
        tabIndex={0}
        aria-label={label}
        aria-placeholder={gap}
        aria-multiline={Boolean(lines)}
        aria-readonly={still}
        aria-describedby={hint}
        lang={lang}
        contentEditable={still ? false : "plaintext-only"}
        suppressContentEditableWarning
        spellCheck
        data-gap={gap}
        className={`whitespace-pre-wrap outline-none [overflow-wrap:anywhere] ${shape} ${still ? "" : "cursor-text"} ${!empty ? "" : optional ? OFFERS : ASKS} ${className}`}
        onInput={(e) => take((e.nativeEvent as InputEvent).isComposing)}
        onCompositionEnd={() => take()}
        onPaste={paste}
        // Safari takes words out of where they are dragged from, and the news box loses them too.
        onDragStart={(e) => e.preventDefault()}
        onDrop={(e) => e.preventDefault()}
        onBlur={() => setFull(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !lines) e.preventDefault();
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      >
        {first}
      </span>
      {full ? (
        <span role="status" className="ms-1 text-xs font-normal normal-case text-amber-800 dark:text-amber-300">
          {W.noMore}
        </span>
      ) : null}
    </>
  );
}
