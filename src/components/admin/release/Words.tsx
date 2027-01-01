"use client";

import type { ReactNode } from "react";
import { inputClass } from "@/components/admin/connect/ui";

/** About how many letters fit on a line of a box, for a browser that can't make one as tall as what is in it. */
const LINE = 84;
const linesOf = (text: string) => text.split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / LINE)), 0);

/**
 * One text of a release. It stops at what a release can hold, so nothing typed is ever refused
 * later. `lines` is the least it shows, and more as it fills up. Without it, it is a single line.
 */
export function Words({
  id,
  label,
  aside,
  above,
  hint,
  value,
  most,
  lines,
  day,
  lang,
  big,
  placeholder,
  focused,
  onChange,
}: {
  id: string;
  label: string;
  /** Beside the label, such as how long it is. */
  aside?: ReactNode;
  /** Between the label and the box. */
  above?: ReactNode;
  hint?: string;
  value: string;
  most?: number;
  lines?: number;
  /** A date, as 2027-02-03. */
  day?: boolean;
  lang?: string;
  big?: boolean;
  placeholder?: string;
  /** It has the keyboard as soon as it is there. */
  focused?: boolean;
  onChange: (value: string) => void;
}) {
  const box = {
    id,
    lang,
    value,
    maxLength: most,
    placeholder,
    autoFocus: focused,
    className: `${inputClass} ${big ? "text-lg font-semibold leading-snug" : ""}`,
    "aria-describedby": hint ? `${id}-hint` : undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <div className="space-y-1">
      <div className="flex items-end justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-400">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {aside}
      </div>
      {above}
      {lines ? <textarea rows={Math.max(lines, linesOf(value))} {...box} className={`${box.className} [field-sizing:content]`} style={{ minHeight: `calc(${lines}lh + 0.75rem + 2px)` }} /> : <input {...(day ? { type: "date", max: "9999-12-31" } : { type: "text" })} {...box} />}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-neutral-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
