import type { FindAnswer, FindAsk, FindRow, FindState, FindTool, ReviewAnswer } from "@/lib/raise/find/find";
import type { AtFirmAnswer, AtFirmAsk, FoundFirm, FoundFirms } from "@/lib/raise/find/foundFirms";
import { startedFrom } from "@/lib/raise/brief/words";
import { CLOSED_MONTHS, closeWords, sizeWords, stageFromDeck, type ClosedMonths } from "@/lib/raise/find/words";
import { api } from "../connect/api";

/**
 * Find investors' calls and the pure helpers its panels use. Every word is in
 * src/lib/raise/find/words.ts. Nothing here keeps what a search found: the page shows it, and a
 * review sends only the firms' domains, for the server to look up again.
 */

export type { AtFirmAnswer, FindAnswer, FindAsk, FindRow, FindState, FindTool, FoundFirm, FoundFirms, ReviewAnswer };
type Failed = { error?: string; message?: string; usage?: FindAnswer["usage"] };
const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

export const loadFind = () => api<FindState & Failed>("/api/admin/raise/investors", { cache: "no-store" });
export const searchFirms = (connectionId: string, filters: FindAsk) => api<FindAnswer & Failed>("/api/admin/raise/investors/search", post({ connectionId, filters }));
export const reviewFirms = (connectionId: string, filters: FindAsk, picked: readonly string[]) => api<ReviewAnswer & Failed>("/api/admin/raise/investors/review", post({ connectionId, filters, picked }));
export const hideSuggestion = () => api<{ hidden?: boolean } & Failed>("/api/admin/raise/investors/hide", { method: "POST" });
export const loadFoundFirms = () => api<FoundFirms & Failed>("/api/admin/raise/investors/people", { cache: "no-store" });
export const addAtFirm = (ask: AtFirmAsk) => api<AtFirmAnswer & Failed & { personId?: string }>("/api/admin/raise/investors/people", post(ask));

/** LinkedIn's search for people, by a firm's name. It opens in the person's own browser: YouGrow never reads it. */
export const linkedinSearch = (firm: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(firm)}`;

/** The board's own buttons, its tab, and Find investors' own page, by id, for focus to land on once what was over them has closed. */
export const BOARD_IDS = { find: "board-find", paste: "board-paste", tab: "board-tab", page: "investors-panel" } as const;

/** A panel's ref: it takes focus as it is drawn, so the next Tab is in it. Someone typing somewhere else stays there. */
export const takesFocus = (panel: HTMLElement | null): void => {
  if (!document.activeElement?.matches("input, select, textarea")) panel?.focus();
};

/** What the panel's selects hold: "" for not picked, and a place as "country:DE" or "region:EU". */
export interface FindPicks {
  stage: string;
  sector: string;
  where: string;
  closed: string;
}

/** Blank, apart from what the brand said it is raising, or before it has, the stage of its investor deck. */
export const startPicks = ({ start, deckStage }: Pick<FindTool, "deckStage" | "start">): FindPicks => ({
  stage: (start ? start.stage : deckStage)?.value ?? "",
  sector: start?.sector?.value ?? "",
  where: start?.where?.value ?? "",
  closed: "",
});

/** Under the filters: the ones still as the brand's own answers filled them in, or that its stage comes from the deck. "" when none does. */
export function picksFrom({ name, start, deckStage }: Pick<FindTool, "name" | "deckStage" | "start">, picks: FindPicks): string {
  if (!start) return deckStage && picks.stage === deckStage.value ? stageFromDeck(deckStage.label) : "";
  const kept = [start.stage?.value === picks.stage && start.stage, start.sector?.value === picks.sector && start.sector, start.where?.value === picks.where && start.where];
  return startedFrom(
    kept.flatMap((c) => (c ? [c.label] : [])),
    start.noSector.length && !picks.sector ? { tool: name, sectors: start.noSector } : null,
  );
}

/** The picks as a search takes them: only what was picked, a country or a region and never both. */
export function askOf(p: FindPicks): FindAsk {
  const [kind, place] = p.where.split(":", 2);
  const months = CLOSED_MONTHS.find((m) => String(m) === p.closed) as ClosedMonths | undefined;
  return {
    ...(p.stage ? { stage: p.stage } : {}),
    ...(p.sector ? { sector: p.sector } : {}),
    ...(place && kind === "country" ? { country: place } : {}),
    ...(place && kind === "region" ? { region: place } : {}),
    ...(months ? { closedMonths: months } : {}),
  };
}

/** A firm's two lines under its name: where it is and what it invests at, then its fund, close and sectors. */
export function firmLines(f: Pick<FindRow, "country" | "stages" | "size" | "sizeKind" | "lastClose" | "sectors">): { place: string; fund: string } {
  const join = (parts: Array<string | null>) => parts.filter(Boolean).join(" · ");
  return {
    place: join([f.country, f.stages.join(", ")]),
    fund: join([f.size ? sizeWords(f.size, f.sizeKind) : null, f.lastClose ? closeWords(f.lastClose) : null, f.sectors.join(", ")]),
  };
}

/** The answer's firms once a list with some of them was added, by web address: those are in Companies now. */
export function markHere(firms: readonly FindRow[], added: readonly string[]): FindRow[] {
  return firms.map((f) => (f.domain && !f.blocked && added.includes(f.domain) ? { ...f, blocked: "here" } : f));
}

/** The names of firms by domain, as the answer on screen gave them; the domain where it has none. */
export function namesOf(firms: ReadonlyArray<Pick<FindRow, "name" | "domain">>, domains: readonly string[]): string[] {
  return domains.map((d) => firms.find((f) => f.domain === d)?.name ?? d);
}
