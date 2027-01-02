"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BRIEF_MESSAGES, BRIEF_WORDS } from "@/lib/raise/brief/words";
import type { InvestorsPage } from "@/lib/raise/brief/page";
import { FIND_MESSAGES, FIND_WORDS } from "@/lib/raise/find/words";
import type { ApiResponse } from "../connect/api";
import { Banner, Button } from "../connect/ui";
import type { PickedSheet } from "../crm/pasteApi";
import { BriefCard } from "./BriefForm";
import { loadBrief, loadFirms } from "./briefApi";
import { BOARD_IDS, takesFocus } from "./findApi";
import { useFindInvestors } from "./FindInvestors";
import { FIRST_VIEW, FirmMatches, VIEW_IDS, type FirmsView } from "./FirmMatches";
import type { BoardOpens } from "./InvestorBoard";
import { FirstWays, MoreWays } from "./MoreWays";
import { PanelCard } from "./PanelCard";
import { usePickSheet } from "./PickSheet";
import { useLandOn } from "./useLandOn";

/**
 * Find investors' own page on People, Investors (RAISE_BRIEF_ENABLED, ADR-0051), for admins, in place of
 * the board: what the brand is raising, the firms on its own lists that fit, and every way to add more,
 * a connected tool's search among them. It works with no tool connected, and nothing on it uses AI.
 * What it shows is read when it opens, after new answers are saved and after a list is added.
 */

const PANEL = BOARD_IDS.page;

/** What `ask` last answered, and when that was asked. `again` asks once more: `old` says what came before no longer holds, so only a new answer can be shown. */
function useAnswer<T>(ask: () => Promise<ApiResponse<T>>) {
  const [answer, setAnswer] = useState<{ data: T | null; old: boolean; at: number; state: "loading" | "failed" | "ready" }>({ data: null, old: false, at: 0, state: "loading" });
  const newest = useRef(0);
  const setLandOn = useLandOn();
  const again = useCallback(
    async ({ old = false } = {}) => {
      const mine = ++newest.current;
      const at = performance.now();
      setAnswer((a) => ({ ...a, old: a.old || old, state: "loading" }));
      const r = await ask();
      // Only the newest answer counts.
      if (mine !== newest.current) return;
      // What has focus at a firm can go with this answer, and its row stays.
      const row = document.activeElement?.closest('li[id^="firm-"]');
      setAnswer((a) => (r.ok ? { data: r.data, old: false, at, state: "ready" } : { ...a, state: "failed" }));
      if (row) setLandOn([row.id]);
    },
    [ask, setLandOn],
  );
  return { answer, again, change: useCallback((next: (data: T) => T) => setAnswer((a) => ({ ...a, data: a.data && next(a.data) })), []) };
}

/**
 * `kit`: intros are in the brand's plan, `programmes`: applications to accelerators are. `drives`: the
 * Google accounts to pick a sheet from, and `onSheet` reads the one picked. `canFind`: finding investors
 * with a connected tool is on. `linked`: a firm's name opens its page in Companies.
 * `onFound`, `addedFirms`, `opens` and `onOpened` are InvestorBoard's: a person at each firm opens every
 * firm here, only those with nobody on the board.
 */
export function InvestorsPanel({
  kit,
  programmes,
  drives,
  canFind,
  linked,
  onPaste,
  onSheet,
  onFound,
  addedFirms,
  opens,
  onOpened,
  onBack,
}: InvestorsPage & {
  canFind: boolean;
  linked: boolean;
  onPaste: (openPublicList: boolean) => void;
  onSheet: (sheet: PickedSheet) => void;
  onFound: (batchId: string, notice: string | null) => void;
  addedFirms: readonly string[];
  opens: BoardOpens | null;
  onOpened: () => void;
  onBack: () => void;
}) {
  const brief = useAnswer(loadBrief);
  const firms = useAnswer(loadFirms);
  const [view, setView] = useState<FirmsView>(FIRST_VIEW);
  /** How many times new answers were saved: a connected tool's search starts from them. */
  const [saves, setSaves] = useState(0);
  const { answer: about, again: askBrief, change: changeBrief } = brief;
  const { answer: listed, again: askFirms } = firms;
  useEffect(() => void askBrief(), [askBrief]);
  useEffect(() => void askFirms(), [askFirms, addedFirms]);
  // Another admin can have saved other answers since. The card shows the ones the firms were checked against.
  useEffect(() => {
    const saved = listed.data?.show ? listed.data.brief : null;
    if (saved) changeBrief((b) => (b.show && b.saved ? { ...b, saved } : b));
  }, [listed.data, changeBrief]);

  const mine = listed.data?.show ? listed.data : null;
  // With no firm yet, an answer from before a list was added has none of its firms, and one that failed can't say.
  const none = mine?.total === 0 && (listed.state === "ready" || (listed.state === "loading" && !addedFirms.length));
  const data = listed.old || !mine?.total ? null : mine;
  const landOn = useLandOn(!!data || none || listed.state === "failed");
  const landNow = useLandOn();
  const find = useFindInvestors({ on: canFind, onReview: onFound, addedFirms, opens: opens === "find", onOpened, named: true, since: saves });
  const sheet = usePickSheet(drives, onSheet);
  useEffect(() => {
    if (opens !== "people") return;
    setView({ ...FIRST_VIEW, all: true, nobodyOnly: true });
    landOn([VIEW_IDS.back, PANEL]);
    onOpened();
  }, [opens, onOpened, landOn]);

  const shown = about.data?.show ? about.data : null;
  const gone = about.data?.show === false || listed.data?.show === false;
  /** Try again goes as it is pressed. */
  const retry = (ask: () => Promise<void>) => {
    void ask();
    landNow([PANEL]);
  };
  return (
    <section id={PANEL} ref={takesFocus} tabIndex={-1} aria-labelledby="investors-title" className="space-y-4 outline-none">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="investors-title" className="text-base font-semibold">
          {FIND_WORDS.button}
        </h2>
        <Button onClick={onBack} className="ml-auto">
          {BRIEF_WORDS.back}
        </Button>
      </div>
      {gone ? (
        <Banner tone="info">{FIND_MESSAGES.not_set_up}</Banner>
      ) : (
        <>
          {shown ? (
            <BriefCard
              brief={shown}
              onSaved={(saved) => {
                changeBrief((b) => (b.show ? { ...b, saved } : b));
                // Each firm was checked against the old answers.
                setView(FIRST_VIEW);
                setSaves((n) => n + 1);
                void askFirms({ old: true });
              }}
            />
          ) : (
            <PanelCard title={BRIEF_WORDS.raising}>
              <div aria-live="polite">{about.state === "failed" ? <Banner tone="err">{BRIEF_MESSAGES.brief_not_loaded}</Banner> : <p className="text-neutral-600 dark:text-neutral-400">{FIND_WORDS.loading}</p>}</div>
              {about.state === "failed" ? <Button onClick={() => retry(askBrief)}>{FIND_WORDS.tryAgain}</Button> : null}
            </PanelCard>
          )}
          {none ? (
            <FirstWays search={find.button} sheet={sheet.button} onPaste={onPaste} />
          ) : (
            <FirmMatches
              firms={{ ...listed, data }}
              countries={shown?.countries ?? []}
              kit={kit}
              linked={linked}
              view={view}
              onView={setView}
              landOn={landOn}
              onPaste={() => onPaste(false)}
              onAgain={() => retry(askFirms)}
              onBoard={onBack}
            />
          )}
          {/* Before a tool is connected: the line that suggests one. */}
          {find.button ? null : find.below}
          {none || (!mine && listed.state === "loading") ? null : <MoreWays search={find.button} sheet={sheet.button} programmes={programmes} onPaste={onPaste} />}
          {sheet.error}
          {find.button ? find.below : null}
        </>
      )}
    </section>
  );
}
