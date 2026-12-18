// @vitest-environment jsdom
import axe from "axe-core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { getWidgetMessages } from "@/lib/i18n/messages";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens } from "@/lib/looks/tokens";
import { BLOCK_KINDS, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { FULL_PAGE_PICTURES, fullPage } from "@/lib/sites/blocks/testing/fullPage";
import { SignupForm } from "@/components/waitlist/SignupForm";
import { StatusCheck } from "@/components/waitlist/StatusCheck";
import { BlockPage } from "./BlockPage";

// axe over every block in every look, each on its own and as the whole page, with every field
// full: the page's form, the status check and ten leaderboard rows as visitors get them. Colour
// contrast is off here, as jsdom lays nothing out: the token tests hold every text colour to its
// ground. A known bad block must fail, so a check that finds nothing can't pass unseen.

const RUN: axe.RunOptions = {
  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
  rules: { "color-contrast": { enabled: false } },
  resultTypes: ["violations"],
};

const messages = getWidgetMessages("en");
const t = (key: string) =>
  ({ "page.proof.label": "What people say", "page.faq.heading": "Questions", "page.footer.contact": "Contact", "page.footer.report": "Report this page", "page.footer.madeWith": "Made with YouGrow" })[key] ?? key;
const form = createElement(SignupForm, {
  campaignId: "sensor",
  requiredContactDetail: "EMAIL",
  usesFirstnameLastname: true,
  questions: [{ question_value: "How many plants?", optional: false, answer_value: ["1 to 5", "6 or more"] }],
  buttonColor: "#000000",
  successMessage: "You're on the list",
  joinButtonLabel: "Join the waitlist",
  messages,
  locale: "en",
});
const status = {
  link: createElement(StatusCheck, { campaignId: "sensor", buttonColor: "#000000", messages, locale: "en" }),
  open: createElement(StatusCheck, { campaignId: "sensor", buttonColor: "#000000", messages, locale: "en", defaultOpen: true, bare: true }),
};
const rows = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, name: "Someone S.", referrals: `${20 - i} referrals` }));

/** The page drawn, each block in a frame that names its kind, as the editor frames them. */
function draw(draft: PageDraft): string {
  const tokens = { ...pageTokens(KITS[0]![1], draft.look)!, logoUrl: "/api/brand-logo/ten_fern/logo.png" };
  return renderToStaticMarkup(
    createElement(BlockPage, {
      draft,
      tokens,
      locale: "en",
      dir: "ltr",
      brandName: "Fernhill Plants",
      t,
      count: "1,204",
      notes: [],
      form,
      status,
      leaderboard: rows,
      pictures: FULL_PAGE_PICTURES,
      footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: "https://yougrow.example/report", madeWithHref: "https://yougrow.example" },
      frame: (block: Block, node: ReactNode) => createElement("div", { "data-a11y": block.kind }, node),
    }),
  );
}

function mount(html: string) {
  document.documentElement.lang = "en";
  document.title = "Fernhill Sensor";
  document.body.innerHTML = html;
}

/** What axe finds, one line each: the rule and where. */
async function problems(context: axe.ElementContext): Promise<string[]> {
  const result = await axe.run(context, RUN);
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("axe", () => {
  it("finds a known bad block: an image with no description", async () => {
    mount('<main><section><h1>A page</h1><img src="/plant.png"></section></main>');
    expect((await problems(document)).some((p) => p.startsWith("image-alt"))).toBe(true);
    // In a block of a full page, the block's own check finds it, and its neighbour's doesn't.
    mount(draw(fullPage("clean")));
    document.querySelector('[data-a11y="benefits"] section')!.insertAdjacentHTML("beforeend", '<img src="/plant.png">');
    expect((await problems(document.querySelector('[data-a11y="benefits"]')!)).some((p) => p.startsWith("image-alt"))).toBe(true);
    expect(await problems(document.querySelector('[data-a11y="problem"]')!)).toEqual([]);
  });

  let pairs = 0;
  for (const look of PAGE_LOOK_KEYS) {
    it(`${look}: every block on its own, and the whole page, with every field full`, async () => {
      mount(draw(fullPage(look)));
      for (const kind of BLOCK_KINDS) {
        const block = document.querySelector(`[data-a11y="${kind}"]`);
        expect(block, `${look} ${kind} is drawn`).not.toBeNull();
        expect(await problems(block!), `${look} ${kind}`).toEqual([]);
        pairs++;
      }
      expect(await problems(document), `${look} page`).toEqual([]);
    }, 60_000);
  }

  it("checked every block in every look", () => {
    expect(pairs).toBe(BLOCK_KINDS.length * PAGE_LOOK_KEYS.length);
    expect(pairs).toBe(72);
  });
});
