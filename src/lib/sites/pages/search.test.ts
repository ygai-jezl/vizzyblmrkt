import { describe, expect, it } from "vitest";
import type { PageDraft } from "../blocks/schema";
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
