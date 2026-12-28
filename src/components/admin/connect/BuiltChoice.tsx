"use client";

import { BUILDERS } from "@/lib/connect/builders";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { BetaTag, ConnectorTile } from "@/components/admin/connectors/ConnectorTile";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";

export type Built = BuiltWithPlatform | "other";

const CARD = "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2";
const PICKED = "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900";
const NOT_PICKED = "border-neutral-200 dark:border-neutral-800";

/**
 * How is your app built? (Work tasks 34 and 85), asked in Connect a product while an app builder is on:
 * the answer decides which steps come next. With `logos` each builder has a card with its owner's own
 * logo; without, one short row (newBuildersOn says which).
 */
export function BuiltChoice({ builders, value, logos, onChange }: { builders: readonly BuiltWithPlatform[]; value: Built; logos: boolean; onChange: (built: Built) => void }) {
  const only = builders.length === 1 ? builders[0] : undefined;
  const option = (id: Built, label: string) => {
    const builder = id === "other" ? null : BUILDERS[id];
    return (
      <label key={id} className={logos ? `${CARD} ${value === id ? PICKED : NOT_PICKED}` : "flex items-center gap-2"}>
        <input type="radio" name="built" value={id} checked={value === id} onChange={() => onChange(id)} />
        {logos && builder ? <ConnectorTile id={builder.id} name={builder.label} icon={builder.icon} size="sm" /> : null}
        {label}
        {builder ? <BetaTag /> : null}
      </label>
    );
  };
  return (
    <fieldset className={logos ? "space-y-2" : "space-y-1"}>
      <legend className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{BUILT_WORDS.label}</legend>
      <div className={logos ? "grid gap-2 text-sm sm:grid-cols-2" : "flex flex-wrap gap-4 text-sm"}>
        {builders.map((id) => option(id, BUILDERS[id].label))}
        {option("other", BUILT_WORDS.other)}
      </div>
      <span className="block text-xs text-neutral-500">{only ? BUILDERS[only].words.builtHint : BUILT_WORDS.hint}</span>
    </fieldset>
  );
}
