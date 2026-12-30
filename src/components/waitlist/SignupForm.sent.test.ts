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

it("says nothing of where they came from on the hosted page when the browser doesn't", async () => {
  expect(await joins({ at: `/waitlist/spring?page=${encodeURIComponent(PAGE)}`, referrer: "" })).not.toHaveProperty("referrerUrl");
});

it("sends the friend's code on the address", async () => {
  expect(await joins({ at: "/waitlist/spring", referrer: "", ref: "k7m2p9qxa" })).toMatchObject({ referredBySignupToken: "k7m2p9qxa" });
});

it("lets a sign-up through when the address had something there that can't be a friend's code", async () => {
  // Longer than the sign-up takes: sent, it would turn them away.
  expect(await joins({ at: "/waitlist/spring", referrer: "", ref: "a".repeat(65) })).not.toHaveProperty("referredBySignupToken");
});
