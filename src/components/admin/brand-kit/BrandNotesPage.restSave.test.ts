// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrandNotesPage } from "./BrandNotesPage";

/** Saving how long a note rests, with notes taken out resting too (Work task 54). */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("How often a note goes in", () => {
  it("still says that a note taken out of articles rests once the days are saved, as the save sends back the days alone", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const rest = JSON.parse(String(init.body)) as unknown;
        sent.push(rest);
        return new Response(JSON.stringify({ ok: true, rest }), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const taken = "A note your team takes out of 2 articles rests too, until someone uses it in one again.";
    await act(async () => root.render(createElement(BrandNotesPage, { initialNotes: [], subjects: null, canEdit: true, rest: { settings: { restDays: 30, maxUses: 3, takenOut: 2 }, now: "2026-10-29T12:00:00.000Z" } })));
    const setting = container.querySelector('section[aria-label="How often a note goes in"]')!;
    expect(setting.textContent).toContain(taken);
    const days = setting.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(days, "45");
      days.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => setting.querySelector("button")!.click());
    expect(sent).toEqual([{ restDays: 45, maxUses: 3 }]);
    expect(setting.querySelector('[role="status"]')!.textContent).toBe("Saved");
    expect(setting.textContent).toContain(taken);
  });
});
