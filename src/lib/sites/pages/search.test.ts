import { describe, expect, it } from "vitest";
import { moveBlock, setHidden } from "../blocks/order";
import { PageDraftSchema, type PageDraft } from "../blocks/schema";
import { fullPage } from "../blocks/testing/fullPage";
import { pageSearchVersion, pageSource, pageStub, pageWords } from "./search";

// Idea pages in brand search: the live version's words, never a draft, who is quoted or the contact.

const draft = (over: Partial<Record<string, unknown>> = {}): PageDraft =>
  ({
    look: "paper",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "Fernhill Sensor", heading: "Plants that tell you when they're thirsty", lede: "A small sensor for each pot.", button: "Save my place" },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "We send one email when it ships." },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      { id: "proof", kind: "proof", hidden: false, quotes: [{ quote: "My fern is alive again.", name: "Sam Okafor", from: "Sam's Plant Shop" }] },
      { id: "faq", kind: "faq", hidden: false, items: [{ question: "Does it need batteries?", answer: "One coin cell lasts a year." }] },
      { id: "footer", kind: "footer", line: "Fernhill Plants, Bristol", contact: "hello@fernhill.example" },
    ],
    ...over,
  }) as PageDraft;

describe("pageWords", () => {
  it("is what a visitor reads, in order, without who is quoted or the contact address", () => {
    const words = pageWords(draft());
    expect(words.split("\n")).toEqual([
      "Fernhill Sensor",
      "A small sensor for each pot.",
      "Be first in line",
      "We send one email when it ships.",
      "Join others",
      "My fern is alive again.",
      "Does it need batteries?",
      "One coin cell lasts a year.",
      "Fernhill Plants, Bristol",
    ]);
    expect(words).not.toContain("Sam Okafor");
    expect(words).not.toContain("hello@fernhill.example");
  });

  it("leaves out blocks that are hidden", () => {
    const d = draft();
    for (const b of d.blocks) if (b.kind === "proof" || b.kind === "faq" || b.kind === "count") (b as { hidden: boolean }).hidden = true;
    const words = pageWords(d);
    expect(words).not.toContain("My fern");
    expect(words).not.toContain("batteries");
    expect(words).not.toContain("Join");
  });

  it("covers the full editor's blocks in the page's order, and never a leaderboard", () => {
    const d = moveBlock(fullPage("paper"), "benefits", 1);
    const words = pageWords(d);
    const at = (text: string) => words.indexOf(text);
    for (const text of ["Plants die of guesswork", "Most houseplants are watered", "Step 1", "Push the sensor into the soil"]) expect(words).toContain(text);
    const benefits = d.blocks.find((b) => b.kind === "benefits")!;
    const firstBenefit = benefits.kind === "benefits" ? benefits.items[0]!.title.replace(/\.+$/, "") : "";
    expect(at(firstBenefit)).toBeGreaterThan(-1);
    expect(at(firstBenefit)).toBeLessThan(at("Plants die of guesswork"));
    // A draft holds no rows: anything like them is dropped when it is read.
    const withRows = { ...d, blocks: d.blocks.map((b) => (b.kind === "leaderboard" ? { ...b, rows: [{ name: "Ada L." }] } : b)) };
    expect(pageWords(PageDraftSchema.parse(withRows))).not.toContain("Ada L.");
    // Nor its heading: visitors see it only while the idea has a leaderboard with rows.
    const board = d.blocks.find((b) => b.kind === "leaderboard")!;
    expect(board.kind === "leaderboard" && board.heading).toBeTruthy();
    expect(words).not.toContain(board.kind === "leaderboard" ? board.heading : "");
    expect(pageWords(setHidden(d, "problem", true))).not.toContain("Plants die of guesswork");
  });
});

describe("pageSource and pageStub", () => {
  it("titles the page by its heading and opens the page view", () => {
    expect(pageSource("sensor", { draft: draft() })).toMatchObject({ kind: "page", ref: "sensor", title: "Plants that tell you when they're thirsty", url: "/admin/launches/sensor/page" });
  });

  it("lists only a page with a live version, loads that version's words, and changes with each version", async () => {
    expect(pageStub({ campaignId: "sensor", liveVersion: null }, async () => null)).toBeNull();
    const asked: Array<[string, number]> = [];
    const stub = pageStub({ campaignId: "sensor", liveVersion: 2 }, async (id, n) => (asked.push([id, n]), { draft: draft() }))!;
    expect(stub).toMatchObject({ kind: "page", ref: "sensor", version: pageSearchVersion("sensor", 2) });
    expect(asked).toEqual([]);
    expect((await stub.load())?.body).toContain("A small sensor for each pot.");
    expect(asked).toEqual([["sensor", 2]]);
    expect(pageSearchVersion("sensor", 2)).not.toBe(pageSearchVersion("sensor", 3));
  });
});
