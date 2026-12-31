// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultCampaignSettings } from "@/lib/admin/campaignSettings";

// Save changes stays at the foot of the window on an idea's Settings, so it can be pressed from
// anywhere on the form. What it answers has to be there too, not at the form's end.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { CampaignSettingsForm } = await import("./CampaignSettingsForm");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
async function open() {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root!.render(createElement(CampaignSettingsForm, { campaignId: "biscuits", initial: { ...defaultCampaignSettings(), waitlistName: "Dog biscuits" }, senderConfig: {} as never, ownWords: { audience: null, unread: false, mapOn: true, voice: true } })),
  );
}
const bar = () => host.querySelector(".sticky.bottom-0")!;
const why = () => bar().querySelector('[role="alert"]');
const form = () => host.querySelector("form")!;
const replyTo = () => [...host.querySelectorAll("label")].find((l) => l.textContent === "Reply-to")!.parentElement!.querySelector("input")!;
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const save = () => act(async () => [...bar().querySelectorAll("button")].find((b) => b.textContent === "Save changes")!.click());

it("a field reached with Tab is brought up from behind the bar, and typing in it moves nothing", async () => {
  await open();
  const shown: Array<[string, ScrollIntoViewOptions]> = [];
  Element.prototype.scrollIntoView = function (this: Element, how) {
    shown.push([this.tagName, how as ScrollIntoViewOptions]);
  };
  const box = form().querySelector("textarea")!;
  const key = (name: string) => act(async () => void box.dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true })));
  await key("a");
  expect(shown).toEqual([]);
  await key("Tab");
  expect(shown).toEqual([["TEXTAREA", { block: "nearest" }]]);
});

describe("a save that is turned down", () => {
  it("says why in the bar, which is where it was pressed", async () => {
    await open();
    await type(replyTo(), "hello@");
    expect(why()).toBeNull();
    expect(form().className).toContain("[&_*]:scroll-mb-20");
    await save();
    expect(why()?.textContent).toMatch(/reply-to/i);
    // The bar is taller with its reasons in it: a field reached with the keyboard stops higher up.
    expect(form().className).toContain("[&_*]:scroll-mb-56");
    expect(why()?.className).toContain("max-h-32");
    expect(bar().textContent).toContain("Unsaved changes.");
    // Once only: nothing is left at the form's end.
    expect(host.querySelectorAll("form > ul")).toHaveLength(0);
  });

  it("says there what the server and the network said, and stops saying it once saved", async () => {
    await open();
    await type(replyTo(), "hello@example.com");
    vi.stubGlobal("fetch", async () => Response.json({ error: "invalid", issues: [{ path: "questions.0.question_value", message: "question text is required" }] }, { status: 400 }));
    await save();
    expect(why()?.textContent).toBe("questions.0.question_value: question text is required");
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    await save();
    expect(why()?.textContent).toMatch(/^Network error/);
    vi.stubGlobal("fetch", async () => Response.json({}));
    await save();
    expect(why()).toBeNull();
    expect(bar().textContent).toContain("Saved.");
  });
});
