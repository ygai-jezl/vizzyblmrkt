import Link from "next/link";
import type { ReactNode } from "react";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { PASTE_WORDS } from "@/lib/crm/paste/words";
import { APPLICATIONS_HREF } from "@/lib/raise/applications/paths";
import { BRIEF_WORDS } from "@/lib/raise/brief/words";
import { Button } from "../connect/ui";
import { button } from "./AtFirm";
import { PanelCard } from "./PanelCard";

/**
 * The ways to add investors, on Find investors' own page (RAISE_BRIEF_ENABLED): each with what it takes
 * on a brand with none yet, and one row of buttons under the brand's own lists after that. `search`: the
 * button of the tools that find investors, where one is connected. `sheet`: Pick a Google Sheet, for an
 * admin who signed in to Google Drive. `onPaste`: open Paste a list, with Start from a public list open
 * or not. No hooks.
 */
interface Ways {
  search: ReactNode;
  sheet: ReactNode;
  onPaste: (openPublicList: boolean) => void;
}

function Way({ says, children }: { says: string; children: ReactNode }) {
  return (
    <li className="grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[13rem_minmax(0,1fr)]">
      <span className="flex flex-wrap gap-2">{children}</span>
      <span className="text-neutral-600 dark:text-neutral-400">{says}</span>
    </li>
  );
}

const NeedsSite = () => <p className="text-neutral-500">{BRIEF_WORDS.needsSite}</p>;

export function FirstWays({ search, sheet, onPaste }: Ways) {
  return (
    <PanelCard title={BRIEF_WORDS.addFirst}>
      <ul className="space-y-3">
        <Way says={BRIEF_WORDS.pasteWay}>
          <Button tone="primary" onClick={() => onPaste(false)}>
            {PASTE_WORDS.button}
          </Button>
        </Way>
        {sheet ? <Way says={SHEET_WORDS.way}>{sheet}</Way> : null}
        {search ? <Way says={BRIEF_WORDS.toolWay}>{search}</Way> : null}
        <Way says={BRIEF_WORDS.publicWay}>
          <Button onClick={() => onPaste(true)}>{PUBLIC_LIST.title}</Button>
        </Way>
      </ul>
      <NeedsSite />
    </PanelCard>
  );
}

/** `programmes`: applications to accelerators are in the brand's plan, and on. */
export function MoreWays({ search, sheet, programmes, onPaste }: Ways & { programmes: boolean }) {
  return (
    <PanelCard title={BRIEF_WORDS.moreWays}>
      <div className="flex flex-wrap items-center gap-2">
        {search}
        {sheet}
        <Button onClick={() => onPaste(true)}>{PUBLIC_LIST.title}</Button>
        {programmes ? (
          <Link href={APPLICATIONS_HREF} className={button}>
            {BRIEF_WORDS.programme}
          </Link>
        ) : null}
      </div>
      <NeedsSite />
    </PanelCard>
  );
}
