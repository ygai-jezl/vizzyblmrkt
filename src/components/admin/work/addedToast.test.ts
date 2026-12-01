import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AddScreen } from "@/lib/work/screens";
import type { ToastClick, ToastInput } from "@/components/admin/toast/clock";

// What happens once a task is added, with WORK_ADD_TOAST_ENABLED (`addToast`, handed down by the
// pages): a toast, the add page going back where it came from, and quick add staying open with
// focus in its box. The repo has no browser test kit, so the steps are held through addedToast.ts's
// plain rules, and the forms' markup through a server render. Made-up Lumen Notes tasks.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { addedToast, leaveAfterAdd, quickAddDone } = await import("./addedToast");
const { TaskForm } = await import("./TaskForm");
const { QuickAdd } = await import("./QuickAdd");
const { QuickGuardProvider } = await import("./quickGuard");
const { ToastProvider } = await import("@/components/admin/toast/Toast");

const shellToast = () => {
  const shown: ToastInput[] = [];
  return { shown, toast: { show: vi.fn((t: ToastInput) => void shown.push(t)), dismiss: vi.fn() } };
};
const click = (o: Partial<ToastClick> = {}) => ({ metaKey: false, ctrlKey: false, shiftKey: false, button: 0, preventDefault: vi.fn(), ...o });
const TASK = { ref: 81, title: "Register for VAT" };

describe("the toast's words", () => {
  it("say what was added, with the server's notice if any, and Open it to the task's page", () => {
    expect(addedToast(TASK)).toEqual({ message: "Added #81 Register for VAT.", link: { href: "/admin/work/81", label: "Open it" } });
    expect(addedToast({ ...TASK, notice: "What Vizzy wrote is kept beside it." }).message).toBe("Added #81 Register for VAT. What Vizzy wrote is kept beside it.");
    expect(addedToast({ ...TASK, notice: null }).message).toBe("Added #81 Register for VAT.");
  });
});

describe("the add page once a task is added", () => {
  it("raises the toast and goes straight back to the list", () => {
    const { shown, toast } = shellToast();
    const push = vi.fn();
    expect(leaveAfterAdd({ ...TASK, notice: null }, { addToast: true, toast, go: push, backTo: "/admin/work" })).toBe(true);
    expect(shown).toEqual([{ message: "Added #81 Register for VAT.", link: { href: "/admin/work/81", label: "Open it" } }]);
    expect(push.mock.calls).toEqual([["/admin/work"]]);
    // The toast first, so it is up before the page changes under it.
    expect(toast.show.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]!);
  });

  it("goes back to Review after Edit then add, with the server's notice in the toast", () => {
    for (const backTo of ["/admin/approvals#work_suggestion", "/admin/approvals#work_agent"]) {
      const { shown, toast } = shellToast();
      const push = vi.fn();
      expect(leaveAfterAdd({ ref: 12, title: "Check the test accounts", notice: "Kept beside what Vizzy suggested." }, { addToast: true, toast, go: push, backTo })).toBe(true);
      expect(shown[0]?.message).toBe("Added #12 Check the test accounts. Kept beside what Vizzy suggested.");
      expect(shown[0]?.link?.href).toBe("/admin/work/12");
      expect(push.mock.calls).toEqual([[backTo]]);
    }
  });

  it("with the switch off, raises nothing and goes nowhere, so the Added panel shows as before", () => {
    const { toast } = shellToast();
    const push = vi.fn();
    expect(leaveAfterAdd(TASK, { addToast: false, toast, go: push, backTo: "/admin/work" })).toBe(false);
    expect(toast.show).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("outside the shell's toast, does what it did before", () => {
    const push = vi.fn();
    expect(leaveAfterAdd(TASK, { addToast: true, toast: null, go: push, backTo: "/admin/work" })).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("quick add once a task is added", () => {
  const done = (o: { addToast?: boolean; guard?: { leave: () => void; open: (ref: number) => void } | null; onList?: boolean; toast?: ReturnType<typeof shellToast>["toast"] | null } = {}) => {
    const t = shellToast();
    const focus = vi.fn();
    const handled = quickAddDone(TASK, { addToast: o.addToast ?? true, toast: o.toast === undefined ? t.toast : o.toast, guard: o.guard ?? null, onList: () => o.onList ?? true, focus });
    return { handled, shown: t.shown, show: t.toast.show, focus };
  };

  it("raises the toast and puts focus back in the title box for the next one", () => {
    const r = done();
    expect(r.handled).toBe(true);
    expect(r.shown).toEqual([{ message: "Added #81 Register for VAT.", link: { href: "/admin/work/81", label: "Open it" } }]);
    expect(r.focus).toHaveBeenCalledOnce();
  });

  it("with quick edit on, Open it opens the new task in place on the list", () => {
    const guard = { leave: vi.fn(), open: vi.fn() };
    const r = done({ guard });
    const e = click();
    r.shown[0]!.link!.onClick!(e);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(guard.open.mock.calls).toEqual([[81]]);
  });

  it("leaves a Cmd, Ctrl, Shift or middle click to the browser, and so a click once the list has gone", () => {
    const guard = { leave: vi.fn(), open: vi.fn() };
    const r = done({ guard });
    for (const o of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const e = click(o);
      r.shown[0]!.link!.onClick!(e);
      expect(e.preventDefault, JSON.stringify(o)).not.toHaveBeenCalled();
    }
    const gone = done({ guard, onList: false });
    const e = click();
    gone.shown[0]!.link!.onClick!(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(guard.open).not.toHaveBeenCalled();
  });

  it("without quick edit, Open it is a plain link to the task's page", () => {
    const r = done({ guard: null });
    expect(r.shown[0]!.link).toEqual({ href: "/admin/work/81", label: "Open it" });
  });

  it("with the switch off, or outside the shell's toast, raises nothing and moves no focus, so the Added line shows as before", () => {
    const off = done({ addToast: false });
    expect(off.handled).toBe(false);
    expect(off.show).not.toHaveBeenCalled();
    expect(off.focus).not.toHaveBeenCalled();
    const outside = done({ toast: null });
    expect(outside.handled).toBe(false);
    expect(outside.focus).not.toHaveBeenCalled();
  });
});

describe("the forms as they draw", () => {
  const SCREEN: Pick<AddScreen, "nextRef" | "defaultBrandId" | "options" | "multiBrand" | "oneBrand" | "sessionBrand" | "ideaWords"> = {
    nextRef: 81,
    ideaWords: false,
    defaultBrandId: "ten_lumen",
    multiBrand: false,
    oneBrand: true,
    sessionBrand: { id: "ten_lumen", name: "Lumen Notes" },
    options: {
      brands: [{ id: "ten_lumen", name: "Lumen Notes", region: "us", timeZone: "Europe/London", today: "2026-12-01", repos: [], products: [], word: null }],
      wholeBusiness: false,
      ideas: [],
      openTasks: [{ ref: 75, title: "Credits and pricing page", status: "in_progress" }],
      meanings: ["conversions"],
      operator: false,
      loopsRepo: null,
      counting: null,
    },
  };

  it("draw the add page's form the same with the switch on or off, in the shell or not", () => {
    const today = renderToStaticMarkup(createElement(TaskForm, { screen: SCREEN }));
    expect(today).toContain("Add a task");
    expect(renderToStaticMarkup(createElement(TaskForm, { screen: SCREEN, addToast: false }))).toBe(today);
    const on = renderToStaticMarkup(createElement(ToastProvider, null, createElement(TaskForm, { screen: SCREEN, addToast: true })));
    expect(on.slice(0, on.lastIndexOf('<div role="status"'))).toBe(today);
  });

  it("draw quick add's box the same with the switch on or off, with quick edit or not", () => {
    const today = renderToStaticMarkup(createElement(QuickAdd, { open: true }));
    expect(today).toContain('aria-label="Task"');
    expect(renderToStaticMarkup(createElement(QuickAdd, { open: true, addToast: false }))).toBe(today);
    expect(renderToStaticMarkup(createElement(QuickAdd, { open: true, addToast: true }))).toBe(today);
    const guarded = renderToStaticMarkup(createElement(QuickGuardProvider, null, createElement(QuickAdd, { open: true, addToast: true })));
    expect(guarded).toBe(today);
  });
});
