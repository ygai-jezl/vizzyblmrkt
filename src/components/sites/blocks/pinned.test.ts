import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { FERNHILL, TALLYLINE } from "@/lib/looks/testing/kits";
import { pageTokens } from "@/lib/looks/tokens";
import type { ThemeInput } from "@/lib/raise/docs/theme";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { PageDraftSchema, type PageDraft } from "@/lib/sites/blocks/schema";
import { addQuestion, addQuote, setField, setHidden, setLook } from "@/components/sites/editor/draftEdits";
import { BlockPage } from "./BlockPage";
import type { BlockEdit } from "./edit";

// How today's pages draw, pinned before the full editor (SITES_FULL_EDITOR_ENABLED) lets blocks
// move, and adds new ones. The files under testing/pinned/ are the markup as it was: a page of the
// six blocks in their fixed order, in every look, for a plant shop and a software brand, as a
// first draft and filled in. A change to them fails here, so a page people already have draws
// exactly as before, with the switch off or on.

const KITS: Array<[string, ThemeInput]> = [
  ["fernhill", FERNHILL],
  ["tallyline", TALLYLINE],
];
const brandOf = (kit: ThemeInput): string => kit.brandName ?? "";
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };

/** The first draft a new idea gets. */
const first = (brand: string): PageDraft => firstDraft(idea, { tenantName: brand, look: { key: "clean" } }, "en");

/** A draft with two quotes and two questions, so every block shows. */
function full(brand: string): PageDraft {
  let d = first(brand);
  d = setField(addQuote(addQuote(d)), "proof", "quotes.0.quote", "It saved my fern.");
  d = setField(d, "proof", "quotes.0.name", "Sam Example");
  d = setField(d, "proof", "quotes.0.from", "Plant owner");
  d = setField(d, "proof", "quotes.1.quote", "I stopped guessing.");
  d = setField(addQuestion(addQuestion(d)), "faq", "items.0.question", "Does it need wifi?");
  d = setField(d, "faq", "items.0.answer", "No, it runs on its own.");
  d = setField(d, "faq", "items.1.question", "How long does the battery last?");
  return setField(d, "faq", "items.1.answer", "About a year.");
}

const DRAFTS: Array<[string, (brand: string) => PageDraft]> = [
  ["first", first],
  ["full", full],
];

/** One tag a line, so a change reads as a diff. */
const lines = (html: string) => `${html.replace(/></g, ">\n<")}\n`;

function page(kit: ThemeInput, draft: PageDraft, opts: { count?: string | null; edit?: BlockEdit } = {}): string {
  return renderToStaticMarkup(
    createElement(BlockPage, {
      draft,
      tokens: pageTokens(kit, draft.look)!,
      locale: "en",
      dir: "ltr",
      brandName: brandOf(kit),
      t: (k: string) => `[${k}]`,
      count: opts.count === undefined ? "1,204" : opts.count,
      notes: ["We open the doors in spring."],
      form: createElement("form", { "aria-label": "Join" }, createElement("input", { type: "email", name: "email" })),
      footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: "https://yougrow.example/report", madeWithHref: "https://yougrow.example" },
      edit: opts.edit,
    }),
  );
}

/** Every look of one draft, one after another. */
function everyLook(kit: ThemeInput, draft: PageDraft, opts: { count?: string | null; edit?: BlockEdit } = {}): string {
  return PAGE_LOOK_KEYS.map((look: PageLookKey) => `<!-- look: ${look} -->\n${lines(page(kit, setLook(draft, look), opts))}`).join("\n");
}

describe("today's pages", () => {
  for (const [kitName, kit] of KITS) {
    for (const [draftName, draftOf] of DRAFTS) {
      it(`draw as before: ${kitName}, ${draftName} draft, every look`, async () => {
        await expect(everyLook(kit, draftOf(brandOf(kit)))).toMatchFileSnapshot(`./testing/pinned/${kitName}.${draftName}.html`);
      });
    }
  }

  it("draw as before with Count, Proof and FAQ hidden, and before anyone joins", async () => {
    let d = full(brandOf(FERNHILL));
    for (const kind of ["count", "proof", "faq"] as const) d = setHidden(d, kind, true);
    await expect(everyLook(FERNHILL, d)).toMatchFileSnapshot("./testing/pinned/fernhill.hidden.html");
    await expect(everyLook(FERNHILL, full(brandOf(FERNHILL)), { count: null })).toMatchFileSnapshot("./testing/pinned/fernhill.no-count.html");
  });

  it("draw as before in the editor", async () => {
    const edit: BlockEdit = (f) => createElement("span", { "data-field": `${f.blockId}.${f.path}` }, f.value);
    await expect(everyLook(FERNHILL, first(brandOf(FERNHILL)), { edit })).toMatchFileSnapshot("./testing/pinned/fernhill.editor.html");
  });

  it("read back from storage unchanged, and draw the same", () => {
    for (const [, kit] of KITS) {
      for (const [, draftOf] of DRAFTS) {
        const draft = draftOf(brandOf(kit));
        const stored = JSON.parse(JSON.stringify(draft)) as unknown;
        const restored = PageDraftSchema.parse(stored);
        expect(restored).toEqual(draft);
        expect(page(kit, restored)).toBe(page(kit, draft));
      }
    }
  });
});
