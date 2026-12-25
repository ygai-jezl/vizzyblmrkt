// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acmeView } from "@/lib/raise/docs/testing/view";
import { STUDIO_WORDS } from "@/lib/raise/docs/words";

// Save and Refresh numbers in the deck studio, when a number has nothing new to show. Acme is made up.
const api = vi.hoisted(() => ({ saveDeck: vi.fn(), refreshNumbers: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), saveDeck: api.saveDeck, refreshNumbers: api.refreshNumbers }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => null }));
const { DeckStudio } = await import("./DeckStudio");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  api.saveDeck.mockReset();
  api.refreshNumbers.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const status = () => [...(host.querySelector('[role="status"]')?.querySelectorAll("p") ?? [])].map((p) => p.textContent);

/** Rename the deck, so there is something to save, and press Save changes. */
async function renameAndSave(name: string) {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${STUDIO_WORDS.deckName}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = [...host.querySelectorAll("button")].find((b) => b.textContent === STUDIO_WORDS.save)!;
  await act(async () => save.click());
}

/** Open More and press Refresh numbers. */
async function refresh() {
  const press = async (text: string) => {
    const b = [...host.querySelectorAll("button")].find((x) => x.textContent === text)!;
    await act(async () => b.click());
  };
  await press(STUDIO_WORDS.more);
  await press(STUDIO_WORDS.refresh);
}

describe("refreshing a deck's numbers", () => {
  const kept = "Stripe couldn't be read, so slide 4 keeps its 12 Nov figure.";
  const answers = (data: object) => api.refreshNumbers.mockResolvedValue({ ok: true, status: 200, data: { doc: acmeView({ version: 4 }), ...data } });
  beforeEach(() => act(() => root.render(createElement(DeckStudio, { initial: acmeView(), vizzy: false, brandHref: "/admin/brand-kit" }))));

  it("says every number is up to date only when none was kept for a reason", async () => {
    answers({ changed: [], warnings: [] });
    await refresh();
    expect(api.refreshNumbers).toHaveBeenCalledTimes(1);
    expect(status()).toEqual([STUDIO_WORDS.upToDate]);
    answers({ changed: [], warnings: [kept] });
    await refresh();
    expect(status()).toEqual([STUDIO_WORDS.nothingNew, kept]);
  });

  it("says the new version, and under it what kept its figure", async () => {
    answers({ changed: [{ slideN: 3, name: "sign-ups", from: "9", to: "12" }], warnings: [kept] });
    await refresh();
    expect(status()).toEqual([STUDIO_WORDS.refreshed(4), kept]);
  });
});

describe("saving a deck", () => {
  it("says the version, and under it why a number just inserted has nothing to show", async () => {
    const why = "ChartMogul gave no net revenue retention for Oct 2026, or fewer than 10 customers were paying a year before, so it's left out.";
    api.saveDeck.mockResolvedValue({ ok: true, status: 200, data: { doc: acmeView({ version: 4, title: "Acme seed" }), saved: true, warnings: [why] } });
    act(() => root.render(createElement(DeckStudio, { initial: acmeView(), vizzy: false, brandHref: "/admin/brand-kit" })));
    await renameAndSave("Acme seed");
    expect(api.saveDeck).toHaveBeenCalledTimes(1);
    expect(status()).toEqual([STUDIO_WORDS.saved(4), why]);
  });

  it("says the version alone when every number has something to show", async () => {
    api.saveDeck.mockResolvedValue({ ok: true, status: 200, data: { doc: acmeView({ version: 4, title: "Acme seed" }), saved: true } });
    act(() => root.render(createElement(DeckStudio, { initial: acmeView(), vizzy: false, brandHref: "/admin/brand-kit" })));
    await renameAndSave("Acme seed");
    expect(status()).toEqual([STUDIO_WORDS.saved(4)]);
  });
});
