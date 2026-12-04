import Link from "next/link";
import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";
import { UPDATES_HREF } from "@/lib/raise/updates/paths";
import { UPDATE_WORDS } from "@/lib/raise/updates/words";

/** Content › Raise kit's two tabs while investor updates are on (RAISE_UPDATES_ENABLED): Decks and Updates. */
export function RaiseTabs({ on }: { on: "decks" | "updates" }) {
  const tab = (active: boolean) =>
    active ? "border-b-2 border-blue-600 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300" : "px-3 py-2 text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100";
  return (
    <nav className="flex gap-1 border-b border-neutral-200 dark:border-neutral-800" aria-label="Raise kit">
      <Link href={RAISE_KIT_HREF} className={tab(on === "decks")} aria-current={on === "decks" ? "page" : undefined}>
        {UPDATE_WORDS.decksTab}
      </Link>
      <Link href={UPDATES_HREF} className={tab(on === "updates")} aria-current={on === "updates" ? "page" : undefined}>
        {UPDATE_WORDS.tab}
      </Link>
    </nav>
  );
}
