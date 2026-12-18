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
import { fullPage } from "@/lib/sites/blocks/testing/fullPage";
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

    it(`${key}: stays under the weight budget with every block, every field full, in every kit`, () => {
      // Ten leaderboard rows, as a page shows a typical leaderboard; the form and the status check as visitors get them.
      const rows = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, name: "Someone S.", referrals: `${20 - i} referrals` }));
      const status = { link: null, open: createElement("form", null, createElement("input", { type: "email", "aria-label": "Email" })) };
      for (const [name, kit] of KITS) {
        const full = draw(fullPage(key), kit, { leaderboard: rows, status });
        expect(Buffer.byteLength(full, "utf8"), name).toBeLessThan(PAGE_WEIGHT_BUDGET);
        expect(full.match(/<h1\b/g), name).toHaveLength(1);
      }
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

describe("Problem, How it works and Benefits", () => {
  const steps = (n: number, title = (i: number) => `Step ${i}`.padEnd(BLOCK_LIMITS.stepTitle, "s")) => Array.from({ length: n }, (_, i) => ({ title: title(i), line: "l".repeat(BLOCK_LIMITS.stepLine) }));
  const items = (n: number, title = (i: number) => `Benefit ${i}`.padEnd(BLOCK_LIMITS.benefitTitle, "b")) => Array.from({ length: n }, (_, i) => ({ title: title(i), line: "l".repeat(BLOCK_LIMITS.benefitLine) }));
  const NEW = [
    { id: "problem", kind: "problem", hidden: false, heading: "p".repeat(BLOCK_LIMITS.sectionHeading), body: "b".repeat(BLOCK_LIMITS.paragraph) },
    { id: "how_it_works", kind: "how_it_works", hidden: false, heading: "How it works", steps: steps(BLOCK_LIMITS.steps) },
    { id: "benefits", kind: "benefits", hidden: false, heading: "What you get", items: items(BLOCK_LIMITS.benefits) },
  ];
  /** The full draft with the three new blocks after the Waitlist, each with these changes. */
  function withNew(look: string, change: Record<string, Record<string, unknown>> = {}): PageDraft {
    const d = fullDraft(look);
    const added = NEW.map((b) => ({ ...b, ...(change[b.kind] ?? {}) }));
    return PageDraftSchema.parse({ ...d, blocks: [d.blocks[0], d.blocks[1], ...added, ...d.blocks.slice(2)] });
  }

  for (const key of PAGE_LOOK_KEYS) {
    it(`${key}: draws each under the Hero's one main heading, steps numbered in a list`, () => {
      const html = draw(withNew(key));
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      for (const cls of ["ygp-problem", "ygp-steps", "ygp-benefits"]) expect(html).toMatch(new RegExp(`<section class="${cls}" aria-labelledby="([^"]+)"><h2 id="\\1" class="ygp-h2">`));
      expect(html).toMatch(/<section class="ygp-steps"[^>]*><h2[^>]*>How it works<\/h2><ol class="ygp-list">(<li class="ygp-item"><h3 class="ygp-h3">Step \d[^<]*<\/h3><p>l+<\/p><\/li>){4}<\/ol>/);
      expect(html).toMatch(/<ul class="ygp-list">(<li class="ygp-item"><h3 class="ygp-h3">Benefit \d[^<]*<\/h3><p>l+<\/p><\/li>){4}<\/ul>/);
    });
  }

  it("brings each look's rules for them only to a page that has them", () => {
    for (const key of PAGE_LOOK_KEYS) {
      expect(draw(fullDraft(key))).not.toContain(".ygp-list");
      const html = draw(withNew(key));
      expect(html).toContain(".ygp-problem{");
      expect(html).toContain(".ygp-steps .ygp-item::before{content:counter(ygp-step)");
      expect(html.split("\n.ygp-list{").length - 1).toBe(1);
    }
    expect(draw(withNew("paper"))).toContain(".ygp .ygp-problem{background:var(--yg-surface)");
  });

  it("leaves out a Problem without its heading, and steps and items without a title", () => {
    const html = draw(withNew("clean", { problem: { heading: "" }, how_it_works: { steps: steps(3, (i) => (i === 1 ? "" : `Step ${i}`)) } }));
    expect(html).not.toContain('class="ygp-problem"');
    expect(html.match(/<h3 class="ygp-h3">Step/g)).toHaveLength(2);
    const empty = draw(withNew("clean", { how_it_works: { steps: steps(2, () => "") }, benefits: { items: items(2, () => "") } }));
    expect(empty).not.toContain('class="ygp-steps"');
    expect(empty).not.toContain('class="ygp-benefits"');
  });

  it("draws every field to fill in while editing, even empty ones", () => {
    const edit = (f: { blockId: string; path: string; value: string }) => createElement("span", { "data-field": `${f.blockId}.${f.path}` }, f.value);
    const html = draw(withNew("clean", { problem: { heading: "", body: "" }, how_it_works: { steps: steps(2, () => "") } }), undefined, { edit });
    for (const field of ["problem.heading", "problem.body", "how_it_works.heading", "how_it_works.steps.0.title", "how_it_works.steps.1.line", "benefits.items.3.title"]) expect(html, field).toContain(`data-field="${field}"`);
  });

  it("holds each field to its limit, and steps and items to 2 to 4", () => {
    const parses = (change: Record<string, Record<string, unknown>>) => PageDraftSchema.safeParse({ ...withNew("clean"), blocks: withNew("clean").blocks.map((b) => ({ ...b, ...(change[b.kind] ?? {}) })) }).success;
    expect(parses({})).toBe(true);
    expect(parses({ problem: { heading: "p".repeat(BLOCK_LIMITS.sectionHeading + 1) } })).toBe(false);
    expect(parses({ problem: { body: "b".repeat(BLOCK_LIMITS.paragraph + 1) } })).toBe(false);
    expect(parses({ how_it_works: { steps: steps(1) } })).toBe(false);
    expect(parses({ how_it_works: { steps: steps(5) } })).toBe(false);
    expect(parses({ how_it_works: { steps: [{ title: "t".repeat(BLOCK_LIMITS.stepTitle + 1), line: "" }, ...steps(1)] } })).toBe(false);
    expect(parses({ benefits: { items: items(1) } })).toBe(false);
    expect(parses({ benefits: { items: [{ title: "t", line: "l".repeat(BLOCK_LIMITS.benefitLine + 1) }, ...items(1)] } })).toBe(false);
  });
});

describe("Leaderboard and Status check", () => {
  const board = { id: "leaderboard", kind: "leaderboard", hidden: false, heading: "Top inviters", line: "Invite friends to move up." };
  const check = { id: "status_check", kind: "status_check", hidden: false, heading: "Already on the list?", line: "" };
  const rows = [
    { rank: 1, name: "Ana S.", referrals: "4 referrals" },
    { rank: 2, name: "Bo J.", referrals: "1 referral" },
  ];
  const status = { link: createElement("p", { "data-status": "link" }, "Signed up before?"), open: createElement("form", { "data-status": "open" }) };
  /** The full draft with these blocks just above the Footer. */
  function withBlocks(look: string, ...extra: Array<Record<string, unknown>>): PageDraft {
    const d = fullDraft(look);
    return PageDraftSchema.parse({ ...d, blocks: [...d.blocks.slice(0, -1), ...extra, d.blocks[d.blocks.length - 1]] });
  }
  const statusForms = (html: string) => (html.match(/data-status="(link|open)"/g) ?? []).map((m) => m.slice(13, -1));

  it("draws the idea's rows under the block's heading, in every look", () => {
    for (const key of PAGE_LOOK_KEYS) {
      const html = draw(withBlocks(key, board), undefined, { leaderboard: rows });
      expect(html).toMatch(/<section class="ygp-board" aria-labelledby="ygp-board"><h2 id="ygp-board" class="ygp-h2">Top inviters<\/h2><p class="ygp-sub">Invite friends to move up.<\/p><ol class="ygp-board-list">/);
      expect(html.match(/<li><span><span class="ygp-rank">#\d<\/span>/g)).toHaveLength(2);
      expect(html).toContain("Ana S.");
      expect(html).toContain(".ygp-board-list{");
      expect(html.match(/<h1\b/g)).toHaveLength(1);
    }
  });

  it("isn't drawn for visitors when the idea has no leaderboard, or while nobody has referred anyone", () => {
    expect(draw(withBlocks("clean", board), undefined, { leaderboard: null })).not.toContain('class="ygp-board"');
    expect(draw(withBlocks("clean", board))).not.toContain('class="ygp-board"');
    expect(draw(withBlocks("clean", board), undefined, { leaderboard: [] })).not.toContain('class="ygp-board"');
    const edit = (f: { value: string }) => f.value;
    expect(draw(withBlocks("clean", board), undefined, { leaderboard: [], edit })).toContain('class="ygp-board"');
    // The editor draws it, framed, even while the idea's leaderboard is off, so it can be removed.
    const off = draw(withBlocks("clean", board), undefined, { leaderboard: null, edit, frame: (b: { id: string }, node: unknown) => createElement("div", { "data-framed": b.id }, node as never) });
    expect(off).toContain('<div data-framed="leaderboard"><section class="ygp-board"');
    expect(off).not.toContain('class="ygp-board-list"');
  });

  it("shows Check your place once: under the form, or open in its block", () => {
    expect(statusForms(draw(fullDraft("clean"), undefined, { status }))).toEqual(["link"]);
    const html = draw(withBlocks("clean", check), undefined, { status });
    expect(statusForms(html)).toEqual(["open"]);
    expect(html).toMatch(/<section class="ygp-status" aria-labelledby="ygp-status"><h2 id="ygp-status" class="ygp-h2">Already on the list\?<\/h2><form data-status="open">/);
    expect(statusForms(draw(withBlocks("clean", { ...check, hidden: true }), undefined, { status }))).toEqual(["link"]);
    const edit = (f: { value: string }) => f.value;
    const editing = draw(withBlocks("clean", check), undefined, { status, edit });
    expect(statusForms(editing)).toEqual(["open"]);
    // While editing, out of reach of the keyboard and the mouse, as the Waitlist's form is.
    expect(editing).toMatch(/<section class="ygp-status"[^>]*>[\s\S]*<div inert=""[^>]*><form data-status="open">/);
    expect(html).not.toContain("inert");
  });

  it("paints the Status check's result from the look, as the Waitlist's form is", () => {
    // Someone on the list sees how many they referred, in the result's own fixed colours otherwise.
    const html = draw(withBlocks("dark", check), undefined, { status });
    expect(html).toContain(".ygp-status .text-neutral-900,.ygp-status .text-neutral-700{color:var(--yg-ink)!important}");
    expect(html).toContain(".ygp-status .border-neutral-200,.ygp-status .border-neutral-300{border-color:var(--yg-border)!important}");
    expect(draw(fullDraft("dark"), undefined, { status })).not.toContain(".ygp-status .text-neutral-900");
  });

  it("leaves the Status check out for someone who already sees their place", () => {
    const html = draw(withBlocks("clean", check), undefined, { status: null });
    expect(html).not.toContain('class="ygp-status"');
    expect(statusForms(html)).toEqual([]);
  });

  it("holds the heading and line to their limits", () => {
    const parses = (b: Record<string, unknown>) => PageDraftSchema.safeParse(withBlocksRaw(b)).success;
    function withBlocksRaw(b: Record<string, unknown>) {
      const d = fullDraft("clean");
      return { ...d, blocks: [...d.blocks.slice(0, -1), b, d.blocks[d.blocks.length - 1]] };
    }
    expect(parses({ ...board, heading: "h".repeat(BLOCK_LIMITS.shortHeading) })).toBe(true);
    expect(parses({ ...board, heading: "h".repeat(BLOCK_LIMITS.shortHeading + 1) })).toBe(false);
    expect(parses({ ...check, line: "l".repeat(BLOCK_LIMITS.shortLine + 1) })).toBe(false);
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

describe("pictures", () => {
  const ID = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
  const pictures = { [ID]: { src: `/api/brand-asset/page/ten_fern/${ID}.jpg`, width: 1600, height: 900, byteSize: 200_000 } };
  const withPictures = (hero: { id: string; description: string } | null, band: Record<string, unknown> | null) => {
    const d = fullDraft("clean");
    const blocks: unknown[] = d.blocks.map((b) => (b.kind === "hero" && hero ? { ...b, picture: hero } : b));
    if (band) blocks.splice(blocks.length - 1, 0, { id: "image_band", kind: "image_band", hidden: false, caption: "", ...band });
    return PageDraftSchema.parse({ ...d, blocks });
  };

  it("draws the Hero's picture from the brand's own pictures, sized and described, loaded at once", () => {
    const html = draw(withPictures({ id: ID, description: "A fern on a sill" }, null), undefined, { pictures });
    expect(html).toContain(`<img class="ygp-hero-picture" src="/api/brand-asset/page/ten_fern/${ID}.jpg" width="1600" height="900" alt="A fern on a sill" decoding="async"/>`);
    expect(html).toContain(".ygp-hero-picture{");
  });

  it("draws the Image band's picture lazily, with its caption, and alt empty when it has no description", () => {
    const html = draw(withPictures(null, { picture: { id: ID, description: "" }, caption: "Every pot, watched" }), undefined, { pictures });
    expect(html).toContain(`<figure class="ygp-band"><img class="ygp-band-picture" src="/api/brand-asset/page/ten_fern/${ID}.jpg" width="1600" height="900" alt="" loading="lazy" decoding="async"/><figcaption class="ygp-caption">Every pot, watched</figcaption></figure>`);
    expect(html).toContain(".ygp-band{");
    expect(html).not.toContain(".ygp-hero-picture{");
  });

  it("draws nothing for a picture the page can't find: deleted since, or another brand's", () => {
    const draft = withPictures({ id: ID, description: "A fern" }, { picture: { id: ID, description: "A fern" }, caption: "Every pot" });
    for (const over of [{}, { pictures: {} }]) {
      const html = draw(draft, undefined, over);
      expect(html).not.toContain("<img class=\"ygp-hero-picture\"");
      expect(html).not.toContain('class="ygp-band"');
      expect(html).not.toContain("Every pot");
      expect(html).not.toContain(".ygp-hero-picture{");
    }
  });

  it("says an Image band has no picture yet while editing, and draws no picture for it", () => {
    const html = draw(withPictures(null, { picture: null, caption: "" }), undefined, { pictures, edit: (f) => createElement("span", { "data-field": f.path }, f.value) });
    expect(html).toContain('<p class="ygp-band-empty">No picture yet. Visitors see this block once it has one.</p>');
    expect(html).toContain('<figcaption class="ygp-caption"><span data-field="caption"></span></figcaption>');
    expect(html).not.toContain("<img class=\"ygp-band-picture\"");
  });

  it("leaves a page without pictures drawn and styled as before", () => {
    const before = draw(fullDraft("clean"));
    expect(draw(fullDraft("clean"), undefined, { pictures })).toBe(before);
    expect(before).not.toContain("ygp-band");
    expect(before).not.toContain("ygp-hero-picture");
  });
});
