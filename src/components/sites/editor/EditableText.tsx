"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { cleanLine, cleanText, COUNT_TOKEN } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";

// The server draws this too (the page view opens straight into the editor with ?edit=1).
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** How long a field's words are once cleaned, as the server counts them against the limit. */
export function cleanLength(text: string, multiline: boolean): number {
  return (multiline ? cleanText(text) : cleanLine(text)).length;
}

/** Whether to show a field's count: within a tenth of its limit, and never more than 20 away. */
export function nearLimit(length: number, max: number): boolean {
  return length >= max - Math.min(20, Math.max(5, Math.round(max / 10)));
}

/** The words in a field as the person sees them, line breaks and all. */
export function readText(el: HTMLElement): string {
  const text = typeof el.innerText === "string" ? el.innerText : (el.textContent ?? "");
  // A field that ends in a line break reads with one extra.
  return text.replace(/\n$/, "");
}

export function caretToEnd(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Puts plain words in place of what is selected, or where the caret is, and the caret after them. */
export function putAtCaret(text: string) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Readies a new block's first field: its starting words selected, so typing replaces them and an
 * arrow key keeps them (focus alone left the caret before them, and typing went in front). Words
 * holding {count}, which the page needs, aren't selected: the caret goes after them instead.
 */
export function readyToType(el: HTMLElement) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.value.includes(COUNT_TOKEN)) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    return;
  }
  const text = el.textContent ?? "";
  if (!text) return;
  if (text.includes(COUNT_TOKEN)) {
    caretToEnd(el);
    return;
  }
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * One field of the page, changed where it sits (SITES_EDITOR_ENABLED): plain text only, pasted
 * text arrives as plain text, Enter does nothing in a one line field, nothing past the limit is
 * taken, and the count shows near it. The words are set from `value` only when they differ from
 * what is on screen, so typing never jumps. The editor takes Ctrl or Cmd Z for its own Undo
 * before the field sees it.
 */
export function EditableText({
  value,
  label,
  max,
  multiline,
  invalid,
  onChange,
}: {
  value: string;
  label: string;
  max: number;
  multiline: boolean;
  /** The field won't save as it is. */
  invalid?: boolean;
  onChange: (text: string) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [focused, setFocused] = useState(false);

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (el && readText(el) !== value) el.textContent = value;
  }, [value]);

  function take() {
    const el = ref.current;
    if (!el) return;
    let text = readText(el);
    if (!multiline) text = text.replace(/[\r\n]+/g, " ");
    if (cleanLength(text, multiline) > max) {
      el.textContent = value;
      caretToEnd(el);
      return;
    }
    if (text !== value) onChange(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLSpanElement>) {
    if (e.key === "Enter" && !multiline) e.preventDefault();
    if (e.key === "Escape") ref.current?.blur();
  }

  function onPaste(e: ClipboardEvent<HTMLSpanElement>) {
    e.preventDefault();
    let text = e.clipboardData.getData("text/plain");
    if (!multiline) text = text.replace(/[\r\n]+/g, " ");
    putAtCaret(text);
    take();
  }

  const length = cleanLength(value, multiline);
  const showCount = focused && nearLimit(length, max);
  return (
    <span className="yge-field">
      <span
        ref={ref}
        role="textbox"
        aria-label={label}
        aria-multiline={multiline ? "true" : undefined}
        aria-invalid={invalid ? "true" : undefined}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck
        tabIndex={0}
        data-placeholder={label}
        className={`yge-text${invalid ? " yge-invalid" : ""}`}
        onInput={take}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onDrop={(e) => e.preventDefault()}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {showCount ? (
        <span className="yge-count" aria-live="polite">
          {SITE_EDITOR_WORDS.left(length, max)}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The form's and Check your status's buttons in the page's look as it is now: the server drew them
 * in the look the draft had when the page opened, so a look changed since repaints them here.
 */
export const FORM_BUTTON_CSS = `.ygp-waitlist button[type=submit]{background:var(--yg-accent)!important}
.ygp-status button[type=submit]{background:var(--yg-accent)!important}`;

/** The editor's own styles for its fields, scoped to the page it draws. */
export const EDITOR_CSS = `
.yge-field{position:relative;display:inline}
.yge-text{display:inline-block;min-width:3ch;max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:4px;cursor:text;outline:none;box-shadow:0 0 0 1px transparent;transition:box-shadow .1s}
.yge-text:hover{box-shadow:0 0 0 1px currentColor}
.yge-text:focus{box-shadow:0 0 0 2px var(--yg-link)}
.yge-text.yge-invalid{box-shadow:0 0 0 2px #C62828}
.yge-text:empty::before{content:attr(data-placeholder);opacity:.55;font-style:italic}
.yge-count{position:absolute;top:calc(100% + 4px);right:0;z-index:3;white-space:nowrap;font:600 12px/1.4 system-ui,sans-serif;letter-spacing:0;text-transform:none;background:#141414;color:#FFFFFF;padding:2px 6px;border-radius:4px}
.ygp .ygp-faq-item{border-bottom:1px solid var(--yg-hairline);padding:10px 0}
.ygp .ygp-faq-q{margin:0;font-weight:600}
.ygp .ygp-faq-item p{margin:8px 0 0}
.ygp .ygp-faq-item p.ygp-faq-q{margin:0}
${FORM_BUTTON_CSS}
`;
