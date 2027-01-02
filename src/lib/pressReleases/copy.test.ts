import { describe, expect, it } from "vitest";
import type { PressContact } from "@/lib/types/pressDetails";
import { COPY_KINDS, copyOf } from "./copy";
import { wrenfold } from "./testing/wrenfold";
import type { ReleaseBlock } from "./types";

const contact: PressContact = { name: "Ida Marsh", email: "press@wrenfold.example", phone: "01632 960145" };
const approved = wrenfold({ approved: { by: "usr_owner", at: "2027-02-01T10:00:00.000Z" } });
const saying = (...texts: string[]) => wrenfold({ ...approved, blocks: texts.map((text, i) => ({ kind: "words" as const, id: `w${i}`, text })) });
const suggested = wrenfold({ blocks: wrenfold().blocks.map((b): ReleaseBlock => (b.kind === "quote" ? { ...b, agreed: null } : b)) });

describe("an approved release, copied", () => {
  it("as text is its exact words, then the press contact", () => {
    expect(copyOf(approved, contact, "text")).toBe(
      [
        "Wrenfold Cycles Sends a Repair Van to Villages With No Bike Shop",
        "HEXLEY, 3 February 2027. From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop. A service costs £35 and is done while you wait.",
        "“People told us they'd stopped riding because a puncture meant a day out. So we're coming to them.”\nIda Marsh, founder",
        "Riders can see when the van is near them at https://wrenfold.example.",
        "About Wrenfold Cycles",
        "Wrenfold Cycles has mended bikes in Hexley since 2009.",
        "Press contact",
        "Ida Marsh, press@wrenfold.example, 01632 960145",
      ].join("\n\n"),
    );
  });

  it("as Markdown and as HTML is the same words, with headings and links", () => {
    const markdown = copyOf(approved, contact, "markdown");
    expect(markdown).toMatch(/^# Wrenfold Cycles Sends/);
    expect(markdown).toMatch(/\n\n## Press contact\n\nIda Marsh, press@wrenfold\.example, 01632 960145$/);
    expect(copyOf(approved, contact, "html")).toBe(
      [
        "<h1>Wrenfold Cycles Sends a Repair Van to Villages With No Bike Shop</h1>",
        "<p><strong>HEXLEY, 3 February 2027.</strong> From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop. A service costs £35 and is done while you wait.</p>",
        "<blockquote>",
        "<p>“People told us they&#39;d stopped riding because a puncture meant a day out. So we&#39;re coming to them.”</p>",
        "<p>Ida Marsh, founder</p>",
        "</blockquote>",
        '<p>Riders can see when the van is near them at <a href="https://wrenfold.example">https://wrenfold.example</a>.</p>',
        "<h2>About Wrenfold Cycles</h2>",
        "<p>Wrenfold Cycles has mended bikes in Hexley since 2009.</p>",
        "<h2>Press contact</h2>",
        "<p>Ida Marsh, press@wrenfold.example, 01632 960145</p>",
      ].join("\n"),
    );
  });

  it("names nobody when the brand names nobody, and only what there is of somebody", () => {
    for (const kind of COPY_KINDS) expect(copyOf(approved, null, kind)).not.toMatch(/Press contact|null/);
    expect(copyOf(approved, { ...contact, email: "" }, "text")).toMatch(/Ida Marsh, 01632 960145$/);
  });

  it("says its headings in the language it is written in", () => {
    expect(copyOf(wrenfold({ ...approved, language: "de" }), contact, "html")).toMatch(/<h2>Über Wrenfold Cycles<\/h2>[\s\S]*<h2>Pressekontakt<\/h2>/);
    // Where it is pasted can't tell which way Arabic is read.
    const arabic = copyOf(wrenfold({ ...approved, language: "ar" }), contact, "html");
    expect(arabic.match(/<(h1|h2|p|blockquote)\b[^>]*>/g)!.every((tag) => tag.endsWith(' dir="rtl">'))).toBe(true);
    expect(copyOf(wrenfold({ ...approved, language: "de" }), contact, "html")).not.toContain("dir=");
  });
});

describe("a release nobody has approved, copied", () => {
  it("says so first, in every kind of copy", () => {
    const first = COPY_KINDS.map((kind) => copyOf(wrenfold(), contact, kind).split("\n")[0]);
    expect(first).toEqual(["Draft, not approved yet", "Draft, not approved yet", "<p>Draft, not approved yet</p>"]);
    for (const kind of COPY_KINDS) expect(copyOf(approved, contact, kind)).not.toContain("Draft");
  });

  it("marks a quote nobody has agreed to, and shows what is missing where it is missing", () => {
    for (const kind of COPY_KINDS) {
      const copy = copyOf(suggested, contact, kind);
      expect(copy.indexOf("Suggested quote, not agreed yet:")).toBeGreaterThan(0);
      expect(copy.indexOf("Suggested quote, not agreed yet:")).toBeLessThan(copy.indexOf("People told us"));
      expect(copyOf(wrenfold(), contact, kind)).not.toContain("Suggested quote");
      expect(copyOf(wrenfold({ date: "" }), contact, kind)).toContain("HEXLEY, [Add the date].");
    }
  });
});

describe("links", () => {
  it("show their words and their address as text, and become links in HTML", () => {
    const both = saying("See [the van's route](https://wrenfold.example/van?day=mon&stop=2), or https://wrenfold.example/a_(b).");
    expect(copyOf(both, null, "text")).toContain("See the van's route (https://wrenfold.example/van?day=mon&stop=2), or https://wrenfold.example/a_(b).");
    expect(copyOf(both, null, "html")).toContain(
      'See <a href="https://wrenfold.example/van?day=mon&amp;stop=2">the van&#39;s route</a>, or <a href="https://wrenfold.example/a_(b)">https://wrenfold.example/a_(b)</a>.',
    );
    // Words that are the address already aren't said twice.
    expect(copyOf(saying("[https://wrenfold.example](https://wrenfold.example)"), null, "text")).toContain("\n\nhttps://wrenfold.example\n\n");
  });

  it("end where the address does, also in a script with no spaces", () => {
    expect(copyOf(saying("詳しくはhttps://wrenfold.exampleをご覧ください。"), null, "html")).toContain('詳しくは<a href="https://wrenfold.example">https://wrenfold.example</a>をご覧ください。');
  });
});

describe("nothing typed can run as code in the HTML copy", () => {
  const TYPED = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[a](javascript:alert(1))",
    '[a](https://x.example/"onmouseover="alert(1))',
    "[<b>a</b>](https://x.example)",
    "https://x.example/'><svg/onload=alert(1)>",
    "data:text/html,<script>alert(1)</script>",
    "&lt;script&gt;",
  ];
  const tags = (html: string) => [...html.matchAll(/<[^>]*>/g)].map(([tag]) => tag);
  const OURS = /^<(?:\/?(?:h1|h2|p|strong|blockquote|a)|a href="https:\/\/[^"<>]*")>$/;

  it("wherever it is typed", () => {
    for (const typed of TYPED) {
      const everywhere = wrenfold({
        company: typed, headline: typed, place: typed, opening: typed, about: typed,
        blocks: [{ kind: "words", id: "w1", text: typed }, { kind: "quote", id: "q1", words: typed, person: typed, role: typed, agreed: null }],
      });
      const html = copyOf(everywhere, { name: typed, email: "", phone: typed.slice(0, 40) }, "html");
      for (const tag of tags(html)) expect(tag, typed).toMatch(OURS);
      // Nothing of it is lost: it is there to read, as it was typed.
      expect(copyOf(everywhere, null, "text")).toContain(typed.startsWith("[") ? "a" : typed);
    }
  });
});
