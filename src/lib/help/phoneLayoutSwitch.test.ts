import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * The admin portal on a phone (PHONE_LAYOUT_ENABLED) on Get set up: where the menu, Vizzy and How to
 * are, by the names their buttons have. A server switch, so the How to drawer knows it from the shell
 * it is drawn in, and the page reads it itself on the server. Each case loads the modules afresh.
 */
async function load(on: boolean, navV2 = true) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", navV2 ? "true" : "");
  vi.stubEnv("PHONE_LAYOUT_ENABLED", on ? "true" : "");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/nav/phoneWords")]);
  const page = (props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(bodies.HELP_BODIES[""] as never, props));
  return { ...drawer, ...words, page };
}
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("the phone layout's switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("goes from the layout to the shell and the page's margins, and the drawer says what the shell is", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).phoneLayout).toBe(false);
    expect(drawerBodyProps(null, true).phoneLayout).toBe(true);
    const layout = read("src/app/admin/layout.tsx");
    for (const wired of ["const phone = isPhoneLayoutEnabled();", "<AdminThemeRoot initial={theme} phone={phone}>", '${phone ? " max-md:px-4 max-md:py-4" : ""}']) expect(layout).toContain(wired);
    // The canvases go to the page's edges: they take back the same 16px.
    expect(read("src/components/admin/nav/PhoneShell.tsx")).toContain('PHONE_EDGE_TO_EDGE = "max-md:-mx-4 max-md:-my-4"');
    for (const canvas of ["PageCanvas", "LooksCanvas"]) expect(read(`src/components/admin/sites/${canvas}.tsx`)).toContain('${phone ? ` ${PHONE_EDGE_TO_EDGE}` : ""}');
    expect(read("src/components/help/HowToDrawer.tsx")).toContain("drawerBodyProps(shell, phone !== null)");
  });

  it("holds the header in place and makes text boxes bigger only on a phone, and only while it is on", () => {
    const css = read("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const [, phone = ""] = css.match(/@media not all and \(min-width: 768px\) \{ ((?:[^{}]+\{[^{}]*\} ?)+)\}/) ?? [];
    const ON = ".yg-shell[data-phone]";
    // hidden would make body a scroll container, where nothing sticky stays, and so would an open dialog.
    expect(phone).toContain(`html:has(${ON}), body:has(${ON}) { overflow-x: clip; }`);
    expect(phone).toContain(`html body[data-scroll-locked]:has(${ON}) { overflow-x: clip !important; overflow-y: visible !important; }`);
    // The header is 48px, and what is in it isn't hidden by it.
    expect(phone).toContain(`html:has(${ON}) { scroll-padding-top: 3.5rem; }`);
    expect(phone).toContain(`${ON} header.sticky * { scroll-margin-top: -3.5rem; }`);
    // In dialogs outside the shell too. A title that is bigger already stays as it is, but not one
    // with a small class beside the big one (a journey's name, a task's): the small one wins.
    expect(phone).toContain(`body:has(${ON}) :is(input, select, textarea):not(:is(.text-lg, .text-xl, .text-2xl, .text-3xl):not(.text-xs, .text-sm)) { font-size: 16px; }`);
    expect(css.split("data-phone").length).toBe(phone.split("data-phone").length);
  });

  it("rows that ran off a phone's side wrap or give way, with the switch off too", () => {
    for (const [file, classes] of [
      ["LaunchChecklist", '"flex min-w-0 flex-1 flex-wrap items-center'],
      ["CampaignSettingsForm", '"w-full min-w-0 flex-1 rounded-md'],
      ["settings/HistoryView", "flex-1 space-y-0.5 max-md:basis-56"],
      ["workspace/create/CreateWizard", '"flex flex-wrap items-center gap-2 border-b'],
    ]) expect(read(`src/components/admin/${file}.tsx`), file).toContain(classes!);
  });

  it("Get set up says where everything is, in the buttons' own words, only while it is on", async () => {
    const { page, PHONE_WORDS: W } = await load(false);
    const on = page({ phoneLayout: true });
    expect(on).toContain('id="phone"');
    for (const word of [W.menu, W.vizzy]) expect(on).toContain(`<strong>${word}</strong>`);
    const text = on.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
    expect([...dashesIn(text), ...aiTellsIn(text), ...Object.values(W).flatMap((w) => [...dashesIn(w), ...aiTellsIn(w)])]).toEqual([]);
    expect(page({ phoneLayout: false })).not.toContain('id="phone"');
    expect(page()).not.toContain('id="phone"');
  });

  it("on the server the page reads the switch itself, which needs the new sidebar", async () => {
    expect((await load(true)).page()).toContain('id="phone"');
    expect((await load(true, false)).page()).not.toContain('id="phone"');
  });
});
