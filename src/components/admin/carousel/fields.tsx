"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Field, inputClass } from "@/components/admin/connect/ui";
import { FIELD_WORDS as W } from "@/lib/carousel/words";

/** One text of a slide. It stops at what the slide can hold, so nothing typed is ever refused later. */
export function Text({
  label,
  hidden,
  hint,
  value = "",
  most,
  lines,
  placeholder,
  disabled,
  onChange,
}: {
  label: string;
  /** The label is only read out. */
  hidden?: boolean;
  hint?: string;
  value?: string;
  most: number;
  /** More than one makes it a box, where Return starts a new line. */
  lines?: number;
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const props = { value, maxLength: most, placeholder, disabled, className: inputClass, onChange: (e: { target: { value: string } }) => onChange(e.target.value), ...(hidden ? { "aria-label": label } : {}) };
  const input = lines ? <textarea rows={lines} {...props} /> : <input type="text" {...props} />;
  if (hidden) return input;
  return (
    <Field label={label} hint={hint}>
      {input}
    </Field>
  );
}

/** A number from 0 up. What's half typed, such as an empty box, stays as it is while it means the same number. */
export function Amount({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  return (
    <Field label={label}>
      <input
        type="number"
        min={0}
        step="any"
        className={inputClass}
        value={Number(typed) === value ? typed : String(value)}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange(amountOf(e.target.value));
        }}
      />
    </Field>
  );
}

/** What's typed as a number a chart can show: 0 for anything else. */
export function amountOf(typed: string): number {
  const amount = Number(typed);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

/** A few choices side by side, one of them on. */
export function Choice<T extends string>({ label, hidden, options, value, onChange }: { label: string; /** The label is only read out. */ hidden?: boolean; options: readonly { id: T; name: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="space-y-1">
      {hidden ? null : <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{label}</p>}
      <div role="group" aria-label={label} className="inline-flex flex-wrap gap-0.5 rounded-md border border-neutral-200 bg-neutral-50 p-0.5 dark:border-neutral-800 dark:bg-neutral-900">
        {options.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            onClick={() => id !== value && onChange(id)}
            className={`rounded px-2.5 py-1 text-xs ${id === value ? "bg-neutral-900 font-medium text-white dark:bg-white dark:text-neutral-900" : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"}`}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One of a list somebody can add to and take from. */
export function Item({ name, onRemove, children }: { name: string; onRemove: () => void; children: ReactNode }) {
  return (
    <fieldset className="space-y-2 rounded-md border border-neutral-200 p-2.5 dark:border-neutral-800">
      <legend className="sr-only">{name}</legend>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-400">
        <span aria-hidden>{name}</span>
        <button type="button" aria-label={W.takeAway(name)} title={W.takeAway(name)} onClick={onRemove} className="rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800">
          <X size={14} />
        </button>
      </div>
      {children}
    </fieldset>
  );
}
