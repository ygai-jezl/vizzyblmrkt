import { escapeHtml } from "@/lib/email/emailRender";
import type { RoomPageView } from "./pageView";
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
 * brand's logo is /api/brand-logo/...), no base, no form, never framed. The same policy is in
 * next.config.ts's /room rule, which is listed last so it wins over the catch-all's.
 */
export const ROOM_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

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
`;

const htmlPage = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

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
  const body = `<header>${logo}<div><h1>${escapeHtml(W.title(v.brand))}</h1><div class="who">${escapeHtml(W.sharedWith(v.name, v.firm))}</div></div></header>
<div class="progress"><strong>${escapeHtml(ROOM_WORDS.progress(v.ready, v.counted))}</strong><span class="bar"><i style="width:${pct}%"></i></span></div>
${sections}
<p class="foot">${escapeHtml(W.foot(v.brand))}</p>`;
  return htmlPage(W.title(v.brand), body);
}

/** The same page for a link that is unknown, switched off, another brand's or no longer allowed. */
export function roomGoneHtml(): string {
  return htmlPage(W.goneTitle, `<h1>${escapeHtml(W.goneTitle)}</h1><p class="who">${escapeHtml(W.goneLine)}</p>`);
}

export function roomBusyHtml(): string {
  return htmlPage(W.busyTitle, `<h1>${escapeHtml(W.busyTitle)}</h1><p class="who">${escapeHtml(W.busyLine)}</p>`);
}
