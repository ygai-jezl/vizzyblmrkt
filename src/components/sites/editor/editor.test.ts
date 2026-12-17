import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { blockLayoutCss } from "@/lib/sites/blocks/layouts";
import { BLOCK_LIMITS, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { saveLine } from "@/components/admin/sites/SitePageView";
import { BlockPage } from "../blocks/BlockPage";
import type { BlockEdit } from "../blocks/edit";
import { BlockPanel, panelFieldId, problemLine, type PanelActions } from "./BlockPanel";
import { DESKTOP_WIDTH, DeviceToggle, frameFor, MIN_ZOOM, PHONE_WIDTH, TABLET_WIDTH } from "./DeviceToggle";
import { addQuestion, addQuote, setField, setHidden } from "./draftEdits";
import { cleanLength, EDITOR_CSS, EditableText, nearLimit } from "./EditableText";
import { LookPicker } from "./LookPicker";
import { issuesToProblems } from "./useDraftAutosave";

// The editor's markup, drawn as the server would (no browser in these tests): a label on every
// field, every field in the panel, the page's words editable in place, and the form left alone.

const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const noop: PanelActions = { field: () => {}, hidden: () => {}, addQuote: () => {}, removeQuote: () => {}, addQuestion: () => {}, removeQuestion: () => {}, addEntry: () => {}, removeEntry: () => {}, moveEntryUp: () => {} };
const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;

/** A draft with one quote and one question, so every kind of field is there. */
function full(): PageDraft {
  let d = firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "clean" } }, "en");
  d = setField(addQuote(d), "proof", "quotes.0.quote", "It saved my fern.");
  d = setField(addQuestion(d), "faq", "items.0.question", "Does it need wifi?");
  return setField(d, "faq", "items.0.answer", "No, it runs on its own.");
}

/** How many text fields a draft has: Hero 4, Waitlist 2, Count 1, Proof 3 a quote, FAQ 2 a question, Footer 2. */
const fieldCount = (quotes: number, questions: number) => 4 + 2 + 1 + quotes * 3 + questions * 2 + 2;

/** Words as React writes them into markup. */
const esc = (text: string) => text.replace(/'/g, "&#x27;");

const panel = (draft: PageDraft, problems: Parameters<typeof BlockPanel>[0]["problems"] = []) => renderToStaticMarkup(createElement(BlockPanel, { draft, problems, on: noop }));

describe("the panel", () => {
  it("lists every field, each with its own label", () => {
    const html = panel(full());
    const fields = [...html.matchAll(/<(input|textarea)\b[^>]*\bid="(yge-[^"]+)"/g)];
    expect(fields).toHaveLength(fieldCount(1, 1));
    for (const [, , id] of fields) expect(html, id).toContain(`for="${id}"`);
    expect(html).toContain(`id="${panelFieldId("proof", "quotes.0.quote")}"`);
  });

  it("holds each field to its limit", () => {
    const html = panel(full());
    expect(html).toMatch(new RegExp(`id="yge-hero-heading"[^>]*maxLength="${BLOCK_LIMITS.heading}"|maxLength="${BLOCK_LIMITS.heading}"[^>]*id="yge-hero-heading"`));
  });

  it("shows and hides Count, Proof and FAQ, and leaves a hidden block's fields out", () => {
    const html = panel(setHidden(full(), "proof", true));
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain(esc(SITE_EDITOR_WORDS.hiddenNote));
    expect(html).not.toContain("yge-proof-quotes-0-quote");
  });

  it("adds quotes and questions up to their limits, then says so", () => {
    let d = full();
    for (let i = 0; i < 10; i++) d = addQuestion(addQuote(d));
    const html = panel(d);
    expect(html).not.toContain(SITE_EDITOR_WORDS.addQuote);
    expect(html).not.toContain(SITE_EDITOR_WORDS.addQuestion);
    expect(html).toContain(SITE_EDITOR_WORDS.quotesFull);
    expect(html).toContain(SITE_EDITOR_WORDS.questionsFull);
    expect(panel(full())).toContain(SITE_EDITOR_WORDS.addQuote);
  });

  it("marks a field that won't save, and says why", () => {
    const html = panel(full(), [{ blockId: "footer", path: "contact", problem: "link_not_safe" }]);
    expect(html).toMatch(/id="yge-footer-contact"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*id="yge-footer-contact"/);
    expect(html).toContain(`id="yge-footer-contact-problem"`);
    expect(problemLine("link_not_safe")).toBe(SITE_EDITOR_WORDS.linkProblem);
    expect(problemLine("count_missing")).toBe(SITE_EDITOR_WORDS.countProblem);
  });
});

describe("the page, editable in place", () => {
  const form = createElement("form", null, createElement("button", { type: "submit" }, "Join"));
  const draw = (draft: PageDraft, edit?: BlockEdit, count: string | null = null) =>
    renderToStaticMarkup(
      createElement(BlockPage, {
        draft,
        tokens: tokens[draft.look],
        locale: "en",
        dir: "ltr",
        brandName: "Fernhill Plants",
        t: (k: string) => k,
        count,
        notes: [],
        form,
        footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: "/report?idea=sensor", madeWithHref: null },
        edit,
      }),
    );
  const edit: BlockEdit = (f): ReactNode => createElement(EditableText, { value: f.value, label: f.label, max: f.max, multiline: f.multiline, onChange: () => {} });

  it("makes every field a labelled plain text box, empty ones too, and Count before anyone joins", () => {
    const html = draw(full(), edit);
    const boxes = [...html.matchAll(/<span[^>]*role="textbox"[^>]*>/g)].map((m) => m[0]);
    expect(boxes).toHaveLength(fieldCount(1, 1));
    for (const box of boxes) {
      expect(box).toMatch(/aria-label="[^"]+"/);
      expect(box).toContain('contenteditable="plaintext-only"');
    }
    expect(html).toContain(`aria-label="${SITE_EDITOR_WORDS.fields.eyebrow}"`);
    expect(html).toContain(`aria-label="${SITE_EDITOR_WORDS.fields.countLine}"`);
  });

  it("keeps the one main heading, leaves hidden blocks out, and never leaves the editor on a click", () => {
    const html = draw(setHidden(full(), "faq", true), edit);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toContain('class="ygp-faq"');
    expect(html).not.toContain('href="#join"');
    expect(html).not.toMatch(/<a\b/);
  });

  it("draws the form for show, out of reach of the keyboard and the mouse", () => {
    const html = draw(full(), edit);
    expect(html).toMatch(/<div inert=""[^>]*><form>/);
  });

  it("draws the public page as before with no editor", () => {
    const html = draw(full(), undefined, "12");
    expect(html).not.toContain('role="textbox"');
    expect(html).toContain('href="#join"');
    expect(html).toContain("<details>");
  });
});

describe("a field in place", () => {
  it("counts as the server does, and shows the count near the limit", () => {
    expect(cleanLength("  two  words \n", false)).toBe(9);
    expect(cleanLength("a\n\n\n\nb", true)).toBe(4);
    expect(nearLimit(70, 90)).toBe(false);
    expect(nearLimit(81, 90)).toBe(true);
    expect(nearLimit(579, 600)).toBe(false);
    expect(nearLimit(580, 600)).toBe(true);
    expect(nearLimit(34, 40)).toBe(false);
    expect(nearLimit(35, 40)).toBe(true);
  });

  it("is marked when it won't save", () => {
    const html = renderToStaticMarkup(createElement(EditableText, { value: "x", label: "Contact", max: 10, multiline: false, invalid: true, onChange: () => {} }));
    expect(html).toContain('aria-invalid="true"');
    expect(html).not.toContain("aria-multiline");
  });
});

describe("the look and the size", () => {
  it("offers the six looks as radio buttons, the page's look chosen", () => {
    const html = renderToStaticMarkup(createElement(LookPicker, { value: "paper", tokens, onChange: () => {} }));
    expect(html.match(/type="radio"/g)).toHaveLength(PAGE_LOOK_KEYS.length);
    expect(html).toMatch(/checked="" value="paper"|value="paper" checked=""/);
    for (const label of ["Clean", "Bold", "Dark", "Paper", "Showcase", "Friendly"]) expect(html).toContain(`>${label}</span>`);
  });

  it("draws a phone 390 wide, and a desktop laid out wide and zoomed to fit, never below the least zoom", () => {
    expect(frameFor("phone", 900)).toEqual({ width: PHONE_WIDTH, zoom: 1 });
    expect(frameFor("desktop", 0)).toEqual({ width: null, zoom: 1 });
    expect(frameFor("desktop", 1500)).toEqual({ width: null, zoom: 1 });
    expect(frameFor("desktop", 1024)).toEqual({ width: DESKTOP_WIDTH, zoom: 0.8 });
    const narrow = frameFor("desktop", 760);
    expect(narrow.zoom).toBe(MIN_ZOOM);
    expect(narrow.width).toBe(1013);
    // Wide enough for Showcase to set the top side by side (its container query is 860).
    expect(narrow.width!).toBeGreaterThan(860);
  });

  it("presses the size in use", () => {
    const html = renderToStaticMarkup(createElement(DeviceToggle, { value: "phone", onChange: () => {} }));
    expect(html).toMatch(/aria-pressed="true"[^>]*>Phone</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Desktop</);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).not.toContain("Tablet");
  });

  it("adds Tablet in the full editor: 768 wide at full size, where Showcase is one column", () => {
    const html = renderToStaticMarkup(createElement(DeviceToggle, { value: "tablet", onChange: () => {}, tablet: true }));
    expect([...html.matchAll(/>(\w+)<\/button>/g)].map((m) => m[1])).toEqual(["Desktop", "Tablet", "Phone"]);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Tablet</);
    for (const column of [0, 500, 900, 2000]) expect(frameFor("tablet", column)).toEqual({ width: TABLET_WIDTH, zoom: 1 });
    // Showcase sets things side by side only from 860 wide: a tablet gets its one column.
    expect(blockLayoutCss("showcase")).toContain("@container (min-width:860px)");
    expect(TABLET_WIDTH).toBeLessThan(860);
  });
});

describe("saving", () => {
  it("marks the fields the server refused", () => {
    const d = full();
    expect(issuesToProblems(d, [{ path: "blocks.5.contact", problem: "link_not_safe" }, { path: "blocks", problem: "block_ids_changed" }, "junk"])).toEqual([
      { blockId: "footer", path: "contact", problem: "link_not_safe" },
    ]);
    expect(issuesToProblems(d, null)).toEqual([]);
  });

  it("says where saving stands, leaving the banners to say what went wrong", () => {
    expect(saveLine("saved")).toBe(SITE_EDITOR_WORDS.saved);
    expect(saveLine("saving")).toBe(SITE_EDITOR_WORDS.saving);
    expect(saveLine("waiting")).toBe(SITE_EDITOR_WORDS.waiting);
    expect(saveLine("conflict")).toBeNull();
    expect(saveLine("failed")).toBeNull();
  });
});

describe("the editor's styles", () => {
  it("repaints the Waitlist's and the Status check's buttons from the look in use", () => {
    // The server draws both buttons in the draft's look; a look picked in the editor repaints them.
    expect(EDITOR_CSS).toContain(".ygp-waitlist button[type=submit]{background:var(--yg-accent)!important}");
    expect(EDITOR_CSS).toContain(".ygp-status button[type=submit]{background:var(--yg-accent)!important}");
  });
});
