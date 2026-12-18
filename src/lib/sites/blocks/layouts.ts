import type { PageLookKey } from "@/lib/looks/keys";
import { lookVariables } from "@/lib/looks/css";
import type { PageTokens } from "@/lib/looks/tokens";
import type { BlockKind } from "./schema";

/**
 * How each look lays the blocks out (SITES_BLOCKS_ENABLED): not only its colours. Clean is one
 * centred column; Bold sets the hero on a band of the brand colour; Dark is Clean on its dark
 * ground with the hero to the left; Paper is a narrow column of serif body type (headings keep the brand's font) with rules
 * between blocks; Showcase splits the hero from the form side by side on wide screens; Friendly puts each
 * block on its own rounded card.
 *
 * The page is its own size container: Showcase's split and the heading's size follow the page's
 * width, not the window's, so the editor's phone size draws as a phone does. A browser without
 * container queries sizes the heading by the window and draws Showcase in one column.
 *
 * Problem, How it works and Benefits bring rules of their own for each look (Clean's plain
 * columns, Bold's capitals, Dark's lighter panels, Paper's tinted Problem band, Showcase's wide
 * panels, Friendly's cards), and a page carries them only when it has the block, so a page without
 * them weighs and draws exactly as before.
 *
 * Every colour comes from the look's tokens through the `--yg-*` variables, and each text colour
 * sits only on a ground the tokens made it readable on (textPairs lists them, and the blocks test
 * and the contrast check read that list). The form's own parts (src/components/waitlist) carry
 * their own colours, so this repaints them from the same variables. Pure.
 */

/** Each text colour a look draws and the ground it sits on: what the contrast check measures. */
export function textPairs(t: PageTokens): Array<{ what: string; ink: string; ground: string }> {
  // Bold sets the hero on its band, and Friendly on a card; the others on the page's ground.
  const heroGround = t.key === "bold" ? t.band.ground : t.key === "friendly" ? t.surface : t.ground;
  const heroInk = t.key === "bold" ? t.band.ink : t.ink;
  const heroMuted = t.key === "bold" ? t.band.muted : t.muted;
  return [
    { what: "hero heading", ink: heroInk, ground: heroGround },
    { what: "hero line", ink: heroMuted, ground: heroGround },
    { what: "hero button", ink: t.button.ink, ground: t.button.fill },
    { what: "page text", ink: t.ink, ground: t.ground },
    { what: "quiet text", ink: t.muted, ground: t.ground },
    { what: "links", ink: t.link, ground: t.ground },
    { what: "card text", ink: t.ink, ground: t.surface },
    { what: "card quiet text", ink: t.muted, ground: t.surface },
    { what: "card links", ink: t.link, ground: t.surface },
    { what: "form fields", ink: t.ink, ground: t.ground },
  ];
}

const BASE = `
.ygp{background:var(--yg-ground);color:var(--yg-ink);font-family:var(--yg-body-font);min-height:100vh;line-height:1.55;font-size:17px;container-type:inline-size}
.ygp *{box-sizing:border-box}
.ygp a{color:var(--yg-link)}
.ygp-main{max-width:680px;margin:0 auto;padding:48px 24px 24px;display:flex;flex-direction:column;gap:40px}
.ygp-top{display:flex;flex-direction:column;gap:40px}
.ygp-hero{text-align:center;display:flex;flex-direction:column;gap:14px;align-items:center}
.ygp-logo{max-height:48px;max-width:180px;width:auto;height:auto}
.ygp-eyebrow{margin:0;font-size:14px;letter-spacing:.06em;text-transform:uppercase;color:var(--yg-muted);font-weight:600}
.ygp-h1,.ygp-h2{font-family:var(--yg-heading-font);font-weight:var(--yg-heading-weight);text-transform:var(--yg-heading-case);margin:0;line-height:1.15;color:inherit}
.ygp-h1{font-size:clamp(32px,6vw,52px);font-size:clamp(32px,6cqi,52px)}
.ygp-h2{font-size:24px}
.ygp-lede{margin:0;color:var(--yg-muted);font-size:19px;white-space:pre-line;max-width:560px}
.ygp-button{display:inline-block;background:var(--yg-accent);color:var(--yg-accent-text)!important;border-radius:var(--yg-button-radius);padding:12px 22px;font-weight:600;text-decoration:none}
.ygp-button:focus-visible,.ygp a:focus-visible,.ygp summary:focus-visible{outline:3px solid var(--yg-link);outline-offset:3px}
.ygp-waitlist{background:var(--yg-surface);border:1px solid var(--yg-hairline);border-radius:var(--yg-radius);padding:28px;display:flex;flex-direction:column;gap:16px;scroll-margin-top:24px}
.ygp-waitlist-line{margin:0;color:var(--yg-muted);white-space:pre-line}
.ygp-note{margin:0;color:var(--yg-muted);font-size:15px}
.ygp-waitlist input,.ygp-waitlist select,.ygp-waitlist textarea{background:var(--yg-ground)!important;color:var(--yg-ink)!important;border-color:var(--yg-border)!important}
.ygp-waitlist label,.ygp-waitlist .text-neutral-900{color:var(--yg-ink)!important}
.ygp-waitlist .text-neutral-500,.ygp-waitlist .text-neutral-400{color:var(--yg-muted)!important}
.ygp-waitlist .border-neutral-200,.ygp-waitlist .border-neutral-300{border-color:var(--yg-border)!important}
.ygp-waitlist button.text-white:not(.bg-neutral-900){color:var(--yg-accent-text)!important}
.ygp-count{margin:0;text-align:center;color:var(--yg-muted);font-weight:600}
.ygp-proof{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));margin:0;padding:0}
.ygp-quote{margin:0;background:var(--yg-surface);border-radius:var(--yg-radius);padding:20px;display:flex;flex-direction:column;gap:10px}
.ygp-quote blockquote{margin:0;white-space:pre-line}
.ygp-quote figcaption{color:var(--yg-muted);font-size:15px}
.ygp-faq{display:flex;flex-direction:column;gap:10px}
.ygp-faq details{border-bottom:1px solid var(--yg-hairline);padding:10px 0}
.ygp-faq summary{cursor:pointer;font-weight:600}
.ygp-faq p{margin:8px 0 0;color:var(--yg-ink);white-space:pre-line}
.ygp-footer{max-width:680px;margin:0 auto;padding:24px 24px 48px;display:flex;flex-wrap:wrap;gap:8px 20px;color:var(--yg-muted);font-size:15px;border-top:1px solid var(--yg-hairline)}
.ygp-footer p{margin:0;width:100%;white-space:pre-line}
`;

/**
 * Paper's rule between two blocks that follow each other. The editor draws its own copy for blocks
 * it wraps while one is selected (BlockFrame), so a selected page keeps its rules.
 */
export const SECTION_RULE = "border-top:1px solid var(--yg-hairline);padding-top:32px";

const LOOKS: Record<PageLookKey, string> = {
  clean: "",
  bold: `
.ygp-main{padding-top:0}
.ygp-hero{background:var(--yg-band);color:var(--yg-band-ink);margin:0 -24px;padding:64px 24px;border-radius:0 0 var(--yg-radius) var(--yg-radius)}
.ygp-hero .ygp-eyebrow,.ygp-hero .ygp-lede{color:var(--yg-band-muted)}
.ygp-hero .ygp-button{background:var(--yg-accent);color:var(--yg-accent-text)!important;border:2px solid var(--yg-band-ink)}
`,
  dark: `
.ygp-main{max-width:760px}
.ygp-hero{text-align:left;align-items:flex-start}
`,
  paper: `
.ygp{font-family:Georgia,"Times New Roman",serif}
.ygp-main{max-width:600px;gap:32px}
.ygp-hero{text-align:left;align-items:flex-start}
.ygp-main>section+section{${SECTION_RULE}}
.ygp-waitlist{background:transparent;border:0;padding:0}
.ygp-waitlist input,.ygp-waitlist select,.ygp-waitlist textarea{background:var(--yg-ground)!important}
`,
  showcase: `
.ygp-main{max-width:1080px}
@container (min-width:860px){
.ygp-top{display:grid;grid-template-columns:1.2fr 1fr;gap:48px;align-items:center}
.ygp-top .ygp-hero{text-align:left;align-items:flex-start}
}
.ygp-h1{font-size:clamp(34px,5vw,60px);font-size:clamp(34px,5cqi,60px)}
`,
  friendly: `
.ygp-main{gap:24px}
.ygp-hero,.ygp-waitlist,.ygp-faq{background:var(--yg-surface);border-radius:calc(var(--yg-radius) * 2 + 8px);padding:32px}
.ygp-hero{color:var(--yg-ink)}
.ygp-waitlist{border:0}
.ygp-button{border-radius:999px}
.ygp-quote{border-radius:calc(var(--yg-radius) * 2 + 8px)}
.ygp-faq details:last-child{border-bottom:0}
`,
};

/** Rules a block needs on every look, then a look's own; one part can serve more than one block. */
interface CssPart {
  all: string;
  looks?: Partial<Record<PageLookKey, string>>;
}

/** How Steps and Benefits lay out their items: a heading, then columns of a title and a line each. */
const LIST: CssPart = {
  all: `
.ygp-steps,.ygp-benefits{display:flex;flex-direction:column;gap:20px}
.ygp-h3{font-family:var(--yg-heading-font);font-weight:var(--yg-heading-weight);margin:0;font-size:19px;line-height:1.25}
.ygp-list{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.ygp-item{display:flex;flex-direction:column;gap:6px}
.ygp-item p{margin:0;color:var(--yg-muted);white-space:pre-line}
`,
  looks: {
    bold: `
.ygp-steps .ygp-h2,.ygp-benefits .ygp-h2{text-transform:uppercase;letter-spacing:.04em}
`,
    dark: `
.ygp-item{background:var(--yg-surface);border-radius:var(--yg-radius);padding:20px}
`,
    showcase: `
.ygp-item{border:1px solid var(--yg-hairline);border-radius:var(--yg-radius);padding:24px}
`,
    friendly: `
.ygp-steps,.ygp-benefits{background:var(--yg-surface);border-radius:calc(var(--yg-radius) * 2 + 8px);padding:32px}
`,
  },
};

const PROBLEM: CssPart = {
  all: `
.ygp-problem{display:flex;flex-direction:column;gap:12px}
.ygp-text{margin:0;white-space:pre-line;font-size:19px}
`,
  looks: {
    bold: `
.ygp-problem .ygp-h2{text-transform:uppercase;letter-spacing:.04em}
`,
    dark: `
.ygp-problem{background:var(--yg-surface);border-radius:var(--yg-radius);padding:28px}
`,
    paper: `
.ygp .ygp-problem{background:var(--yg-surface);border-top:0;border-radius:var(--yg-radius);padding:28px}
`,
    showcase: `
@container (min-width:860px){.ygp-problem{display:grid;grid-template-columns:1fr 1.5fr;gap:48px;align-items:start}}
`,
    friendly: `
.ygp-problem{background:var(--yg-surface);border-radius:calc(var(--yg-radius) * 2 + 8px);padding:32px}
`,
  },
};

/** Steps are numbered in order, each number on the button's colours. */
const STEPS: CssPart = {
  all: `
.ygp-steps .ygp-list{counter-reset:ygp-step}
.ygp-steps .ygp-item{counter-increment:ygp-step}
.ygp-steps .ygp-item::before{content:counter(ygp-step);display:grid;place-items:center;width:32px;height:32px;border-radius:999px;background:var(--yg-accent);color:var(--yg-accent-text);font-weight:700}
`,
};

/** Leaderboard and Status check: a heading and a line over the rows or the form. */
const SHORT: CssPart = {
  all: `
.ygp-board,.ygp-status{display:flex;flex-direction:column;gap:12px}
.ygp-sub{margin:0;color:var(--yg-muted);white-space:pre-line}
`,
  looks: {
    bold: `
.ygp-board .ygp-h2,.ygp-status .ygp-h2{text-transform:uppercase;letter-spacing:.04em}
`,
    dark: `
.ygp-status{background:var(--yg-surface);border-radius:var(--yg-radius);padding:28px}
`,
    showcase: `
.ygp-status{border:1px solid var(--yg-hairline);border-radius:var(--yg-radius);padding:28px}
`,
    friendly: `
.ygp-board,.ygp-status{background:var(--yg-surface);border-radius:calc(var(--yg-radius) * 2 + 8px);padding:32px}
`,
  },
};

/** The leaderboard's rows: a rank, a name and the referrals on one line each. */
const BOARD: CssPart = {
  all: `
.ygp-board-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ygp-board-list li{display:flex;justify-content:space-between;gap:12px;padding:10px 14px;border:1px solid var(--yg-hairline);border-radius:var(--yg-radius)}
.ygp-rank{color:var(--yg-muted);font-variant-numeric:tabular-nums}
`,
};

/** The status check's own parts carry their own colours, so they are repainted from the look as the form's are. */
const STATUS: CssPart = {
  all: `
.ygp-status form{border-color:var(--yg-border)!important}
.ygp-status input{background:var(--yg-ground)!important;color:var(--yg-ink)!important;border-color:var(--yg-border)!important}
.ygp-status .text-neutral-500,.ygp-status .text-neutral-400{color:var(--yg-muted)!important}
.ygp-status .text-neutral-900,.ygp-status .text-neutral-700{color:var(--yg-ink)!important}
.ygp-status .border-neutral-200,.ygp-status .border-neutral-300{border-color:var(--yg-border)!important}
.ygp-status button.text-white{color:var(--yg-accent-text)!important}
`,
};

/** The Hero's picture: as wide as the Hero's column, in the look's corners. */
const HERO_PICTURE: CssPart = {
  all: `
.ygp-hero-picture{display:block;width:100%;max-width:640px;height:auto;margin-top:12px;border-radius:var(--yg-radius)}
`,
};

/** The Image band: one wide picture in the look's corners, its caption quiet under it. */
const BAND: CssPart = {
  all: `
.ygp-band{margin:0;display:flex;flex-direction:column;gap:10px}
.ygp-band-picture{display:block;width:100%;height:auto;border-radius:var(--yg-radius)}
.ygp-caption{margin:0;text-align:center;color:var(--yg-muted);font-size:15px}
.ygp-band-empty{margin:0;padding:48px 24px;border:2px dashed var(--yg-border);border-radius:var(--yg-radius);text-align:center;color:var(--yg-muted)}
`,
};

/** What a page's style is made for: its kinds of block, and the Hero's picture when it draws one. */
export type PageCssKey = BlockKind | "hero_picture";

/** The rules each kind of block brings, in the order they go into the page's style. */
const BLOCK_CSS: Partial<Record<PageCssKey, CssPart[]>> = {
  hero_picture: [HERO_PICTURE],
  problem: [PROBLEM],
  how_it_works: [LIST, STEPS],
  benefits: [LIST],
  image_band: [BAND],
  leaderboard: [SHORT, BOARD],
  status_check: [SHORT, STATUS],
};
const BLOCK_CSS_ORDER = Object.keys(BLOCK_CSS) as PageCssKey[];

/** The most a page's markup and styles may weigh, in bytes, before the weight check advises. */
export const PAGE_WEIGHT_BUDGET = 60_000;

/** The layout rules for a look, without its colours, for a page with these kinds of block. */
export function blockLayoutCss(key: PageLookKey, kinds: readonly PageCssKey[] = []): string {
  const parts = new Set<string>();
  for (const kind of BLOCK_CSS_ORDER) {
    if (!kinds.includes(kind)) continue;
    for (const part of BLOCK_CSS[kind]!) parts.add(part.all + (part.looks?.[key] ?? ""));
  }
  return (BASE + LOOKS[key] + [...parts].join("")).trim();
}

/** Everything a page's one `<style>` holds: the look's variables, scoped to the page, then its layout. */
export function blockPageCss(t: PageTokens, kinds: readonly PageCssKey[] = []): string {
  const vars = lookVariables(t)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
  return `.ygp{${vars}}\n${blockLayoutCss(t.key, kinds)}`;
}
