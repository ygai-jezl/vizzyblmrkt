// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";

// The chat on Home: its box stays at the foot of the window over a long chat, so an answer that has
// just come has to end above the box, never behind it.
const chat = vi.hoisted(() => ({ exchange: [] as Array<{ role: string; text: string }> }));
vi.mock("./useDashboardChat", () => ({
  useDashboardChat: () => ({ exchange: chat.exchange, isThinking: false, currentThought: "", toolStatus: null, isStreaming: false, isLoading: false, mode: "auto", setMode: () => {}, sendMessage: () => {} }),
}));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => null }));
vi.mock("./ModelSelector", () => ({ ModelSelector: () => null }));

const { DashboardChat } = await import("./DashboardChat");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => document.body.replaceChildren());

async function shown() {
  const scrolledTo: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this);
  };
  const at = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(at).render(createElement(DashboardChat, { intro: "compact" })));
  return { at, scrolledTo };
}

it("brings the end of the box into view with a new answer, so the answer ends above it", async () => {
  chat.exchange = [
    { role: "user", text: "Who hasn't shared yet?" },
    { role: "agent", text: "Three of your sign-ups." },
  ];
  const { at, scrolledTo } = await shown();
  const box = at.querySelector("[data-vizzy-input]")!;
  expect(scrolledTo).toHaveLength(1);
  expect(box.compareDocumentPosition(scrolledTo[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(at.textContent).toContain("Three of your sign-ups.");
  // With the room under the box, which is 24px up from the window's foot.
  expect(scrolledTo[0]!.className).toBe("scroll-mb-6");
  // Read back, the chat is out of sight behind the box, and what the keyboard reaches in it stops above.
  expect(at.querySelector(".sticky")!.className).toContain("before:bg-shell-page before:shadow-[0_1.5rem_0_0_var(--yg-page)]");
  expect([...at.querySelectorAll('[class*="scroll-mb-40"]')].map((e) => e.textContent!.includes("Three of your sign-ups."))).toEqual([true]);
});

it("leaves the page where it is before anything was asked", async () => {
  chat.exchange = [];
  expect((await shown()).scrolledTo).toEqual([]);
});
