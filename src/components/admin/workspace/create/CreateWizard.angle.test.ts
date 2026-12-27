// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateWizard } from "./CreateWizard";

/**
 * What the wizard sends with Suggest another (Work task 54): the angle showing is turned down only
 * when the next one is for the same thing. The brand and its workflows are made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let asked: Array<{ name: string; questionId: string | null; previous: string; draftId: string | null }>;

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const press = async (text: string) => {
  const b = [...container.querySelectorAll("button")].find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`no button ${text}`);
  await act(async () => b.click());
  await flush();
};
const typeName = (value: string) =>
  act(async () => {
    const box = container.querySelector<HTMLInputElement>('input[placeholder^="e.g. Weekly"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(async () => {
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit = {}) => {
      asked.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ spark: `Angle ${asked.length}.`, basis: "brand", draftId: `ad_an_${asked.length}` }), { status: 200 });
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(CreateWizard, { workspaceId: "ws_1", topics: [], initialSources: [], suggestAngle: true, onCreated: () => undefined, onCancel: () => undefined })));
  await typeName("No shows at clinics");
  await press("Next");
  await press("Suggest an angle");
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Suggest another in the create wizard", () => {
  it("turns down the angle showing, each time it is asked for the same thing", async () => {
    await press("Suggest another");
    await press("Suggest another");
    expect(asked.map((a) => [a.previous, a.draftId])).toEqual([["", null], ["Angle 1.", "ad_an_1"], ["Angle 2.", "ad_an_2"]]);
  });

  it("asked for something else, still says what was shown and turns nothing down", async () => {
    await press("Back");
    await typeName("Filling cancelled visits");
    await press("Next");
    await press("Suggest another");
    expect(asked[1]).toMatchObject({ name: "Filling cancelled visits", previous: "Angle 1.", draftId: null });
    // From then on the new one is what it would turn down.
    await press("Suggest another");
    expect(asked[2]).toMatchObject({ previous: "Angle 2.", draftId: "ad_an_2" });
  });
});
