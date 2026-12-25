import { escapeHtml } from "@/lib/email/emailRender";
import { ROOM_ASK_WORDS as A } from "./chat/words";
import type { RoomAskView, RoomPageView } from "./pageView";
import type { RoomStoryView } from "./story/view";
import { ROOM_PAGE_WORDS as W, ROOM_WORDS } from "./words";

/**
 * The investor's room page as one HTML document (RAISE_ROOM_LINKS_ENABLED), served by
 * /room/[token] with no app shell, no script and no sign in. Every value is escaped. Every link
 * opens in a new tab with rel="noopener noreferrer", and the page itself sends no Referer
 * (meta and header), so the room's address never reaches Google Drive, Dropbox or any other site.
 * Kept out of search engines by meta and header.
 */

/**
 * The page's content policy: no script at all, its own inline style, images only from this site (the
 * brand's logo is /api/brand-logo/...), no base, a form only back to this site (Ask the room posts a
 * question to the page's own address), never framed. The same policy is in next.config.ts's /room
 * rule, which is listed last so it wins over the catch-all's.
 */
export const ROOM_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export const ROOM_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": ROOM_PAGE_CSP,
};

const STYLE = `
:root{--bg:#fafafa;--card:#fff;--ink:#18181b;--muted:#52525b;--faint:#71717a;--line:#e4e4e7;--accent:#2563eb;--warn:#b45309;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0f;--card:#141419;--ink:#ededf2;--muted:#a0a0b8;--faint:#8a8aa3;--line:#2a2a38;--accent:#60a5fa;--warn:#fbbf24;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:640px;margin:0 auto;padding:40px 16px 56px;display:grid;gap:18px}
header{display:flex;gap:12px;align-items:center}
header img{width:40px;height:40px;object-fit:contain;border-radius:8px;background:#fff}
h1{font-size:20px;margin:0}
.who{color:var(--muted);font-size:13px}
.progress{display:flex;gap:12px;align-items:center;font-size:13px;color:var(--muted)}
.bar{flex:1;height:6px;border-radius:999px;background:var(--line);overflow:hidden}
.bar i{display:block;height:100%;background:var(--accent);border-radius:999px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
h2{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);margin:0;padding:10px 14px 4px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;gap:12px;justify-content:space-between;align-items:center;padding:9px 14px;border-top:1px solid var(--line)}
li:first-child{border-top:0}
a.open{border:1px solid var(--line);border-radius:6px;padding:3px 10px;color:var(--accent);text-decoration:none;white-space:nowrap}
a.open:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.soon{font-size:12px;color:var(--warn);border:1px dashed var(--warn);border-radius:999px;padding:0 8px;white-space:nowrap}
.foot{font-size:12px;color:var(--faint)}
.ask{padding:14px;display:grid;gap:12px}
.ask h2{padding:0;font-size:15px;letter-spacing:0;text-transform:none;color:var(--ink)}
.ask .line{margin:0;font-size:13px;color:var(--muted)}
.thread{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.thread li{display:block;padding:0;border:0}
.q,.a{margin:0;padding:8px 10px;border-radius:8px}
.q{background:var(--bg);border:1px solid var(--line)}
.a{margin-top:6px}
.a.off{color:var(--muted)}
.a.own{white-space:pre-line}
.src{margin:4px 10px 0;font-size:12px;color:var(--faint)}
.note{margin:0;font-size:13px;color:var(--warn)}
form{display:grid;gap:8px}
label{font-size:13px;color:var(--muted)}
textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;resize:vertical;min-height:64px}
textarea:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button{justify-self:end;font:inherit;border:0;border-radius:8px;padding:6px 14px;background:var(--accent);color:#fff;cursor:pointer}
.ask .foot{margin:0}
.ask .foot a{color:var(--accent)}
`;

/** The story's own style, on the page only when a story shows. */
const STORY_STYLE = `
.story{padding:16px 14px;display:grid;gap:14px}
.story h2{padding:0;font-size:15px;letter-spacing:0;text-transform:none;color:var(--ink)}
.story h3{margin:0 0 2px;font-size:12px;font-weight:600;color:var(--faint)}
.story p{margin:0;overflow-wrap:anywhere}
.story .what{font-size:17px;line-height:1.45}
.nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:4px}
.nums li{display:block;padding:10px 12px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere}
.nums b{display:block;font-size:20px;line-height:1.25}
.nums span{display:block;font-size:13px;color:var(--muted)}
.nums small{display:block;margin-top:2px;font-size:12px;color:var(--faint)}
@media(max-width:531px){.nums li:last-child:nth-child(odd){grid-column:1/-1}}
`;

const htmlPage = (title: string, body: string, style = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>${STYLE}${style}</style></head><body><main>${body}</main></body></html>`;

/** The brand's story: its opening line, then each part under its heading, with the numbers in their place. */
function storyHtml(s: RoomStoryView): string {
  // The brand's words may be in another language than the page; its headings are the page's own.
  const own = s.lang ? ` lang="${escapeHtml(s.lang)}" dir="${s.dir === "rtl" ? "rtl" : "ltr"}"` : ' dir="auto"';
  const blocks = s.blocks
    .map((b) =>
      "numbers" in b
        ? `<div><h3>${escapeHtml(b.head)}</h3><ul class="nums"${own}>${b.numbers.map((n) => `<li><b>${escapeHtml(n.display)}</b><span>${escapeHtml(n.words)}</span><small>${escapeHtml(n.from)}</small></li>`).join("")}</ul></div>`
        : `<div><h3>${escapeHtml(b.head)}</h3><p${own}>${escapeHtml(b.text)}</p></div>`,
    )
    .join("");
  return `<section class="story" aria-labelledby="story-h"><h2 id="story-h">${escapeHtml(s.title)}</h2>${s.what ? `<p class="what"${own}>${escapeHtml(s.what)}</p>` : ""}${blocks}</section>`;
}

/** Ask the room's box: the link's questions and replies, a note when the last post was refused, the form and the notice. */
function askHtml(a: RoomAskView): string {
  const thread = a.thread.length
    ? `<ol class="thread">${a.thread
        .map(
          (t) =>
            `<li><p class="q"><b>${escapeHtml(A.you)}</b> ${escapeHtml(t.question)}</p>${t.parts
              .map((x) => `<p class="a${x.own ? " own" : t.outcome === "answered" ? "" : " off"}">${escapeHtml(x.text)}</p>${x.label ? `<p class="src">${escapeHtml(x.label)}</p>` : ""}`)
              .join("")}</li>`,
        )
        .join("")}</ol>`
    : "";
  const note = a.note ? `<p class="note" role="status">${escapeHtml(a.note)}</p>` : "";
  return `<section id="ask" class="ask" aria-labelledby="ask-h"><h2 id="ask-h">${escapeHtml(A.title(a.brand))}</h2><p class="line">${escapeHtml(A.line(a.brand))}</p>${thread}${note}
<form method="post" action="${escapeHtml(a.action)}#ask"><label for="q">${escapeHtml(A.label(a.brand))}</label><textarea id="q" name="q" maxlength="500" rows="3" required></textarea><button type="submit">${escapeHtml(A.ask)}</button></form>
<p class="foot">${escapeHtml(a.passOn ? A.notice(a.brand, a.days) : A.noticeKept(a.brand, a.days))} <a href="${escapeHtml(a.privacy)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${escapeHtml(A.privacy(a.brand))}</a></p></section>`;
}

/** The room as the investor sees it. */
export function roomPageHtml(v: RoomPageView): string {
  const pct = v.counted ? Math.round((v.ready / v.counted) * 100) : 0;
  const logo = v.logo ? `<img src="${escapeHtml(v.logo)}" alt="" referrerpolicy="no-referrer">` : "";
  const sections = v.sections
    .map(
      (s) =>
        `<section aria-label="${escapeHtml(s.title)}"><h2>${escapeHtml(s.title)}</h2><ul>${s.items
          .map(
            (i) =>
              `<li><span>${escapeHtml(i.name)}</span>${
                i.link
                  ? `<a class="open" href="${escapeHtml(i.link)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${escapeHtml(W.open)} ↗</a>`
                  : `<span class="soon">${escapeHtml(W.onItsWay)}</span>`
              }</li>`,
          )
          .join("")}</ul></section>`,
    )
    .join("");
  const body = `<header>${logo}<div><h1>${escapeHtml(W.title(v.brand))}</h1><div class="who">${escapeHtml(W.sharedWith(v.name, v.firm))}</div></div></header>${v.story ? `\n${storyHtml(v.story)}` : ""}
<div class="progress"><strong>${escapeHtml(ROOM_WORDS.progress(v.ready, v.counted))}</strong><span class="bar"><i style="width:${pct}%"></i></span></div>
${sections}
${v.ask ? askHtml(v.ask) : ""}
<p class="foot">${escapeHtml(v.ask?.passOn ? W.footAsk(v.brand) : W.foot(v.brand))}</p>`;
  return htmlPage(W.title(v.brand), body, v.story ? STORY_STYLE : "");
}

/** The same page for a link that is unknown, switched off, another brand's or no longer allowed. */
export function roomGoneHtml(): string {
  return htmlPage(W.goneTitle, `<h1>${escapeHtml(W.goneTitle)}</h1><p class="who">${escapeHtml(W.goneLine)}</p>`);
}

export function roomBusyHtml(): string {
  return htmlPage(W.busyTitle, `<h1>${escapeHtml(W.busyTitle)}</h1><p class="who">${escapeHtml(W.busyLine)}</p>`);
}
