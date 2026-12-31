// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getWidgetMessages } from "@/lib/i18n/messages";
import { SignupForm } from "./SignupForm";

// What the form sends of where somebody came from. The hosted page says the site before it; the same
// form in a frame on Fern Lane's own site says the page it is on. Made up.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PAGE = "https://fernlane.example/suppers/may";
let root: Root;
let box: HTMLElement;
let sent: Array<Record<string, unknown>>;

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Response.json({ needsVerification: true });
  });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

async function joins(o: { at: string; referrer: string; embedded?: boolean; ref?: string }): Promise<Record<string, unknown>> {
  window.history.replaceState({}, "", o.at);
  Object.defineProperty(document, "referrer", { value: o.referrer, configurable: true });
  const props = {
    campaignId: "spring", requiredContactDetail: "EMAIL" as const, usesFirstnameLastname: false, questions: [], buttonColor: "#111827", successMessage: "", joinButtonLabel: "Join",
    messages: getWidgetMessages("en"), locale: "en", variant: "mini" as const, embedded: o.embedded ?? false, ...(o.ref ? { referredBySignupToken: o.ref } : {}),
  };
  act(() => root.render(createElement(SignupForm, props)));
  const email = box.querySelector<HTMLInputElement>("input[type=email]")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(email, "maya@example.com");
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

it("says the page around it when it is in a frame, and the site before it on the hosted page", async () => {
  const framed = `/embed/spring?type=WIDGET_2&page=${encodeURIComponent(PAGE)}&utm_source=linkedin`;
  expect(await joins({ at: framed, referrer: "https://fernlane.example/", embedded: true })).toMatchObject({ email: "maya@example.com", referrerUrl: PAGE, utm: { source: "linkedin" } });
});

it("on the hosted page goes by the browser alone, whatever the address says", async () => {
  expect(await joins({ at: `/waitlist/spring?page=${encodeURIComponent(PAGE)}`, referrer: "https://www.google.com/" })).toMatchObject({ referrerUrl: "https://www.google.com/" });
});

it("on the hosted page says only the site before it, though that site tells the whole address", async () => {
  expect(await joins({ at: "/waitlist/spring", referrer: "https://fernlane.example/members/maya@example.com?token=1" })).toMatchObject({ referrerUrl: "https://fernlane.example/" });
});

it("sends no more of an address than a sign-up takes, so a long one never turns somebody away", async () => {
  const long = `https://fernlane.example/${"a".repeat(3000)}`;
  const { referrerUrl } = await joins({ at: "/embed/spring", referrer: long, embedded: true });
  expect(referrerUrl).toBe(long.slice(0, 2000));
});

it("cuts a tag longer than a sign-up takes, never in the middle of a character", async () => {
  const at = `/waitlist/spring?utm_source=facebook&utm_content=${"x".repeat(500)}&utm_term=${"y".repeat(199)}%F0%9F%8C%BF`;
  expect((await joins({ at, referrer: "" })).utm).toEqual({ source: "facebook", content: "x".repeat(200), term: "y".repeat(199) });
});

it("says nothing of where they came from on the hosted page when the browser doesn't", async () => {
  expect(await joins({ at: `/waitlist/spring?page=${encodeURIComponent(PAGE)}`, referrer: "" })).not.toHaveProperty("referrerUrl");
});

it("sends the friend's code on the address", async () => {
  expect(await joins({ at: "/waitlist/spring", referrer: "", ref: "K7M2P9QXA" })).toMatchObject({ referredBySignupToken: "K7M2P9QXA" });
});

it.each([
  ["the site's own name for where they came from", "producthunt"],
  // Sent, one this long would turn them away.
  ["one longer than a sign-up takes", "a".repeat(65)],
])("takes nobody's code for a friend's: %s", async (_what, ref) => {
  expect(await joins({ at: "/waitlist/spring", referrer: "", ref })).not.toHaveProperty("referredBySignupToken");
});
