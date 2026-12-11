import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { readFileSync } from "node:fs";
import { RAISE_MESSAGES } from "@/lib/raise/docs/words";
import * as words from "./words";

/** Every string in words.ts, with each function called on sample values. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") stringsIn((value as (...a: unknown[]) => unknown)(3, "sample"), out);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

describe("What investors said's words", () => {
  it("are in house style: no dashes as punctuation and none of the AI tells", () => {
    const all = stringsIn(words);
    expect(all.length).toBeGreaterThan(60);
    for (const s of all) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });

  it("name the thing each screen is about: the person, a question in the FAQ or a Review card", () => {
    expect(words.saidMessage("not_found", "faq")).toBe("That question is gone. Reload to see the FAQ as it is now.");
    expect(words.saidMessage("stale", "card")).toBe("Someone already decided this card. Reload Review to see what is left.");
    expect(words.saidMessage("revise_failed", "card")).toBe("Vizzy couldn't make that version just now. Try again.");
    expect(words.saidMessage("not_found", "person")).toBe("This person is gone.");
    // Everything else is the same everywhere.
    expect(words.saidMessage("rate_limited", "card")).toBe(words.saidMessage("rate_limited"));
    expect(words.saidMessage("not_included", "card")).toBe("The Raise kit isn't included in your plan.");
  });

  it("say every error the routes answer with in words", () => {
    for (const e of ["setup_needed", "no_email", "no_linkedin", "not_included", "rate_limited", "deck_not_found", "version_not_kept", "sent_full", "deck_limit", "not_found", "stale"]) {
      expect(words.saidMessage(e)).not.toBe(words.saidMessage(undefined));
    }
  });
});

describe("a full deck's words", () => {
  it("name the real ways to a fresh copy: Make one for this fund on a person's Intro, or asking Vizzy", () => {
    for (const m of [words.SAID_MESSAGES.sent_full!, words.SAID_MESSAGES.deck_full!, RAISE_MESSAGES.deckFull]) {
      expect(m).toContain(words.INTRO_WORDS.makeForFund);
      expect(m).toContain("ask Vizzy");
    }
    for (const page of ["src/components/help/pages/investor-intros.tsx", "src/components/help/pages/raise-kit.tsx"]) {
      expect(readFileSync(page, "utf8")).not.toMatch(/Open the deck, make a copy|make a copy of it for the next funds/i);
    }
  });
});

describe("the FAQ is easy to find (dev check, 11 Dec)", () => {
  it("is called Your FAQ, as Ask the room calls it, and says where its questions come from", () => {
    expect(words.FAQ_WORDS.title).toBe("Your FAQ");
    expect(words.FAQ_WORDS.lineFor(false)).toBe("Questions investors asked, most asked first, from the replies and notes you paste into Ask Vizzy. No investor's name is on a question.");
    expect(words.FAQ_WORDS.lineFor(true)).toBe(
      "Questions investors asked, most asked first, from the replies and notes you paste into Ask Vizzy and the room questions you answer. No investor's name is on a question.",
    );
  });

  it("is linked from Ask the room's count and from an answered room question", () => {
    const chat = readFileSync("src/components/admin/raise-room/RoomChatPanel.tsx", "utf8");
    const panel = readFileSync("src/components/admin/raise-room/RoomQuestionsPanel.tsx", "utf8");
    expect(chat).toMatch(/href=\{RAISE_FAQ_HREF\}[^]*?W\.answers\(read\.knows\.faqAnswers\)/);
    expect(panel).toMatch(/W\.faqJoined\(row\.faq\.q\)[^]*?href=\{RAISE_FAQ_HREF\}/);
    expect(readFileSync("src/components/admin/raise-deck/FaqCard.tsx", "utf8")).toContain('id="faq-h"');
  });
});
