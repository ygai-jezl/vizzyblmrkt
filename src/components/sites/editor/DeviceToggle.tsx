"use client";

import { SITE_EDITOR_WORDS } from "@/lib/sites/words";

export type Device = "desktop" | "phone";

/** A phone is drawn 390 pixels wide. */
export const PHONE_WIDTH = 390;

/** A desktop page is laid out up to this wide. */
export const DESKTOP_WIDTH = 1280;

/** The most the editor shrinks a desktop page to fit its column, so the words stay big enough to edit. */
export const MIN_ZOOM = 0.75;

/**
 * How the editor draws the page in a column this wide. A phone: 390 wide, as it is. A desktop: laid
 * out as wide as a desktop window would be (up to DESKTOP_WIDTH, and never less than the column)
 * and zoomed to fit the column, but never below MIN_ZOOM, so a look that changes its layout on wide
 * pages (Showcase) shows that layout even in a narrow editor. Before the column is measured, the
 * page takes the column's width. Pure.
 */
export function frameFor(device: Device, column: number): { width: number | null; zoom: number } {
  if (device === "phone") return { width: PHONE_WIDTH, zoom: 1 };
  if (!(column > 0) || column >= DESKTOP_WIDTH) return { width: null, zoom: 1 };
  const zoom = Math.max(MIN_ZOOM, column / DESKTOP_WIDTH);
  return { width: Math.floor(column / zoom), zoom };
}

/** Desktop or phone size (SITES_EDITOR_ENABLED): two buttons, the one in use pressed. */
export function DeviceToggle({ value, onChange }: { value: Device; onChange: (d: Device) => void }) {
  return (
    <div role="group" aria-label={SITE_EDITOR_WORDS.size} className="inline-flex overflow-hidden rounded-md border border-neutral-300 text-sm dark:border-neutral-700">
      {(["desktop", "phone"] as const).map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={value === d}
          onClick={() => onChange(d)}
          className={`px-3 py-1.5 font-medium ${value === d ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "bg-white text-neutral-700 hover:bg-neutral-50 dark:bg-neutral-950 dark:text-neutral-300"}`}
        >
          {SITE_EDITOR_WORDS[d]}
        </button>
      ))}
    </div>
  );
}
