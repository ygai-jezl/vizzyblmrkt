"use client";

import { LookSample } from "@/components/admin/brand-kit/LookCard";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import type { PageTokens } from "@/lib/looks/tokens";
import { PAGE_LOOK_WORDS } from "@/lib/looks/words";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";

/**
 * The page's look (SITES_EDITOR_ENABLED): the six looks drawn small in the brand's colours, as on
 * Brand › Look, chosen like radio buttons so the arrow keys move between them. A page keeps its own
 * look; changing it here leaves the brand's look alone.
 */
export function LookPicker({ value, tokens, onChange, disabled }: { value: PageLookKey; tokens: Record<PageLookKey, PageTokens>; onChange: (key: PageLookKey) => void; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-semibold">{SITE_EDITOR_WORDS.look}</legend>
      <p className="text-xs text-neutral-500">{SITE_EDITOR_WORDS.lookIntro}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {PAGE_LOOK_KEYS.map((key) => {
          const chosen = key === value;
          return (
            <label
              key={key}
              className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-1.5 focus-within:ring-2 focus-within:ring-blue-600 ${chosen ? "border-blue-600 ring-1 ring-blue-600" : "border-neutral-200 dark:border-neutral-800"}`}
            >
              <input type="radio" name="page-look" value={key} checked={chosen} onChange={() => onChange(key)} className="sr-only" />
              <LookSample choice={{ key, preview: tokens[key] }} />
              <span className="text-xs font-medium">{PAGE_LOOK_WORDS[key].label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
