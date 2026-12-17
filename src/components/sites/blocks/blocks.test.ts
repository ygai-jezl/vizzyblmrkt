import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getWidgetMessages } from "@/lib/i18n/messages";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, TEXT_CONTRAST } from "@/lib/looks/tokens";
import { contrastBetween } from "@/lib/raise/docs/theme";
import { PAGE_WEIGHT_BUDGET, textPairs } from "@/lib/sites/blocks/layouts";
import { BLOCK_LIMITS, PageDraftSchema, type PageDraft } from "@/lib/sites/blocks/schema";
import { SignupForm } from "@/components/waitlist/SignupForm";
import { BlockPage, type BlockPageProps } from "./BlockPage";

// Every block in every look, for every test kit: each text colour readable on its ground, one main
// heading, a label on every field, alt text on the logo, the language set, every link named, and
// the page under its weight budget.

const t = (key: string, vars?: Record<string, string | number>) => {
  const words: Record<string, string> = {
    "page.proof.label": "What people say",
    "page.faq.heading": "Questions",
    "page.footer.contact": "Contact",
    "page.footer.report": "Report this page",
    "page.footer.madeWith": "Made with YouGrow",
  };
  return (words[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));
};

function fullDraft(look: string, over: Partial<Record<string, unknown>> = {}): PageDraft {
  return PageDraftSchema.parse({
    look,
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "Fernhill Sensor", heading: "Plants that tell you when they're thirsty", lede: "A small sensor for each pot.", button: "Save my place" },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "We'll tell you when it's ready." },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      {
        id: "proof",
        kind: "proof",
        hidden: false,
        quotes: Array.from({ length: BLOCK_LIMITS.quotes }, (_, i) => ({ quote: "x".repeat(BLOCK_LIMITS.quote), name: `Grower ${i}`, from: "Leeds" })),
      },
      {
        id: "faq",
        kind: "faq",
        hidden: false,
        items: Array.from({ length: BLOCK_LIMITS.questions }, (_, i) => ({ question: `Question ${i}`.padEnd(BLOCK_LIMITS.question, "?"), answer: "a".repeat(BLOCK_LIMITS.answer) })),
      },
      { id: "footer", kind: "footer", line: "Fernhill Plants", contact: "hello@fernhill.example" },
    ],
    ...over,
  });
}

const form = createElement(SignupForm, {
  campaignId: "sensor",
  requiredContactDetail: "EMAIL",
  usesFirstnameLastname: true,
  questions: [
    { question_value: "How many plants?", optional: false, answer_value: ["1 to 5", "6 or more"] },
    { question_value: "Anything else?", optional: true, answer_value: null },
  ],
  buttonColor: "#000000",
  successMessage: "You're on the list",
  joinButtonLabel: "Join the waitlist",
  messages: getWidgetMessages("en"),
  locale: "en",
});

function draw(draft: PageDraft, kit = KITS[0]![1], over: Partial<BlockPageProps> = {}): string {
  const tokens = { ...pageTokens(kit, draft.look)!, logoUrl: "/api/brand-logo/ten_fern/logo.png" };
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
      footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: "/report?idea=sensor", madeWithHref: null },
      ...over,
    }),
  );
}

describe("every look reads, in every kit", () => {
  for (const [name, kit] of KITS) {
    for (const key of PAGE_LOOK_KEYS) {
      it(`${key} for ${name}`, () => {
        for (const p of textPairs(pageTokens(kit, key)!)) {
          expect(contrastBetween(p.ink, p.ground), `${p.what}: ${p.ink} on ${p.ground}`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
        }
      });
    }
  }
});

describe("the drawn page, in every look", () => {
  for (const key of PAGE_LOOK_KEYS) {
    const html = draw(fullDraft(key));

    it(`${key}: has one main heading, the Hero's`, () => {
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      expect(html).toMatch(/<h1[^>]*>Plants that tell you when they&#x27;re thirsty<\/h1>/);
    });

    it(`${key}: labels every field`, () => {
      const fields = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map((m) => m[0]);
      expect(fields.length).toBeGreaterThan(0);
      for (const field of fields) {
        const id = /\bid="([^"]+)"/.exec(field)?.[1];
        const named = /\baria-label="[^"]+"/.test(field) || (id !== undefined && html.includes(`for="${id}"`));
        expect(named, field).toBe(true);
      }
    });

    it(`${key}: gives the logo its alt text, sets the language and names every link`, () => {
      expect(html).toMatch(/<img[^>]*alt="Fernhill Plants"/);
      expect(html).toMatch(/^<div class="ygp" data-look="[a-z]+" lang="en" dir="ltr">/);
      for (const m of html.matchAll(/<a\b[^>]*>(.*?)<\/a>/g)) expect(m[1]!.replace(/<[^>]+>/g, "").trim(), m[0]).not.toBe("");
    });

    it(`${key}: stays under the weight budget with every field full`, () => {
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(PAGE_WEIGHT_BUDGET);
    });
  }
});

describe("blocks that show", () => {
  it("draws no Count, Proof or FAQ when they are hidden or empty", () => {
    const d = fullDraft("clean");
    const hidden = { ...d, blocks: d.blocks.map((b) => ("hidden" in b ? { ...b, hidden: true } : b)) } as PageDraft;
    const html = draw(hidden);
    expect(html).not.toContain('class="ygp-count"');
    expect(html).not.toContain('class="ygp-proof"');
    expect(html).not.toContain('class="ygp-faq"');
  });

  it("draws no count when the idea hides it or no one has joined", () => {
    expect(draw(fullDraft("clean"), undefined, { count: null })).not.toContain('class="ygp-count"');
    expect(draw(fullDraft("clean"))).toContain("Join 1,204 others");
  });

  it("draws the words as text, never as markup", () => {
    const d = fullDraft("clean");
    const html = draw({ ...d, blocks: d.blocks.map((b) => (b.kind === "hero" ? { ...b, heading: "<script>alert(1)</script>" } : b)) } as PageDraft);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("blocks in the page's order", () => {
  /** The draft with its blocks in this order of ids (any left out are taken off). */
  const ordered = (d: PageDraft, ...ids: string[]): PageDraft => ({ ...d, blocks: ids.map((id) => d.blocks.find((b) => b.id === id)!) });
  /** Where each block's markup starts, in the order drawn. */
  const drawnOrder = (html: string) => [...html.matchAll(/class="ygp-(hero|waitlist|count|proof|faq|footer)"/g)].map((m) => m[1]);

  it("draws the blocks in the draft's order, the footer last", () => {
    const d = fullDraft("clean");
    expect(drawnOrder(draw(d))).toEqual(["hero", "waitlist", "count", "proof", "faq", "footer"]);
    expect(drawnOrder(draw(ordered(d, "hero", "faq", "count", "waitlist", "proof", "footer")))).toEqual(["hero", "faq", "count", "waitlist", "proof", "footer"]);
    expect(drawnOrder(draw(ordered(d, "hero", "proof", "waitlist", "footer")))).toEqual(["hero", "proof", "waitlist", "footer"]);
  });

  it("keeps the footer outside the main part of the page", () => {
    const html = draw(ordered(fullDraft("clean"), "hero", "faq", "waitlist", "footer"));
    expect(html.indexOf("</main>")).toBeLessThan(html.indexOf('class="ygp-footer"'));
  });

  it("sets the Hero and the Waitlist together only when the Waitlist comes straight after the Hero", () => {
    const d = fullDraft("showcase");
    const together = draw(d);
    expect(together).toMatch(/<div class="ygp-top"><section class="ygp-hero"[\s\S]*?<\/section><section id="join" class="ygp-waitlist"/);
    const apart = draw(ordered(d, "hero", "count", "waitlist", "proof", "faq", "footer"));
    expect(apart).not.toContain('class="ygp-top"');
    expect(drawnOrder(apart)).toEqual(["hero", "count", "waitlist", "proof", "faq", "footer"]);
    const waitlistFirst = draw(ordered(d, "hero", "faq", "proof", "count", "waitlist", "footer"));
    expect(waitlistFirst).not.toContain('class="ygp-top"');
  });

  it("sets them together when the only block between them isn't drawn", () => {
    const d = fullDraft("showcase");
    const between = ordered(d, "hero", "count", "waitlist", "proof", "faq", "footer");
    expect(draw(between, undefined, { count: null })).toContain('class="ygp-top"');
    const hidden = { ...between, blocks: between.blocks.map((b) => (b.kind === "count" ? { ...b, hidden: true } : b)) } as PageDraft;
    expect(draw(hidden)).toContain('class="ygp-top"');
  });

  it("keeps one main heading, the Hero's, in any order", () => {
    const html = draw(ordered(fullDraft("paper"), "hero", "faq", "proof", "waitlist", "count", "footer"));
    expect(html.match(/<h1\b/g)).toHaveLength(1);
  });
});

describe("the footer", () => {
  it("carries the privacy link, Report this page and the brand's contact", () => {
    const html = draw(fullDraft("clean"));
    expect(html).toContain('href="https://fernhill.example/privacy"');
    expect(html).toContain('href="/report?idea=sensor"');
    expect(html).toContain('href="mailto:hello@fernhill.example"');
  });

  it("shows Made with YouGrow only when asked to (the Free plan)", () => {
    expect(draw(fullDraft("clean"))).not.toContain("Made with YouGrow");
    expect(draw(fullDraft("clean"), undefined, { footer: { privacyUrl: null, privacyLabel: "Privacy policy", reportHref: null, madeWithHref: "https://app.yougrow.test/" } })).toContain('<a href="https://app.yougrow.test/">Made with YouGrow</a>');
  });
});
