// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreativeDirectorPanel } from "./CreativeDirectorPanel";

// The brand's skills under an email's copy options (BRAND_SKILLS_WRITERS_ENABLED). The panel stays
// open as a person moves between a journey's emails.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

let host: HTMLDivElement;
let root: Root;
let sent: Array<Record<string, unknown>>;
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (!path.endsWith("/email/assist")) return new Response("{}", { status: 200 });
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ source: "agent3", variants: [{ subject: "Hello", body: "<p>Hi</p>" }], skills: { used: [{ skillId: "bs_1", version: 1, name: "Clinic tone", useId: null }], leftOut: null, files: [], unread: false, from: "", not: [] } }), { status: 200 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (emailId: string, inJourney = false) => act(async () => root.render(createElement(CreativeDirectorPanel, { campaignId: "beta", emailId, inJourney, onApplyVariant: () => {}, onApplyImage: () => {} })));
const press = (words: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent!.includes(words))!.click());
const brief = (words: string) =>
  act(async () => {
    const box = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("the skills an email's options followed", () => {
  it("leave one out of this email only, never the next one a person opens", async () => {
    await show("welcome", true);
    await brief("Say hello");
    await press("Draft copy options");
    expect(host.textContent).toContain("Clinic tone");
    await press("Not for this");
    await press("Draft copy options");
    expect(sent).toEqual([
      { campaignId: "beta", brief: "Say hello", inJourney: true },
      { campaignId: "beta", brief: "Say hello", inJourney: true, notSkills: ["bs_1"] },
    ]);

    await show("reminder", true);
    // The options on screen were written for the other email, so nothing is said of skills here yet.
    expect(host.textContent).not.toContain("Used:");
    await press("Draft copy options");
    expect(sent.at(-1)).not.toHaveProperty("notSkills");

    // Back on the first email, it still isn't for that one.
    await show("welcome", true);
    await press("Draft copy options");
    expect(sent.at(-1)).toMatchObject({ notSkills: ["bs_1"] });
  });

  it("say nothing of a journey for an email sent on its own", async () => {
    await show("b_1");
    await brief("Say hello");
    await press("Draft copy options");
    expect(sent).toEqual([{ campaignId: "beta", brief: "Say hello" }]);
  });
});
