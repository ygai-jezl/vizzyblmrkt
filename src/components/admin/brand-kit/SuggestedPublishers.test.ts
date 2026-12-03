import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { aiAnswersText, googleOverviewText, googleTopText, NO_SUGGESTIONS, NOT_COMPETITOR_TEXT, SUGGEST_ERRORS, suggestErrorText, WATCH_AS_PUBLISHER } from "@/lib/publishers/suggestWords";
import type { SuggestionView } from "@/lib/types/pressSignals";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { SuggestedPublishers } = await import("./SuggestedPublishers");
const { PublishersPage } = await import("./PublishersPage");

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const TODAY: SuggestionView = {
  site: "physio-today.example",
  name: "Physio Today",
  address: "https://www.physio-today.example",
  evidence: [
    { kind: "ai_answers", count: 9, text: aiAnswersText(9) },
    { kind: "google", count: 7, text: googleTopText(7) },
  ],
  notCompetitor: false,
};
const MOVE: SuggestionView = { site: "move-better.example", name: "Move Better Blog", address: "https://www.move-better.example", evidence: [{ kind: "not_competitor", count: 1, text: NOT_COMPETITOR_TEXT }], notCompetitor: true };
const render = (props: Partial<Parameters<typeof SuggestedPublishers>[0]>) => text(renderToStaticMarkup(createElement(SuggestedPublishers, { initial: [TODAY, MOVE], canEdit: true, onWatched: () => undefined, ...props })));

describe("Suggested on the Publishers tab", () => {
  it("shows each suggestion with its evidence, Watch or Watch as a publisher, and Dismiss, for admins", () => {
    const admin = render({});
    expect(admin).toContain("Suggested");
    expect(admin).toContain("Physio Today physio-today.example");
    expect(admin).toContain("AI answers cite it 9 times for your monitored prompts");
    expect(admin).toContain("In Google's top 10 for 7 of your questions");
    expect(admin).toContain("Move Better Blog");
    expect(admin).toContain("You marked it Not a competitor");
    expect(admin).toContain(WATCH_AS_PUBLISHER);
    expect(admin.match(/\bWatch\b/g)?.length).toBe(2);
    expect(admin.match(/Dismiss/g)?.length).toBe(2);
  });

  it("shows members the list without buttons", () => {
    const member = render({ canEdit: false });
    expect(member).toContain("Physio Today");
    expect(member).toContain("AI answers cite it 9 times");
    expect(member).not.toContain("Dismiss");
    expect(member).not.toContain(WATCH_AS_PUBLISHER);
  });

  it("says where suggestions come from when there are none, and reads them itself when the page opened elsewhere", () => {
    expect(render({ initial: [] })).toContain(NO_SUGGESTIONS);
    expect(render({ initial: null })).toContain("Loading suggestions");
  });

  it("is part of the Publishers tab only with its switch on", () => {
    const off = text(renderToStaticMarkup(createElement(PublishersPage, { initial: [], canEdit: true })));
    expect(off).not.toContain("Suggested");
    const on = text(renderToStaticMarkup(createElement(PublishersPage, { initial: [], canEdit: true, suggest: true, initialSuggestions: [MOVE] })));
    expect(on).toContain("Suggested");
    expect(on).toContain(WATCH_AS_PUBLISHER);
  });

  it("puts errors in words, Watch's own (the plan's limit) included, and keeps to house style", () => {
    expect(suggestErrorText({ error: "site_invalid" })).toBe(SUGGEST_ERRORS.site_invalid);
    expect(suggestErrorText({ error: "too_many", limit: 2, from: "plan" })).toBe("You can watch up to 2 publishers on your plan. Stop watching one to add another.");
    expect(suggestErrorText({})).toBe("Something went wrong. Try again.");
    const words = [render({}), NO_SUGGESTIONS, aiAnswersText(1), googleTopText(3), googleOverviewText(3), ...Object.values(SUGGEST_ERRORS)];
    for (const w of words) {
      expect(dashesIn(w)).toEqual([]);
      expect(aiTellsIn(w)).toEqual([]);
    }
    expect(aiAnswersText(1)).toBe("AI answers cite it 1 time for your monitored prompts");
  });
});
