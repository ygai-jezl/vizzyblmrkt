// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CampaignSettings } from "@/lib/admin/campaignSettings";
import { FORM_LOOK_WORDS, formLookLine } from "@/lib/sites/words";

/**
 * Embed & Design once the idea's page is live (SITES_FORM_FOLLOWS_PAGE_ENABLED): Branding says the
 * embeds take the page's look, hides the colour pickers while they do, and offers own colours,
 * which the live preview and Save branding carry. With no live page nothing here changes.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { WidgetBuilder } = await import("./WidgetBuilder");

const LOOK = { label: "Friendly", button: "#2E7D32" };
let root: Root;
let host: HTMLDivElement;
let puts: Array<Record<string, unknown>>;

function settings(style: Record<string, unknown>): CampaignSettings {
  return { waitlistName: "Fernhill Sensor", removeWidgetHeaders: false, configurationStyleJson: style } as unknown as CampaignSettings;
}

async function mount(style: Record<string, unknown>, formLook?: typeof LOOK) {
  await act(async () => {
    root.render(
      createElement(WidgetBuilder, {
        origin: "https://yougrow.test",
        embedOrigin: "https://yougrow.test",
        tenantId: "ten_A",
        campaigns: [{ id: "camp1", waitlistName: "Fernhill Sensor", settings: settings(style), ...(formLook ? { formLook } : {}) }],
        initialCampaignId: "camp1",
      }),
    );
  });
}
const text = () => host.textContent ?? "";
const preview = () => host.querySelector("iframe")?.getAttribute("src") ?? "";
const ownBox = () => host.querySelector<HTMLInputElement>("[data-yge-form-look] input[type=checkbox]");
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  puts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      puts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Branding once the idea's page is live", () => {
  it("says the embeds take the page's look and hides the colour pickers", async () => {
    await mount({ widgetButtonColor: "#111827" }, LOOK);
    expect(text()).toContain(formLookLine(FORM_LOOK_WORDS.follows, "Friendly"));
    expect(text()).toContain(FORM_LOOK_WORDS.hidden);
    expect(text()).toContain(FORM_LOOK_WORDS.shared);
    expect(text()).not.toContain("Button colour");
    expect(ownBox()?.checked).toBe(false);
    expect(preview()).toContain("own=0");
  });

  it("starts with own colours on for an idea whose colours a person changed", async () => {
    await mount({ widgetButtonColor: "#4937E7" }, LOOK);
    expect(ownBox()?.checked).toBe(true);
    expect(text()).toContain(formLookLine(FORM_LOOK_WORDS.own, "Friendly"));
    expect(text()).toContain("Button colour");
    expect(preview()).toContain("own=1");
  });

  it("shows the pickers once own colours is ticked, and saves the choice with Save branding", async () => {
    await mount({ widgetButtonColor: "#111827" }, LOOK);
    await act(async () => ownBox()!.click());
    expect(text()).toContain("Button colour");
    expect(preview()).toContain("own=1");
    await act(async () => button("Save branding").click());
    expect(puts).toHaveLength(1);
    expect(puts[0]!.configurationStyleJson).toMatchObject({ embedOwnColours: true, widgetButtonColor: "#111827" });
  });
});

describe("Branding across ideas", () => {
  it("names the look only for the idea whose page is live, as the picker moves between them", async () => {
    await act(async () => {
      root.render(
        createElement(WidgetBuilder, {
          origin: "https://yougrow.test",
          embedOrigin: "https://yougrow.test",
          tenantId: "ten_A",
          campaigns: [
            { id: "camp1", waitlistName: "Fernhill Sensor", settings: settings({ widgetButtonColor: "#111827" }) },
            { id: "camp2", waitlistName: "Fernhill Pots", settings: settings({ widgetButtonColor: "#111827" }), formLook: LOOK },
          ],
          initialCampaignId: "camp1",
        }),
      );
    });
    expect(host.querySelector("[data-yge-form-look]")).toBeNull();
    const picker = host.querySelector("select")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      set.call(picker, "camp2");
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(text()).toContain(formLookLine(FORM_LOOK_WORDS.follows, "Friendly"));
    expect(preview()).toContain("/admin-preview/camp2?");
    expect(preview()).toContain("own=0");
  });
});

describe("Branding with no live page", () => {
  it("says nothing about a look, shows the pickers, and saves no choice", async () => {
    await mount({ widgetButtonColor: "#111827" });
    expect(host.querySelector("[data-yge-form-look]")).toBeNull();
    expect(text()).toContain("Button colour");
    expect(preview()).not.toContain("own=");
    const input = [...host.querySelectorAll<HTMLInputElement>("input")].find((i) => i.placeholder === "Join the waitlist")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Count me in");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Save branding").click());
    expect(puts).toHaveLength(1);
    expect(puts[0]!.configurationStyleJson).not.toHaveProperty("embedOwnColours");
  });
});
