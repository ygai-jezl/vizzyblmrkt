import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MailchimpConnectionView } from "@/lib/mailchimp/connection";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_FIX_BY_RUNNER, MAILCHIMP_FIX_WORDS, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS } from "@/lib/mailchimp/connectWords";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
const { ConnectionsPanel } = await import("./ConnectionsPanel");
const { MailchimpForm, MailchimpStatus } = await import("./MailchimpRow");
const { BrandMark } = await import("@/components/site/BrandIcons");

const VIEW: MailchimpConnectionView = {
  configured: true,
  connected: true,
  check: "ok",
  audience: { id: "bikes", name: "Bike shop news", people: 1204 },
  audienceId: "bikes",
  unsubscribes: "on",
  shared: false,
};
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "\n")
    .replace(/&#x27;/g, "'")
    .split("\n")
    .filter(Boolean);
const status = (over: Partial<MailchimpConnectionView>) => text(renderToStaticMarkup(createElement(MailchimpStatus, { view: { ...VIEW, ...over } })));

describe("the Mailchimp row", () => {
  it("is on the Accounts tab with Mailchimp's own mark only while the switch is on", () => {
    const mark = renderToStaticMarkup(createElement(BrandMark, { id: "mailchimp", size: 14 }));
    const on = renderToStaticMarkup(createElement(ConnectionsPanel, { mailchimp: true }));
    expect(on).toContain('id="mailchimp"');
    expect(on).toContain(mark);
    expect(on).toContain(MAILCHIMP_WORDS.intro);
    const off = renderToStaticMarkup(createElement(ConnectionsPanel));
    expect(off).not.toContain(mark);
    expect(off).not.toContain("Mailchimp");
  });

  it("says who it's connected to and that unsubscribes reach YouGrow, or what to fix", () => {
    expect(status({})).toEqual(["Connected to Bike shop news, 1,204 people.", MAILCHIMP_WORDS.hears]);
    expect(status({ audience: { id: "vip", name: "VIP riders", people: 1 }, unsubscribes: "not_set_up" })).toEqual(["Connected to VIP riders, 1 person.", MAILCHIMP_UNSUBSCRIBE_WORDS.not_set_up]);
    for (const check of ["key_refused", "audience_gone", "key_locked"] as const) {
      expect(status({ check, audience: null, unsubscribes: null })).toEqual([`${MAILCHIMP_CHECK_WORDS[check]} ${MAILCHIMP_FIX_WORDS[check]}`]);
      // No Change button where a new key couldn't be kept safe, so it never says to press one.
      expect(status({ check, audience: null, unsubscribes: null, configured: false })).toEqual([`${MAILCHIMP_CHECK_WORDS[check]} ${MAILCHIMP_FIX_BY_RUNNER}`]);
    }
    expect(status({ check: "unreadable", audience: null, unsubscribes: null })).toEqual([MAILCHIMP_CHECK_WORDS.unreadable]);
  });

  it("says what a brand without its own account sends through", () => {
    const none = { connected: false, check: null, audience: null, unsubscribes: null };
    expect(status(none)).toEqual([MAILCHIMP_WORDS.notConnected]);
    expect(status({ ...none, shared: true })).toEqual([MAILCHIMP_WORDS.shared]);
    expect(status({ ...none, shared: true, unsubscribes: "not_set_up" })).toEqual([MAILCHIMP_WORDS.shared, MAILCHIMP_UNSUBSCRIBE_WORDS.not_set_up]);
    expect(status({ ...none, configured: false })).toEqual([MAILCHIMP_WORDS.notSetUp]);
  });

  it("asks for the key in a box that hides it, and says it may stay empty only when one that works is saved", () => {
    const form = (keepsKey: boolean) => renderToStaticMarkup(createElement(MailchimpForm, { keepsKey, current: null, onCancel: () => {}, onSaved: async () => {} }));
    expect(form(false)).toMatch(/<input[^>]*type="password"[^>]*autoComplete="off"/);
    for (const step of MAILCHIMP_WORDS.keySteps) expect(form(false)).toContain(step);
    expect(form(false)).not.toContain(MAILCHIMP_WORDS.keyKept);
    expect(form(true)).toContain(MAILCHIMP_WORDS.keyKept);
    // Nothing to look with yet: Find audiences waits for a key.
    expect(form(false)).toMatch(/type="submit"[^>]*disabled=""/);
    expect(form(true)).not.toMatch(/type="submit"[^>]*disabled=""/);
  });
});
