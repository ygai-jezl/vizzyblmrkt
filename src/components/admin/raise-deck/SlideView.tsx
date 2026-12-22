import type { ComponentType } from "react";
import type { EvidenceAction, EvidenceViewRow } from "@/lib/raise/docs/evidenceView";
import { SLIDE_SIZE } from "@/lib/raise/docs/layouts";
import { slideTheme } from "@/lib/raise/docs/slideTheme";
import type { DeckTheme } from "@/lib/raise/docs/theme";
import { deckDir, deckLanguage, isEnglishDeck } from "@/lib/raise/docs/language";
import { footerWords } from "@/lib/raise/docs/text";
import type { DeckAudience, DeckStage, DeckWords, LayoutKey, Slide, SlideNeed } from "@/lib/raise/docs/types";
import { EVIDENCE_WORDS, NEEDS_LEAD, STUDIO_WORDS, needCallout, needCalloutOnly } from "@/lib/raise/docs/words";
import { Ask } from "./layouts/Ask";
import { BigNumber } from "./layouts/BigNumber";
import { Chart } from "./layouts/Chart";
import { Compare } from "./layouts/Compare";
import { Cover } from "./layouts/Cover";
import { bodyStyle, Logo, type LayoutProps, type SlideMode } from "./layouts/parts";
import { Statement } from "./layouts/Statement";
import { Team } from "./layouts/Team";
import { ThreePoints } from "./layouts/ThreePoints";

export type { SlideMode };

const LAYOUT: Record<LayoutKey, ComponentType<LayoutProps>> = {
  cover: Cover,
  statement: Statement,
  three_points: ThreePoints,
  big_number: BigNumber,
  chart: Chart,
  compare: Compare,
  team: Team,
  ask: Ask,
};

export interface SlideViewProps {
  slide: Slide;
  theme: DeckTheme;
  /** 1 based. */
  n: number;
  total: number;
  /** The deck's name. */
  title: string;
  audience: DeckAudience;
  stage: DeckStage;
  mode: SlideMode;
  /** The version shown, for the last slide's footer ("Version 4, 26 Nov"). */
  version?: { n: number; at: string } | null;
  now?: Date;
  /** CONNECTOR_MONTHS_ENABLED (DeckView.monthRows): a chart draws the longest run of its number. */
  monthRows?: boolean;
  /** The studio only: Dismiss on a Needs callout. */
  onDismissNeed?: (needId: string) => void;
  /** The studio only: Vizzy can change this deck here, so a Needs callout offers it. */
  askVizzy?: boolean;
  /** The studio, RAISE_NUMBERS_ENABLED: what this deck's readers look for, so a Need for one shows what to do. */
  evidence?: readonly EvidenceViewRow[];
  /** The studio: a Need's button that acts on the deck (Where does it live?, Type it, None). Links open in a new tab. */
  onNeedAction?: (needId: string, row: EvidenceViewRow, action: EvidenceAction) => void;
  /** The deck's language (RAISE_DECK_LANGUAGES_ENABLED); left out, English. */
  language?: string;
  /** A deck in another language: the words its slides show outside their own text. */
  languageWords?: DeckWords | null;
}

/** The evidence row a Need asks for, on this slide. */
export function rowForNeed(need: SlideNeed, slide: Slide, evidence: readonly EvidenceViewRow[] | undefined): EvidenceViewRow | null {
  if (!need.evidence || !evidence) return null;
  return evidence.find((r) => r.key === need.evidence && r.section === slide.section) ?? evidence.find((r) => r.key === need.evidence) ?? null;
}

/**
 * A Needs callout's words. A Need for an item the readers look for says why it matters, or that
 * nothing here reads it yet; a member reads who to ask. Any other Need says where to add it.
 */
export function needWords(need: SlideNeed, row: EvidenceViewRow | null, audience: DeckAudience, stage: DeckStage, askVizzy: boolean): string {
  if (!row) return (askVizzy ? needCallout : needCalloutOnly)(need.text);
  const why = row.state === "type_only" && row.says ? row.says : row.priority === "expected" ? EVIDENCE_WORDS.expectsIt(audience, stage) : "";
  return [`${NEEDS_LEAD}${need.text}.`, why, row.member ?? ""].filter(Boolean).join(" ");
}

/**
 * The same words in three parts: the lead, the Need's own words, and the rest. In a deck in another
 * language the studio sets the middle apart (bdi), because Vizzy may write a Need in the deck's
 * language and the callout around it is English: Arabic words then keep their own order inside the
 * English sentence. Words that don't start with the lead stay whole.
 */
export function needParts(need: SlideNeed, row: EvidenceViewRow | null, audience: DeckAudience, stage: DeckStage, askVizzy: boolean): readonly [string, string, string] {
  const words = needWords(need, row, audience, stage, askVizzy);
  const head = `${NEEDS_LEAD}${need.text}`;
  return words.startsWith(head) ? [NEEDS_LEAD, need.text, words.slice(head.length)] : ["", words, ""];
}

/** A Needs callout's words in a deck in another language, with the Need's own words set apart. */
function NeedText({ parts }: { parts: readonly [string, string, string] }) {
  const [lead, what, rest] = parts;
  if (!lead) return <>{what}</>;
  return (
    <>
      {lead}
      <bdi>{what}</bdi>
      {rest}
    </>
  );
}

/**
 * One slide at 1280 by 720 CSS pixels, in the deck's look: the logo in the corner, the layout, and on
 * the last slide only a small footer with the version and its date. Needs callouts show in the
 * studio only, never in Present, the PDF or a thumbnail. No hooks, so it renders anywhere (the
 * print root, tests). The slide carries its language and direction, so Arabic runs right to left
 * inside each box, and parts side by side (columns, a chart beside its figure) run from the right
 * too, as the browser lays out a right to left row. The Google Slides copy keeps the layout (build.ts),
 * as the Raise kit help page says. A Needs callout is the studio's, in English.
 */
export function SlideView({ slide, theme: deckTheme, n, total, title, audience, stage, mode, version, now = new Date(), monthRows = false, onDismissNeed, askVizzy = false, evidence, onNeedAction, language, languageWords }: SlideViewProps) {
  const Layout = LAYOUT[slide.layout] ?? Statement;
  // A look may fill some layouts with the accent (Bold); Clean draws every slide in its own theme.
  const theme = slideTheme(deckTheme, slide.layout);
  const last = n === total;
  const lang = deckLanguage(language);
  // English decks draw exactly as before (cleanLook.test.ts); another language names itself and its direction.
  const other = isEnglishDeck(lang) ? null : { lang, dir: deckDir(lang) };
  return (
    <div
      data-slide={n}
      {...other}
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        width: SLIDE_SIZE.width,
        height: SLIDE_SIZE.height,
        padding: "72px 88px 64px",
        boxSizing: "border-box",
        overflow: "hidden",
        background: theme.ground,
        color: theme.ink,
        fontFamily: theme.bodyFont,
        textAlign: other ? "start" : "left",
      }}
    >
      {slide.layout !== "cover" ? <Corner theme={theme} /> : null}
      <Layout slide={slide} theme={theme} title={title} audience={audience} stage={stage} mode={mode} now={now} monthRows={monthRows} language={lang} languageWords={languageWords} />
      {last && version ? (
        <span style={{ ...bodyStyle(theme, 14, true), position: "absolute", left: 88, bottom: 26 }}>{footerWords(version.n, version.at, now, lang)}</span>
      ) : null}
      {mode === "edit" && slide.needs.length ? (
        <div {...(other ? { lang: "en", dir: "ltr" } : {})} style={{ position: "absolute", left: 88, right: 88, bottom: 56, display: "flex", flexDirection: "column", gap: 10 }}>
          {slide.needs.map((need) => {
            const row = rowForNeed(need, slide, evidence);
            const actions = row && row.state !== "held" && row.state !== "typed" ? row.actions : [];
            return (
              <div
                key={need.id}
                data-need={need.id}
                style={{ display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "12px 18px", borderRadius: 10, background: "#FEF3C7", border: "2px solid #F59E0B" }}
              >
                <span style={{ ...bodyStyle(theme, 20), color: "#78350F" }}>
                  {other ? <NeedText parts={needParts(need, row, audience, stage, askVizzy)} /> : needWords(need, row, audience, stage, askVizzy)}
                </span>
                <span style={{ display: "flex", flexDirection: "row", gap: 8, flexShrink: 0 }}>
                  {actions.map((a) =>
                    a.href ? (
                      <a key={a.kind} href={a.href} target="_blank" rel="noopener noreferrer" data-action={a.kind} style={{ ...NEED_BUTTON(theme), textDecoration: "none" }}>
                        {a.label}
                      </a>
                    ) : onNeedAction ? (
                      <button key={a.kind} type="button" data-action={a.kind} onClick={() => onNeedAction(need.id, row!, a)} style={NEED_BUTTON(theme)}>
                        {a.label}
                      </button>
                    ) : null,
                  )}
                  {onDismissNeed ? (
                    <button type="button" onClick={() => onDismissNeed(need.id)} style={NEED_BUTTON(theme)}>
                      {STUDIO_WORDS.dismiss}
                    </button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const NEED_BUTTON = (theme: DeckTheme) => ({ ...bodyStyle(theme, 18), color: "#78350F", background: "transparent", border: "1px solid #B45309", borderRadius: 8, padding: "6px 12px", cursor: "pointer", whiteSpace: "nowrap" as const });

/** The logo small in the top right corner, or the brand's name in the heading font. */
function Corner({ theme }: { theme: DeckTheme }) {
  const box = { position: "absolute", top: 32, right: 40, display: "flex" } as const;
  if (theme.logoUrl) {
    return (
      <div style={box}>
        <Logo theme={theme} alt={theme.brandName} style={{ height: 34, maxWidth: 180, objectFit: "contain" }} />
      </div>
    );
  }
  if (!theme.brandName) return null;
  return <span style={{ ...box, fontFamily: theme.headingFont, fontSize: 18, fontWeight: 700, color: theme.muted }}>{theme.brandName}</span>;
}
