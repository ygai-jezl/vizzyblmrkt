// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WholePerson } from "@/lib/audience/wholePerson";
import type { RecordField } from "@/lib/types/recordField";
import { WholePersonView } from "./WholePersonView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const AT = "2026-12-20T10:00:00.000Z";
const FIRM: RecordField = { key: "fld_firm00000001", label: "Firm", type: "text", object: "person", createdAt: AT, createdBy: null };
const JO: WholePerson = {
  id: "ct_jo",
  name: "Jo Example",
  email: "jo@example.com",
  phone: null,
  linkedin: null,
  reach: "no",
  blocked: null,
  optedOutOf: [],
  firstSeenAt: AT,
  activeAt: null,
  launches: [],
  products: [],
  launchEmails: [],
  fields: { values: { [FIRM.key]: "Teal Ventures" }, readOnly: [], voiceChats: [] },
  added: null,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  router.refresh.mockReset();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const body = init.body ? { values: { [FIRM.key]: "Northlight Partners" } } : path.endsWith("/fields") ? { lists: { person: { items: [FIRM] }, company: { items: [] } }, team: [] } : { person: JO };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Opens the page and saves a new Firm on it. */
async function saveFirm(intro: boolean) {
  await act(async () => root.render(createElement(WholePersonView, { personId: JO.id, canEdit: true, fields: true, intro: intro ? createElement("p", null, "Intro") : null })));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit Firm"]')!.click());
  const input = [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].find((i) => i.value === "Teal Ventures")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, "Northlight Partners");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
  expect(host.textContent).toContain("Northlight Partners");
}

it("has the server read the Intro panel again once a field is saved, and only where there is one", async () => {
  await saveFirm(true);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  root = createRoot(host);
  await saveFirm(false);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
