// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CampaignSettings } from "@/lib/admin/campaignSettings";
import { FORM_CODE_WORDS, formCodeLine } from "@/lib/sites/words";

/**
 * The tidier Page & widget tab (SITES_FORM_FOLLOWS_PAGE_ENABLED): on an idea's own tab the builder
 * drops the Campaign picker, drops Hosted once the idea's page shows at its address, and puts the
 * code to copy first, with where to paste it. Without it, the builder is as before.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { WidgetBuilder } = await import("./WidgetBuilder");

const LOOK = { label: "Friendly", button: "#2E7D32" };
let root: Root;
let host: HTMLDivElement;

function settings(style: Record<string, unknown>): CampaignSettings {
  return { waitlistName: "Fernhill Sensor", removeWidgetHeaders: false, configurationStyleJson: style } as unknown as CampaignSettings;
}

async function mount(opts: { tidy?: boolean; formLook?: typeof LOOK; style?: Record<string, unknown> } = {}) {
  await act(async () => {
    root.render(
      createElement(WidgetBuilder, {
        origin: "https://yougrow.test",
        embedOrigin: "https://yougrow.test",
        tenantId: "ten_A",
        campaigns: [{ id: "camp1", waitlistName: "Fernhill Sensor", settings: settings(opts.style ?? { widgetButtonColor: "#111827" }), ...(opts.formLook ? { formLook: opts.formLook } : {}) }],
        initialCampaignId: "camp1",
        ...(opts.tidy ? { tidy: true } : {}),
      }),
    );
  });
}
const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent ?? "");
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
const headings = () => [...host.querySelectorAll("h2")].map((h) => h.textContent ?? "");
const click = async (label: string) => act(async () => button(label).click());

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the tidier tab", () => {
  it("has no Campaign picker for the idea's one form", async () => {
    await mount({ tidy: true });
    expect(host.querySelector("select")).toBeNull();
    expect(text()).not.toContain("Campaign");
  });

  it("puts the code to copy first, before Branding and the preview, with where to paste it", async () => {
    await mount({ tidy: true });
    expect(headings().slice(0, 3)).toEqual([FORM_CODE_WORDS.code, "Branding", "Live preview"]);
    expect(buttons()).toContain(FORM_CODE_WORDS.copy);
    expect(text()).toContain(formCodeLine(FORM_CODE_WORDS.paste, "Full"));
    expect(text()).not.toContain(FORM_CODE_WORDS.look);
    expect(host.querySelector("[data-yge-form-code] code")?.textContent).toContain("<!-- Waitlist form -->");
  });

  it("names the form shown and says it takes the page's look while it does", async () => {
    await mount({ tidy: true, formLook: LOOK });
    await click("Mini");
    expect(text()).toContain(`${formCodeLine(FORM_CODE_WORDS.paste, "Mini")} ${FORM_CODE_WORDS.look}`);
    await click("Check status");
    expect(text()).toContain(FORM_CODE_WORDS.pasteCheck);
    await click("Post sign-up");
    expect(text()).toContain("The code to copy stays the sign-up form.");
    expect(text()).not.toContain("snippet below");
  });

  it.each([true, undefined])("says how referral links work under a sign-up form's code, and never under Check your status, which has no form (tidy: %s)", async (tidy) => {
    await mount({ tidy });
    if (!tidy) await click("Full");
    expect(text()).toContain("Waitlist URL in Settings to the page with this form, and referral links work by themselves");
    expect(text()).toContain("data-vizzybl-ref");
    await click("Check status");
    expect(text()).not.toContain("referral links work");
    expect(text()).not.toContain("data-vizzybl-ref");
  });

  it("drops Hosted once the idea's page shows at its address, and keeps it before", async () => {
    await mount({ tidy: true, formLook: LOOK });
    expect(buttons()).not.toContain("Hosted");
    await mount({ tidy: true });
    expect(buttons()).toContain("Hosted");
    await click("Hosted");
    expect(headings()[0]).toBe("Hosted page");
  });
});

describe("the builder without the tidier tab", () => {
  it("keeps the picker, Hosted and the snippet at the bottom, as before", async () => {
    await mount({ formLook: LOOK });
    expect(host.querySelector("select")).not.toBeNull();
    expect(buttons()).toContain("Hosted");
    expect(headings()).toEqual(["Branding", "Live preview", "Embed snippet"]);
    expect(buttons()).toContain("Copy");
    expect(host.querySelector("[data-yge-form-code]")).toBeNull();
  });
});
