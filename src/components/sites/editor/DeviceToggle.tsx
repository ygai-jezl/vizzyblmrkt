"use client";

import { SITE_EDITOR_WORDS } from "@/lib/sites/words";

export type Device = "desktop" | "phone";

/** How wide the editor draws the page: a phone is drawn 390 pixels wide. */
export const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, phone: 390 };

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
