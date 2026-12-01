import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_TOAST, opensElsewhere, TOAST_MS, toastClock, toastReducer, type ToastState } from "./clock";

// The admin app's toast. The repo has no browser test kit, so the clock and what shows are held
// through clock.ts's plain rules, and the toast's markup through a server render. Made-up tasks.
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch, ...rest }: { href: string; children: unknown; prefetch?: boolean }) =>
    createElement("a", { href, "data-prefetch": String(prefetch), ...rest }, children as never),
}));
const { ToastProvider, ToastViewport, useToast } = await import("./Toast");

describe("a toast's clock", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hides the toast by itself after about 5 seconds, once", () => {
    expect(TOAST_MS).toBe(5000);
    const hide = vi.fn();
    toastClock(hide);
    vi.advanceTimersByTime(TOAST_MS - 1);
    expect(hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(hide).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TOAST_MS * 3);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("waits while it is pointed at, then shows a full 5 seconds more once the pointer leaves", () => {
    const hide = vi.fn();
    const clock = toastClock(hide);
    vi.advanceTimersByTime(4000);
    clock.hold("hover");
    vi.advanceTimersByTime(60_000);
    expect(hide).not.toHaveBeenCalled();
    clock.release("hover");
    vi.advanceTimersByTime(TOAST_MS - 1);
    expect(hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("waits while keyboard focus is in it, and while either the pointer or focus still holds it", () => {
    const hide = vi.fn();
    const clock = toastClock(hide);
    clock.hold("focus");
    clock.hold("hover");
    vi.advanceTimersByTime(TOAST_MS * 2);
    clock.release("hover");
    vi.advanceTimersByTime(TOAST_MS * 2);
    expect(hide).not.toHaveBeenCalled();
    clock.release("focus");
    vi.advanceTimersByTime(TOAST_MS);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("goes at once on close (the close button, Escape or its link), held or not, and never twice", () => {
    const hide = vi.fn();
    const clock = toastClock(hide);
    clock.hold("hover");
    clock.close();
    expect(hide).toHaveBeenCalledTimes(1);
    clock.close();
    clock.release("hover");
    vi.advanceTimersByTime(TOAST_MS * 2);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("calls nothing once stopped, as when a newer toast takes its place", () => {
    const hide = vi.fn();
    const clock = toastClock(hide);
    clock.stop();
    vi.advanceTimersByTime(TOAST_MS * 2);
    clock.close();
    expect(hide).not.toHaveBeenCalled();
  });

  it("isn't restarted by a let go it was never held for", () => {
    const hide = vi.fn();
    const clock = toastClock(hide);
    vi.advanceTimersByTime(4000);
    clock.release("focus");
    vi.advanceTimersByTime(1000);
    expect(hide).toHaveBeenCalledTimes(1);
  });
});

describe("what shows", () => {
  const show = (s: ToastState, message: string) => toastReducer(s, { type: "show", toast: { message } });

  it("is one toast at a time: a new one takes the old one's place, with an id of its own", () => {
    const one = show(NO_TOAST, "Added #1 Buy the domain.");
    const two = show(one, "Added #2 Van insurance.");
    expect(one.toast).toEqual({ message: "Added #1 Buy the domain.", id: 1 });
    expect(two.toast).toEqual({ message: "Added #2 Van insurance.", id: 2 });
  });

  it("hides only the toast a clock belongs to, so an older clock leaves a newer toast alone", () => {
    const two = show(show(NO_TOAST, "Added #1 Buy the domain."), "Added #2 Van insurance.");
    expect(toastReducer(two, { type: "hide", id: 1 })).toBe(two);
    expect(toastReducer(two, { type: "hide", id: 2 }).toast).toBeNull();
  });

  it("clears whatever shows, and keeps counting so the next toast is new", () => {
    const one = show(NO_TOAST, "Added #1 Buy the domain.");
    const cleared = toastReducer(one, { type: "clear" });
    expect(cleared.toast).toBeNull();
    expect(toastReducer(cleared, { type: "clear" })).toBe(cleared);
    expect(show(cleared, "Added #2 Van insurance.").toast?.id).toBe(2);
  });
});

describe("a click on a toast's link", () => {
  const click = (o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button: number }> = {}) => ({ metaKey: false, ctrlKey: false, shiftKey: false, button: 0, ...o });

  it("is the browser's to open elsewhere with Cmd, Ctrl, Shift or the middle button", () => {
    expect(opensElsewhere(click())).toBe(false);
    for (const o of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) expect(opensElsewhere(click(o)), JSON.stringify(o)).toBe(true);
  });
});

describe("the toast as it draws", () => {
  const draw = (toast: Parameters<typeof ToastViewport>[0]["toast"]) => renderToStaticMarkup(createElement(ToastViewport, { toast, onHide: () => {} }));

  it("is a polite live region fixed at the bottom, clear of a phone's home bar, and empty until a toast shows", () => {
    const empty = draw(null);
    expect(empty).toContain('role="status"');
    expect(empty).toContain('aria-live="polite"');
    expect(empty).toContain("fixed inset-x-0 bottom-0");
    expect(empty).toContain("pb-[max(1rem,env(safe-area-inset-bottom))]");
    // A 16 pixel gutter each side at phone width, and clicks pass through where no toast is.
    expect(empty).toContain("px-4");
    expect(empty).toContain("pointer-events-none");
    expect(empty.replace(/<div[^>]*><\/div>/, "")).toBe("");
  });

  it("shows the message, its link and a close button, at phone width, in light and dark", () => {
    const html = draw({ id: 3, message: "Added #81 Register for VAT.", link: { href: "/admin/work/81", label: "Open it" } });
    expect(html).toContain("Added #81 Register for VAT.");
    expect(html).toContain('href="/admin/work/81"');
    expect(html).toContain(">Open it</a>");
    // No prefetch for a link that shows for a few seconds after every add.
    expect(html).toContain('data-prefetch="false"');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('type="button"');
    expect(html).toContain('data-toast="3"');
    expect(html).toContain("w-full max-w-md");
    expect(html).toContain("pointer-events-auto");
    for (const c of ["bg-neutral-900", "text-white", "dark:bg-neutral-800", "dark:text-neutral-100", "dark:ring-neutral-700"]) expect(html, c).toContain(c);
  });

  it("shows a message with no link as just the message and the close button", () => {
    const html = draw({ id: 1, message: "Saved." });
    expect(html).toContain("Saved.");
    expect(html).not.toContain("<a ");
    expect(html).toContain('aria-label="Close"');
  });

  it("reaches a screen through useToast only inside the shell's provider, which draws the region after the page", () => {
    const Probe = () => createElement("span", null, useToast() ? "toast" : "none");
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>none</span>");
    const inside = renderToStaticMarkup(createElement(ToastProvider, null, createElement(Probe)));
    expect(inside.startsWith("<span>toast</span>")).toBe(true);
    expect(inside).toContain('role="status"');
  });
});
