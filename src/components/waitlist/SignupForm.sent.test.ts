// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

type Asked = ComponentProps<typeof SignupForm>["questions"];
type O = { at: string; referrer: string; embedded?: boolean; ref?: string; questions?: Asked; labels?: Array<{ question: string; answers: string[] | null }> };
async function opens(o: O): Promise<void> {
  window.history.replaceState({}, "", o.at);
  Object.defineProperty(document, "referrer", { value: o.referrer, configurable: true });
  const props = {
    campaignId: "spring", requiredContactDetail: "EMAIL" as const, usesFirstnameLastname: false, questions: o.questions ?? [], ...(o.labels ? { questionLabels: o.labels } : {}), buttonColor: "#111827", successMessage: "", joinButtonLabel: "Join",
    messages: getWidgetMessages("en"), locale: "en", variant: o.questions ? ("full" as const) : ("mini" as const), embedded: o.embedded ?? false, ...(o.ref ? { referredBySignupToken: o.ref } : {}),
  };
  act(() => root.render(createElement(SignupForm, props)));
  const email = box.querySelector<HTMLInputElement>("input[type=email]")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(email, "maya@example.com");
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
async function joins(o: O): Promise<Record<string, unknown>> {
  await opens(o);
  await press();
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

// A question that takes several answers, and one about price (IDEA_SIGNALS_ENABLED, Work task 87).
describe("a question people can pick several answers to", () => {
  const treats = { id: "q_aaaaaaaa", question_value: "Which treats?", optional: false, answer_value: ["Chews", "Biscuits", "Bones"], several: true as const };
  const price = { id: "q_bbbbbbbb", question_value: "What would you pay?", optional: true, answer_value: ["£8", "£12"] };
  const at = { at: "/waitlist/spring", referrer: "" };
  const ticks = () => [...box.querySelectorAll<HTMLInputElement>("fieldset input[type=checkbox]")];

  it("sends an answer for each one ticked, in the order they are offered, with the question's id", async () => {
    await opens({ ...at, questions: [treats, price] });
    expect(box.querySelector("legend")?.textContent).toBe("Which treats?");
    act(() => ticks()[2]!.click());
    act(() => ticks()[0]!.click());
    act(() => ticks()[1]!.click());
    act(() => ticks()[1]!.click());
    const select = box.querySelector("select")!;
    act(() => {
      select.value = "£12";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await press();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.answers).toEqual([
      { question_value: "Which treats?", answer_value: "Chews", question_id: "q_aaaaaaaa" },
      { question_value: "Which treats?", answer_value: "Bones", question_id: "q_aaaaaaaa" },
      { question_value: "What would you pay?", answer_value: "£12", question_id: "q_bbbbbbbb" },
    ]);
  });

  it("asks for one when it has to be answered, in the words shown, and sends nothing until then", async () => {
    await opens({ ...at, questions: [treats], labels: [{ question: "Quelles friandises ?", answers: ["À mâcher", "Biscuits", "Os"] }] });
    await press();
    expect(sent).toHaveLength(0);
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Quelles friandises ?");
    expect(document.activeElement).toBe(ticks()[0]);
    act(() => ticks()[0]!.click());
    await press();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // The language's words are shown; the question's own are sent.
    expect(sent[0]!.answers).toEqual([{ question_value: "Which treats?", answer_value: "Chews", question_id: "q_aaaaaaaa" }]);
  });

  it("can be left alone when it is optional", async () => {
    expect(await joins({ ...at, questions: [{ ...treats, optional: true }] })).not.toHaveProperty("answers");
  });
});
