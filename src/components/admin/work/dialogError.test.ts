// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workKeyUrls } from "@/lib/work/keys/screenWords";
import { WORK_KEY_MESSAGES } from "@/lib/work/keys/words";

/** Where a window says a try was refused: under its title and outside the part that scrolls, until it is dismissed. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/keys" }));
vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: vi.fn() }));
const { MakeKeyDialog } = await import("./keys/MakeKeyDialog");
const { ImportDialog } = await import("./ImportDialog");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let answers: Array<{ status: number; body: unknown }>;
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  answers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const a = answers.shift()!;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const alerts = () => [...dialog().querySelectorAll<HTMLElement>('[role="alert"]')];
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (name: string) => {
  await act(async () => {
    const b = button(name)!;
    b.focus();
    b.click();
  });
  await act(async () => new Promise((r) => setTimeout(r, 20)));
};
const type = (box: HTMLInputElement | HTMLTextAreaElement, words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box) as object, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** Whether it stands before the scrolling part, and not in it. */
const aboveTheForm = (el: HTMLElement) => {
  const form = dialog().querySelector(".overflow-y-auto")!;
  return !form.contains(el) && Boolean(el.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING);
};

const refusal = (error: "keys_full_person") => ({ status: 409, body: { error, message: WORK_KEY_MESSAGES[error] } });
const makeKey = () =>
  act(async () =>
    root.render(
      createElement(MakeKeyDialog, {
        open: true,
        onClose: () => {},
        facts: { sees: "This key sees every task in Lumen, as you do.", waits: "Its suggestions wait in Review.", writeBack: true, readOnly: null, expiryDays: [30, 90, 365] as const, defaultExpiryDays: 90 },
        freshUntil: new Date(Date.now() + 60_000).toISOString(),
        urls: workKeyUrls("https://app.lumen.example"),
      }),
    ),
  );

describe("a refusal in Make a key", () => {
  it("shows above the form, and goes when it is dismissed with what was typed still there", async () => {
    await makeKey();
    expect(alerts()).toEqual([]);
    expect(button("Dismiss this message")).toBeUndefined();
    const name = dialog().querySelector<HTMLInputElement>('input[type="text"]')!;
    await type(name, "Laptop");
    answers.push(refusal("keys_full_person"));
    await press("Make the key");
    expect(alerts().map((a) => a.textContent)).toEqual([WORK_KEY_MESSAGES.keys_full_person]);
    expect(aboveTheForm(alerts()[0]!)).toBe(true);

    await press("Dismiss this message");
    expect(alerts()).toEqual([]);
    expect(name.value).toBe("Laptop");
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  it("comes back when the next try is refused too", async () => {
    await makeKey();
    await type(dialog().querySelector<HTMLInputElement>('input[type="text"]')!, "Laptop");
    answers.push(refusal("keys_full_person"), refusal("keys_full_person"));
    await press("Make the key");
    await press("Dismiss this message");
    await press("Make the key");
    expect(alerts()).toHaveLength(1);
  });
});

describe("a refusal in Import tasks", () => {
  it("shows above the rows, and goes when it is dismissed", async () => {
    await act(async () => root.render(createElement(ImportDialog, { start: "paste", brands: [{ id: "ten_lumen", name: "Lumen Notes" }], wholeBusiness: false, onClose: () => {} })));
    await type(dialog().querySelector("textarea")!, "Task\nFix the door");
    answers.push({ status: 400, body: { message: "That file has no Task column." } });
    await press("Preview");
    expect(alerts().map((a) => a.textContent)).toEqual(["That file has no Task column."]);
    expect(aboveTheForm(alerts()[0]!)).toBe(true);
    await press("Dismiss this message");
    expect(alerts()).toEqual([]);
    expect(dialog().querySelector("textarea")!.value).toBe("Task\nFix the door");
  });
});
