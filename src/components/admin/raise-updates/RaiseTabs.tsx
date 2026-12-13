import Link from "next/link";
import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";
import { UPDATES_HREF } from "@/lib/raise/updates/paths";
import { UPDATE_WORDS } from "@/lib/raise/updates/words";
import { ROOM_HREF } from "@/lib/raise/room/paths";
import { ROOM_WORDS } from "@/lib/raise/room/words";
import { APPLICATIONS_HREF } from "@/lib/raise/applications/paths";
import { APPLICATION_WORDS } from "@/lib/raise/applications/words";

export type RaiseTab = "decks" | "updates" | "room" | "applications";

/**
 * Content › Raise kit's tabs: Decks, then Updates while investor updates are on (RAISE_UPDATES_ENABLED),
 * Room while the data room is on (RAISE_ROOM_ENABLED) and Applications while application drafts are
 * on (RAISE_APPLICATIONS_ENABLED). Shown only when there is more than Decks.
 */
export function RaiseTabs({ on, updates = true, room = false, applications = false }: { on: RaiseTab; updates?: boolean; room?: boolean; applications?: boolean }) {
  const tab = (active: boolean) =>
    active ? "border-b-2 border-blue-600 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300" : "px-3 py-2 text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100";
  return (
    <nav className="flex gap-1 border-b border-neutral-200 dark:border-neutral-800" aria-label="Raise kit">
      <Link href={RAISE_KIT_HREF} className={tab(on === "decks")} aria-current={on === "decks" ? "page" : undefined}>
        {UPDATE_WORDS.decksTab}
      </Link>
      {updates ? (
        <Link href={UPDATES_HREF} className={tab(on === "updates")} aria-current={on === "updates" ? "page" : undefined}>
          {UPDATE_WORDS.tab}
        </Link>
      ) : null}
      {room ? (
        <Link href={ROOM_HREF} className={tab(on === "room")} aria-current={on === "room" ? "page" : undefined}>
          {ROOM_WORDS.tab}
        </Link>
      ) : null}
      {applications ? (
        <Link href={APPLICATIONS_HREF} className={tab(on === "applications")} aria-current={on === "applications" ? "page" : undefined}>
          {APPLICATION_WORDS.tab}
        </Link>
      ) : null}
    </nav>
  );
}
