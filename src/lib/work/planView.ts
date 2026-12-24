import { parseArticle, parseInline, type ArticleBlock, type Inline } from "@/lib/content/blog/markdown";
import { PLAN_STEP_LABEL, type ApproveReason, type PlanStep } from "./types";
import { choiceTail } from "./words";

/**
 * The plan page's pure parts (K's Work slice, plan section 9, screen 3): where a plan's links may
 * go, the page's address, and its words. A plan kept in Work is Markdown a coding agent or a person
 * wrote, shown with the blog's own parser (parseArticle for blocks, parseInline for inline text),
 * so raw HTML stays text. Unlike an article, a plan keeps https links only: no site-relative link
 * into /admin, no anchor, no http, and the page shows each link's host beside it.
 *
 * Pure: plain data and pure helpers, so the plan page can use it in the browser.
 */

/** A plan's link target: an https address with a host and no sign in details, else null (its words stay, as text). */
export function planHref(raw: string): string | null {
  const href = (raw ?? "").trim();
  if (!/^https:\/\/[^\s<>"'\\]+$/i.test(href)) return null;
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password) return null;
    return href;
  } catch {
    return null;
  }
}

/** The host a link goes to, as the page shows it beside the link: "github.com". */
export function linkHost(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

/** A plan's blocks, parsed once for the page. */
export function planBlocks(markdown: string): ArticleBlock[] {
  return parseArticle(markdown);
}

/** A run of a plan's inline Markdown, with https links only. */
export function planInline(text: string): Inline[] {
  return parseInline(text, planHref);
}

/** The plan page's address: /admin/work/76/plans/plan, with ?v=2 for a version. */
export function planPageHref(ref: number, step: PlanStep, version?: number | string | null): string {
  const v = version === null || version === undefined || version === "" ? "" : `?v=${encodeURIComponent(String(version))}`;
  return `/admin/work/${ref}/plans/${step}${v}`;
}

/** The step in the address: plan or build, else null. */
export function stepParam(raw: string): PlanStep | null {
  return raw === "plan" || raw === "build" ? raw : null;
}

/** A version in the address (?v=2): a whole number from 1, else null for the newest. A bad one is "bad". */
export function versionParam(raw: string | string[] | undefined): number | null | "bad" {
  if (raw === undefined) return null;
  if (typeof raw !== "string" || !/^[1-9]\d{0,2}$/.test(raw)) return "bad";
  return Number(raw);
}

export const PLAN_PAGE_COPY = {
  versions: "Versions",
  kept: "Kept in Work",
  outside: "Outside Work",
  openPage: "Open the page",
  openNewest: "Open it",
  whatChange: "What should change?",
  sendChange: "Send Change it",
  copy: "Copy as Markdown",
  copied: "Copied",
  remove: "Remove this version's text",
  removeTitle: "Remove this version's text?",
  removeAbout: "Use it when a plan holds a key, a password or someone's personal details. The version, who wrote it and its decisions stay.",
  removeButton: "Remove the text",
  removing: "Removing…",
  saving: "Saving…",
  cancel: "Cancel",
  empty: "This version has no text to show.",
} as const;

/** "38 lines", "1 line". */
export function linesWords(n: number): string {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? "line" : "lines"}`;
}

/** The step's name in a sentence: "plan", "build plan". */
export function stepWords(step: PlanStep): string {
  return PLAN_STEP_LABEL[step].toLowerCase();
}

/** "Written by Claude Code, with your key, 26 Nov 09:58 · 38 lines · Kept in Work". */
export function writtenLine(o: { by: string; day: string; time: string; lines: number | null; where: string }): string {
  return [`Written by ${o.by}, ${o.day} ${o.time}`, ...(o.lines === null ? [] : [linesWords(o.lines)]), o.where].join(" · ");
}

/** "Approved by you on 26 Nov, 10:42.", or who chose Change it or Not now, with why. */
export function decidedLine(o: { option: "a" | "b" | "c"; who: string; whoStart: string; day: string; time: string; why: string | null; approveReason?: ApproveReason }): string {
  const when = `on ${o.day}, ${o.time}`;
  if (o.option === "a") return `Approved by ${o.who} ${when}${choiceTail(o)}`;
  const label = o.option === "b" ? "Change it" : "Not now";
  return `${o.whoStart} chose ${label} ${when}${choiceTail(o)}`;
}

/** "On v1 you chose Change it: “Keep each export under 5 MB, and leave out images for now.”" */
export function priorChoiceLine(o: { version: number; option: "a" | "b" | "c"; who: string; why: string | null; approveReason?: ApproveReason }): string {
  const label = o.option === "a" ? "Approve" : o.option === "b" ? "Change it" : "Not now";
  return `On v${o.version} ${o.who} chose ${label}${choiceTail(o)}`;
}

/** "Text removed by you on 3 Dec." */
export function removedLine(who: string, day: string): string {
  return `Text removed by ${who} on ${day}.`;
}

/** On an older version: "v2 is the newest." */
export function newestLine(version: string): string {
  return `${version} is the newest.`;
}
