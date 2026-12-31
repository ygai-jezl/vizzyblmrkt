// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignSettingsSchema, defaultCampaignSettings, toCampaignSettings, type CampaignSettings } from "@/lib/admin/campaignSettings";
import type { EmailSenderConfig } from "@/lib/types/tenant";

// A pick is marked as a person's where they make it, in the form (Work task 87): without the mark,
// a real pick of developers would be taken for the old default and dropped on the way in.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { CampaignSettingsForm } = await import("./CampaignSettingsForm");
const { WidgetBuilder } = await import("./WidgetBuilder");

const REST = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, defaultLocale: "en", supportedLocales: ["en"] };
const DEVELOPERS = { targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };
const PICKED = { ...DEVELOPERS, chosen: ["audience", "tone"] };

let root: Root;
let host: HTMLDivElement;
let sent: CampaignSettings["strategy"][] = [];

const settings = (strategy: object) => toCampaignSettings({ ...defaultCampaignSettings(), waitlistName: "Dog biscuits", strategy } as never);
const show = (screen: ReactElement) => act(async () => root.render(screen));
const button = (words: RegExp) => [...host.querySelectorAll("button")].find((b) => words.test(b.textContent ?? ""))!;
const list = (label: string) => [...host.querySelectorAll("label")].find((l) => l.textContent === label)!.parentElement!.querySelector("select")!;
/** Set a field as a person does, so React hears it. */
const type = (el: HTMLSelectElement | HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
/** Press Save changes, and give back the two picks and the mark as they were sent. */
async function save() {
  await act(async () => void host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const { targetAudience, brandTone, chosen } = sent.at(-1)!;
  return { targetAudience, brandTone, chosen };
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  sent = [];
  // The route's own rules, so the form gets back what would be stored.
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as CampaignSettings;
    sent.push(body.strategy);
    return Response.json({ ok: true, settings: CampaignSettingsSchema.parse(body) });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("who an idea is for and its tone, picked in the form", () => {
  it("marks a pick, keeps it through later saves, and clears it with the first choice", async () => {
    await show(createElement(CampaignSettingsForm, { campaignId: "biscuits", initial: settings({ ...REST, ...DEVELOPERS }), senderConfig: {} as EmailSenderConfig, ownWords: { audience: null, unread: false, mapOn: true, voice: true } }));
    expect([list("Who it's for").value, list("Tone").value]).toEqual(["", ""]);
    expect(await save()).toEqual({});
    await type(list("Who it's for"), DEVELOPERS.targetAudience);
    expect(await save()).toEqual({ targetAudience: DEVELOPERS.targetAudience, chosen: ["audience"] });
    await type(list("Tone"), DEVELOPERS.brandTone);
    expect(await save()).toEqual(PICKED);
    await type(list("Campaign goal"), "EVENT_REGISTRATION");
    await type(list("Content language"), "fr");
    expect(await save()).toEqual(PICKED);
    await type(list("Who it's for"), "");
    expect(await save()).toEqual({ brandTone: DEVELOPERS.brandTone, chosen: ["tone"] });
    await type(list("Tone"), "");
    expect(await save()).toEqual({});
  });

  it("leaves the list and Target count to the idea's Overview when its lines are there, and keeps what was stored", async () => {
    await show(createElement(CampaignSettingsForm, { campaignId: "biscuits", initial: settings({ ...REST, targetCount: 250, ...PICKED }), senderConfig: {} as EmailSenderConfig, ownWords: { audience: null, unread: false, mapOn: true, voice: true }, saysOnOverview: true }));
    const labels = [...host.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).not.toContain("Who it's for");
    expect(labels).not.toContain("Target count");
    expect(host.textContent).toContain("are on this idea's Overview now. The target count here was 250.");
    expect(host.querySelector('a[href="/admin/launches/biscuits"]')).not.toBeNull();
    expect(await save()).toEqual(PICKED);
    expect(sent.at(-1)!.targetCount).toBe(250);
  });

  it("keeps a pick of developers when the page and widget are saved", async () => {
    const campaigns = [{ id: "biscuits", waitlistName: "Dog biscuits", settings: settings({ ...REST, ...PICKED }) }];
    await show(createElement(WidgetBuilder, { origin: "https://yougrow.test", embedOrigin: "https://yougrow.test", tenantId: "ten_A", campaigns, initialCampaignId: "biscuits" }));
    await type(host.querySelector<HTMLInputElement>('input[type="color"], input[type="text"]')!, "#123456");
    await act(async () => button(/^Save/).click());
    expect(sent.at(-1)).toMatchObject(PICKED);
  });
});
