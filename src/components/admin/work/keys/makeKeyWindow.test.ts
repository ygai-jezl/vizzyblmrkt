// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { KeysScreen } from "@/lib/work/keys/screen";
import { workKeyUrls } from "@/lib/work/keys/screenWords";

// The window Make a key opens, on a copy people reach and on one that runs only on this computer.
// A made up bakery's brand.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }) }));
vi.mock("firebase/auth", () => ({ signOut: () => {} }));
vi.mock("@/lib/auth/firebaseClient", () => ({ getClientAuth: () => null }));
const { KeysPage } = await import("./KeysPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const screen = (origin: string): KeysScreen => ({
  page: {
    name: "Fernhill",
    brand: { id: "ten_fernhill", name: "Fernhill Bakery" },
    intro: "Keys for your agents.",
    everyone: null,
    sees: "It sees every task you see.",
    waits: "Its suggestions wait in Review.",
    writeBack: true,
    readOnly: null,
    expiryDays: [30, 90, 365],
    defaultExpiryDays: 90,
    learnsRules: false,
    sites: true,
    base44: true,
    lovable: true,
    moreEditors: false,
  },
  view: "brand",
  yours: [],
  everyone: null,
  apps: null,
  everyoneApps: null,
  signInAt: [],
  freshUntil: new Date(Date.now() + 5 * 60_000).toISOString(),
  urls: workKeyUrls(origin),
  can: [],
  never: [],
});

/** Everything the window says for a copy at this address. */
async function windowAt(origin: string): Promise<string> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(KeysPage, { screen: screen(origin), openMake: true })));
  const said = document.querySelector('[role="dialog"]')!.textContent!;
  act(() => root.unmount());
  host.remove();
  return said;
}

it("offers a key for Lovable only where Lovable can reach YouGrow, and Base44's as before", async () => {
  const reached = await windowAt("https://app.fernhill.example");
  expect(reached).toContain("Base44");
  expect(reached).toContain("Lovable");
  const local = await windowAt("http://localhost:3002");
  expect(local).toContain("Base44");
  expect(local).not.toContain("Lovable");
});
