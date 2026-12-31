import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The sidebar, the header, Vizzy, How to and more are position: sticky, and stay in place only while
// the window is what scrolls. Anything around them that hides or scrolls what is too wide or too long
// is a scroller of its own, and all of them go away with the page. No test here can see a page scroll,
// so this reads what decides it.
const source = (file: string) => readFileSync(join(process.cwd(), "src", file), "utf8");

/** Each rule of a style sheet, with the @media it is in. */
function rulesOf(file: string) {
  const text = source(file).replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Array<{ media: string; selector: string; says: string }> = [];
  const open: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/[{}]/g)) {
    const before = text.slice(from, m.index).trim();
    from = m.index + 1;
    if (m[0] === "{") open.push(before.split(";").at(-1)!.trim().replace(/\s+/g, " "));
    else {
      const selector = open.pop()!;
      if (!selector.startsWith("@")) rules.push({ media: open.join(" "), selector, says: before });
    }
  }
  return rules;
}
/** Whether a selector is about html, body or the admin's shell themselves, not about something in them. */
const isThePage = (selector: string) =>
  selector.split(/,(?![^(]*\))/).some((one) => {
    let s = one;
    while (/\([^()]*\)/.test(s)) s = s.replace(/\([^()]*\)/g, "");
    return /^(html|body|:root)(?![\w-])|\.yg-shell(?![\w-])/.test(s.trim().split(/[\s>+~]+/).at(-1)!);
  });
/** What the page's own rules say about overflow in a window of 768 pixels or more, in order. */
const overflowOf = (file: string) =>
  rulesOf(file)
    .filter((r) => isThePage(r.selector) && !/max-width|not all/.test(r.media))
    .flatMap((r) => [...r.says.matchAll(/(overflow(?:-[xy])?)\s*:\s*([^;]+)/g)].map(([, name, value]) => `${r.media ? `${r.media} ` : ""}${r.selector}: ${name} ${value!.trim()}`));

describe("nothing around what stays in place is a scroller", () => {
  it("html and body cut off what is too wide without becoming one, with a menu open too", () => {
    const wide = "@media (min-width: 768px)";
    expect(overflowOf("app/globals.css")).toEqual([
      "html, body: overflow-x hidden",
      `${wide} html, body: overflow-x clip`,
      `${wide} html body[data-scroll-locked]: overflow-x clip !important`,
      `${wide} html body[data-scroll-locked]: overflow-y visible !important`,
    ]);
    expect(overflowOf("components/site/site.css")).toEqual(["html:has(.yg), body:has(.yg): overflow-x clip"]);
  });

  it.each(["app/layout.tsx", "app/admin/layout.tsx", "components/admin/nav/AdminThemeRoot.tsx", "components/admin/nav/ShellPageColumn.tsx"])("%s hides and scrolls nothing", (file) => {
    expect(source(file)).not.toMatch(/\boverflow-/);
  });
});

describe("what stays", () => {
  it.each([
    ["the sidebar", "components/admin/nav/SidebarV2.tsx", "sticky top-0 flex h-screen", 1],
    ["the header", "components/admin/nav/AdminHeader.tsx", "sticky top-0 z-20 flex h-12", 1],
    ["Vizzy, in each of its sizes", "components/admin/nav/VizzyPanel.tsx", '"sticky top-0 flex h-screen', 4],
    ["How to", "components/help/HowToDrawer.tsx", "sticky top-0 flex h-screen", 1],
    ["Save changes on an idea's Settings", "components/admin/CampaignSettingsForm.tsx", "sticky bottom-0", 1],
    ["the box on Home's chat", "components/admin/chat/DashboardChat.tsx", "sticky bottom-6", 1],
    // 64px down: the header's 48 and a little room.
    ["the preview on Widget", "components/admin/WidgetBuilder.tsx", "sticky top-16", 1],
    ["the preview on Email style", "components/admin/brand-kit/EmailStyleCard.tsx", "lg:sticky lg:top-16", 1],
    ["and its foot, in a short window", "components/admin/brand-kit/EmailStyleCard.tsx", "lg:h-[clamp(15rem,calc(100vh-17rem),480px)]", 1],
    // As tall as the window at most, scrolling by themselves, or their ends can't be reached.
    ["the list of brands", "components/admin/BrandSwitcher.tsx", "max-h-[calc(100dvh-4.5rem)] w-60 overflow-y-auto", 1],
    ["the list of help pages", "app/help/layout.tsx", "md:sticky md:top-6 md:max-h-[calc(100vh-3rem)] md:self-start md:overflow-y-auto", 1],
    ["the list of developer docs", "app/developers/layout.tsx", "md:sticky md:top-6 md:max-h-[calc(100vh-3rem)] md:self-start md:overflow-y-auto", 1],
  ])("%s", (_what, file, classes, times) => {
    expect(source(file).split(classes)).toHaveLength(times + 1);
  });

  it("what is jumped to stops below the header, and what is in the header doesn't move the page", () => {
    const wide = rulesOf("app/globals.css").filter((r) => r.media === "@media (min-width: 768px)");
    expect(wide.find((r) => r.selector === "html:has(.yg-shell)")?.says).toBe("scroll-padding-top: 3rem;");
    // Seen in Chrome: without the second rule, each button in the header moved the page by half a window.
    expect(wide.find((r) => r.selector === ".yg-shell .sticky.top-0 :not(.overflow-y-auto, .overflow-y-auto *)")?.says).toBe("scroll-margin-top: -3rem;");
  });

  // An element hidden for screen readers is placed against the nearest positioned box. In a list that
  // scrolls by itself and isn't one, it makes the page longer, and the end of the page pushes the sidebar up.
  it.each([
    ["the page editor's panel", "components/admin/sites/SitePageView.tsx", "lg:relative lg:max-h-[80vh] lg:overflow-auto", 1],
    ["a conversation with Vizzy", "components/admin/chat/MessageThread.tsx", '"relative ', 2],
    ["the sidebar's stages", "components/admin/nav/SidebarV2.tsx", "relative ml-auto grid h-4 w-4", 1],
  ])("%s keeps its hidden words inside", (_what, file, classes, times) => {
    expect(source(file).split(classes)).toHaveLength(times + 1);
  });
});
