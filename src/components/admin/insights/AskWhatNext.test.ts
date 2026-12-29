// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RESULT_WORDS as W } from "@/lib/results/words";

/** Ask Vizzy what to do next, pressed: the question the help promises, and the one Vizzy's own rule names. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => ({ ask: h.ask }) }));
const { AskWhatNext } = await import("./AskWhatNext");

afterEach(() => vi.clearAllMocks());

it("asks Vizzy what to do this week, once for each press", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(AskWhatNext)));
  const button = host.querySelector("button")!;
  expect(button.textContent).toBe(W.ask);
  expect(h.ask).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(h.ask.mock.calls).toEqual([["What should we do this week?"]]);
  await act(async () => root.unmount());
  host.remove();
});
