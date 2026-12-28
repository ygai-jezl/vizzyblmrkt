// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WholePerson } from "@/lib/audience/wholePerson";
import type { IntroContext } from "@/lib/raise/said/introContext";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import type { RecordField } from "@/lib/types/recordField";
import { IntroPanel } from "../investors/IntroPanel";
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
/** Jo's Intro panel, read while Route in named Sam. */
const INTRO: IntroContext = {
  personId: JO.id,
  firstName: "Jo",
  email: JO.email,
  profile: null,
  fromPaste: false,
  firm: "Teal Ventures",
  routeIn: "Sam Rivera",
  company: null,
  otherCompany: null,
  decks: [],
  deckSent: null,
  deckNow: null,
  setUp: true,
  onBoard: true,
  canMakeDeck: false,
  keep: false,
  history: false,
  complete: false,
  draft: null,
  sent: [],
  followUps: false,
};
/** What Vizzy drafts once Route in names Dee, changed somewhere else. */
const TO_DEE = { subject: "Acme", body: "Hi Dee, would you introduce me to Jo?", privacyLine: null, to: null, profile: null, warm: "Dee Moss", drafted: true };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  router.refresh.mockReset();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const body = path.endsWith("/said/intro") ? TO_DEE : init.body ? { values: { [FIRM.key]: "Northlight Partners" } } : path.endsWith("/fields") ? { lists: { person: { items: [FIRM] }, company: { items: [] } }, team: [] } : { person: JO };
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

const press = (words: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === words)!.click());

/** Opens the page and types a new Firm on it, not saved yet. */
async function typeFirm(intro: ReactNode) {
  await act(async () => root.render(createElement(WholePersonView, { personId: JO.id, canEdit: true, fields: true, intro })));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit Firm"]')!.click());
  const input = [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].find((i) => i.value === "Teal Ventures")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, "Northlight Partners");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function saveFirm(intro: boolean) {
  await typeFirm(intro ? createElement("p", null, "Intro") : null);
  await press("Save");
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

it("keeps what someone is typing in a field when a draft has the Intro panel read again", async () => {
  await typeFirm(createElement(IntroPanel, { initial: INTRO }));
  await press(INTRO_WORDS.draft);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  const typed = [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map((i) => i.value);
  expect(typed).toContain(TO_DEE.body);
  expect(typed).toContain("Northlight Partners");
});
