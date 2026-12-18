"use client";

import { Badge } from "../connect/ui";
import { useHydrated } from "@/components/auth/parts";
import { SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";

/**
 * When a draft last saved, in the viewer's own time: "16:42" today, "17 Dec, 16:42" on another
 * day, with the year when it isn't this year. Empty for a time that doesn't read.
 */
export function savedWhen(iso: string, nowMs: number, timeZone?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const fmt = (o: Intl.DateTimeFormatOptions) => (ms: number | Date) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o }).format(ms);
  const time = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })(at);
  const day = fmt({ year: "numeric", month: "2-digit", day: "2-digit" });
  if (day(at) === day(nowMs)) return time;
  const year = fmt({ year: "numeric" });
  const date = fmt({ day: "numeric", month: "short", ...(year(at) === year(nowMs) ? {} : { year: "numeric" }) })(at);
  return `${date}, ${time}`;
}

/**
 * "Draft saved 16:42" beside the page's version badge: the draft saves by itself, Vizzy's changes
 * too, and this says so. The server's HTML has no time zone to tell the time in, so until the page
 * runs in the browser it says only "Draft saved".
 */
export function DraftSaved({ updatedAt }: { updatedAt: string }) {
  const hydrated = useHydrated();
  const when = hydrated ? savedWhen(updatedAt, Date.now()) : "";
  return (
    <span data-yge-saved="">
      <Badge tone="neutral">{when ? sitePageLine(SITE_PAGE_WORDS.draftSavedAt, { when }) : SITE_PAGE_WORDS.draftSaved}</Badge>
    </span>
  );
}
