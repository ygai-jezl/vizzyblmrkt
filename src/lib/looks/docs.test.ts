import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PageComponentsDocs from "@/app/developers/page-components/page";
import BrandLookHelp from "@/components/help/pages/brand-look";
import WaitlistOnAnyPageHelp from "@/components/help/pages/waitlist-on-any-page";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { isHelpPageShown, helpPage } from "@/lib/help/pages";
import { helpFor } from "@/lib/help/places";
import { PAGE_LOOK_WORDS } from "./words";

// The words around the brand's look (SITES_LOOKS_ENABLED): the help page, the waitlist page's line and the developer docs.
const md = (tree: ReactNode) => docToMarkdown(tree, "https://app.example.com");

beforeEach(() => {
  vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_LOOKS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the look's help and developer docs", () => {
  it("show the help page only with the switch on, and How to on Brand › Look opens it", () => {
    const page = helpPage("brand-look")!;
    expect(isHelpPageShown(page)).toBe(true);
    expect(helpFor("/admin/brand-kit/look")).toBe("/help/brand-look");
    vi.stubEnv("SITES_LOOKS_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("name all six looks in house style", () => {
    const text = md(BrandLookHelp({ ideaWords: false }));
    for (const l of Object.values(PAGE_LOOK_WORDS)) expect(text).toContain(`**${l.label}**: ${l.line}`);
    for (const line of text.split("\n")) expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(text)).toEqual([]);
  });

  it("document the two links and every variable only while the switch is on", () => {
    const on = md(PageComponentsDocs());
    expect(on).toContain("## Use the brand's look");
    expect(on).toContain("/looks/{brand id}/look.css");
    for (const v of ["--yg-ground", "--yg-ink", "--yg-link", "--yg-band-ink", "--yg-hairline", "--yg-button-radius", "--yg-heading-case"]) expect(on).toContain(v);
    for (const line of on.split("\n")) expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(on)).toEqual([]);
    expect(md(WaitlistOnAnyPageHelp({ ideaWords: false }))).toContain("the button takes its colours and corners");

    vi.stubEnv("SITES_LOOKS_ENABLED", "false");
    const off = md(PageComponentsDocs());
    expect(off).not.toContain("Use the brand's look");
    expect(off).not.toContain("/looks/");
    expect(md(WaitlistOnAnyPageHelp({ ideaWords: false }))).not.toContain("Brand › Look");
  });
});
