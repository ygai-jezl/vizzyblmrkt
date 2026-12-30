import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { IssueBroadcastView, SendWarning, ThisWeekView } from "@/lib/newsletter/thisWeek";
import { THIS_WEEK_WORDS as W, issueSendError } from "@/lib/newsletter/words";
import { ThisWeek } from "./ThisWeek";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

/** What This week says beside Send now, before anyone presses it (Work task 57). */

const NOT_CONNECTED = "mailchimp_config:not_connected";
const mailchimp: SendWarning = { text: issueSendError(NOT_CONNECTED), link: { label: W.openConnections, href: "/admin/account/connections" } };
const list: SendWarning = { text: W.notFilling(["Beta list"]), link: { label: W.seeWhy, href: "/admin/workspace/ws_nl/settings" } };

const view = (over: Partial<ThisWeekView> = {}): ThisWeekView => ({
  newsletter: { id: "ws_nl", name: "Acme weekly" },
  weekLabel: "week of 21 Dec 2026",
  planId: "issue_2026-12-21",
  href: "/admin/workspace/ws_nl/create/issue_2026-12-21",
  issue: { kind: "written", subject: "This week at Acme", snippet: "Hello all." },
  broadcast: null,
  lastSent: null,
  reach: { listCount: 1, people: null },
  chips: ["Opening"],
  leftOut: [],
  clippings: null,
  whatsNew: [],
  warnings: [mailchimp, list],
  canSend: true,
  ...over,
});
const sent = (over: Partial<IssueBroadcastView>): IssueBroadcastView => ({ id: "b_1", status: "draft", subject: "This week at Acme", scheduledAt: null, sentAt: null, lastError: null, ...over });
const html = (over: Partial<ThisWeekView> = {}) => renderToStaticMarkup(createElement(ThisWeek, { view: view(over) })).replaceAll("&#x27;", "'");
const times = (text: string, part: string) => text.split(part).length - 1;

describe("the warnings beside Send now", () => {
  it("says each one above the button, with where to put it right", () => {
    const page = html();
    for (const w of [mailchimp, list]) {
      expect(page).toContain(w.text);
      expect(page).toContain(`href="${w.link!.href}">${w.link!.label}</a>`);
      expect(page.indexOf(w.text)).toBeLessThan(page.indexOf(W.sendNow));
    }
    expect(html({ warnings: [] })).not.toContain(W.seeWhy);
  });

  it("stays for a scheduled issue, and goes once the issue is on its way or for someone who can't send", () => {
    expect(html({ broadcast: sent({ status: "scheduled", scheduledAt: "2026-12-24T09:00:00.000Z" }) })).toContain(mailchimp.text);
    for (const status of ["queued", "sending", "sent"] as const) expect(html({ broadcast: sent({ status }) })).not.toContain(mailchimp.text);
    expect(html({ canSend: false })).not.toContain(mailchimp.text);
  });

  it("isn't said twice when the last send was refused for it, and keeps its link in red", () => {
    const page = html({ broadcast: sent({ status: "failed", lastError: NOT_CONNECTED }) });
    expect(times(page, mailchimp.text)).toBe(1);
    expect(page).toMatch(/role="alert"[^>]*>Mailchimp isn't connected.*?Open Connections<\/a><\/p>/);
    expect(page).toContain(list.text);
  });
});
