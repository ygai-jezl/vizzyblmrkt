// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { PLAIN } from "@/lib/work/testing/screens";
import { MeasureSection } from "./MeasureSection";

/** The kind of win a task's page suggests while a measure is set there (Work task 54). */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => document.body.replaceChildren());

async function suggested(kindHabits?: Parameters<typeof MeasureSection>[0]["kindHabits"]): Promise<string> {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const task = { ...PLAIN.page.task, title: "Find the errors in the nightly export", stage: null, measure: null };
  await act(async () =>
    root.render(createElement(MeasureSection, { task, busy: false, onSave: async () => true, products: null, meanings: [], operator: false, runsInApp: true, word: null, oneBrand: true, ideaWords: true, kindHabits } as Parameters<typeof MeasureSection>[0])),
  );
  await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Add a measure")!.click());
  const said = container.textContent ?? "";
  await act(async () => root.unmount());
  return said;
}

describe("the kind of win a task's page suggests", () => {
  it("is the one the brand's team keeps setting, with the count, and else the rule's own", async () => {
    expect(await suggested({ runs: { picked: "done", times: 4, of: 5 } })).toContain("Suggested: Done is the win. Your team picked it for 4 of the last 5 tasks like this.");
    for (const none of [undefined, {}, { legal: { picked: "used", times: 5, of: 5 } } as const]) expect(await suggested(none)).toContain("Suggested: Runs better. It reads like a fix, so the win is that things run better.");
  });
});
