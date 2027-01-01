import { afterEach, describe, expect, it, vi } from "vitest";
import { SOURCES } from "@/lib/agentRecord/sources";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { TOKEN_SAVES } from "./handBack";
import { isImageKind } from "./imageKinds";
import { LOOPS, type LoopKind } from "./registry";
import { unusedForWeek } from "./tally";
import { COUNTED_HERE } from "@/lib/aiDrafts/keep";
import { AI_DRAFT_KINDS } from "@/lib/types/aiDraft";
import { DRAFTS_KEPT, isUnanswered, ORIGINALS_OFF_WHY, ORIGINALS_ONLY, RECORD_OFF_WHY, RECORD_ONLY, UNANSWERED, unansweredWhy } from "./unanswered";

/**
 * The kinds no path can answer yet (learning loops step 5): left out of unused and shares, so
 * every thing made never reads as unused. Each line says why in house style.
 */

/** Kinds a save, a decision or a record's close counts kept, edited or declined for. */
const ANSWERED: readonly LoopKind[] = [
  "next_up",
  "lifecycle_lines",
  "brand_map_research",
  "content_write",
  "content_email",
  "content_hub",
  "press_release_write",
  "blog_write",
  "blog_refresh",
  "fact_check",
  "vizzy_chat",
  "canvas.invite_wave",
  "canvas.journey",
  "canvas.lifecycle",
  "canvas.journey_style",
  "canvas.email_style",
  "canvas.image_style",
  "canvas.person_fields",
  "canvas.new_person",
  "paste_columns",
];

afterEach(() => vi.unstubAllEnvs());

describe("the kinds no path can answer yet", () => {
  it("are kinds of the registry with words, never an image kind, whose votes answer them", () => {
    for (const kind of Object.keys(UNANSWERED)) {
      expect(Object.prototype.hasOwnProperty.call(LOOPS, kind), kind).toBe(true);
      expect(isImageKind(kind), kind).toBe(false);
      expect(isUnanswered(kind)).toBe(true);
    }
    expect(isUnanswered("toString")).toBe(false);
  });

  it("leave out every kind a save, a decision or a stamp token answers, with the agent record and AI originals on", () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    for (const kind of [...ANSWERED, ...TOKEN_SAVES]) expect(isUnanswered(kind), kind).toBe(false);
  });

  it("take in the kinds only the agent record answers while it is off, as it ships", () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "false");
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    for (const kind of RECORD_ONLY) expect(unansweredWhy(kind), kind).toBe(RECORD_OFF_WHY);
    for (const kind of [...ANSWERED.filter((k) => !RECORD_ONLY.includes(k)), ...TOKEN_SAVES]) expect(isUnanswered(kind), kind).toBe(false);
    expect(unansweredWhy("send_time")).toBe(UNANSWERED.send_time);
    // Four journeys Vizzy drafted for Hearth Bakery: no record keeps their stamps, so none reads as unused.
    const drafted = { c: { "canvas.journey": { "canvas.journey": { v0: { none: { made: 4 } } } } } };
    expect(unusedForWeek([drafted, undefined, undefined]).has("canvas.journey")).toBe(false);
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    expect(unansweredWhy("canvas.journey")).toBeNull();
    expect(unusedForWeek([drafted, undefined, undefined]).get("canvas.journey")).toBe(4);
  });

  it("take in the kinds only an approval of their AI original answers while AI originals are off, as they ship", () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "false");
    for (const kind of ORIGINALS_ONLY) expect(unansweredWhy(kind), kind).toBe(ORIGINALS_OFF_WHY);
    // Posts count when they are published, so they stay answered.
    expect(isUnanswered("content_write")).toBe(false);
    for (const kind of ORIGINALS_ONLY) expect(Object.prototype.hasOwnProperty.call(UNANSWERED, kind), kind).toBe(false);
    // Three articles Hearth Bakery approved with no AI original kept: none reads as unused.
    const written = { c: { blog_write: { blog_write: { v0: { none: { made: 3 } } } } } };
    expect(unusedForWeek([written, undefined, undefined]).has("blog_write")).toBe(false);
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "true");
    expect(unansweredWhy("blog_write")).toBeNull();
    expect(unusedForWeek([written, undefined, undefined]).get("blog_write")).toBe(3);
  });

  it("let a kind whose draft is kept leave the list only while drafts are kept, as they ship off", () => {
    // Each is one a pair counts, so on this switch nothing else answers it.
    for (const kind of DRAFTS_KEPT) {
      expect(Object.prototype.hasOwnProperty.call(UNANSWERED, kind), kind).toBe(true);
      expect((AI_DRAFT_KINDS as readonly string[]).includes(kind), kind).toBe(true);
      expect(COUNTED_HERE[kind as keyof typeof COUNTED_HERE], kind).toBe(true);
    }
    // And every kind a pair counts is on the list, so none counts answers while it reads as unanswered.
    for (const kind of AI_DRAFT_KINDS) if (COUNTED_HERE[kind]) expect(DRAFTS_KEPT, kind).toContain(kind);
    // Five journeys Hearth Bakery generated: unanswered while drafts aren't kept, unused counted once they are.
    const generated = { c: { journeys: { journeys: { v0: { none: { made: 5 } } } } } };
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(unansweredWhy("journeys")).toBe(UNANSWERED.journeys);
    expect(unusedForWeek([generated, undefined, undefined]).has("journeys")).toBe(false);
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
    expect(unansweredWhy("journeys")).toBeNull();
    expect(unusedForWeek([generated, undefined, undefined]).get("journeys")).toBe(5);
    // The wizard's angle too: kept by an id the wizard sends back, so Create can say it was this one.
    expect(unansweredWhy("content_angle")).toBeNull();
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    expect(unansweredWhy("content_angle")).toBe(UNANSWERED.content_angle);
  });

  it("list every kind the agent record answers at its transition and no other path does", () => {
    // Vizzy's notes count no made while the record is off; the product map counts none at all.
    const elsewhere: Partial<Record<LoopKind, string>> = { vizzy_chat: "brand notes", product_map: "no made" };
    const transition = [...new Set(SOURCES.filter((l) => l.countsAt === "transition").map((l) => l.loop as LoopKind))];
    expect([...RECORD_ONLY].sort()).toEqual(transition.filter((k) => !elsewhere[k]).sort());
    // Each is answered once the record is on, so none sits in UNANSWERED for good.
    for (const kind of RECORD_ONLY) expect(Object.prototype.hasOwnProperty.call(UNANSWERED, kind), kind).toBe(false);
  });

  it("take in what Publishers count made, which nothing a person does answers", () => {
    for (const kind of ["publisher_site", "publisher_articles"] as const) {
      expect(isUnanswered(kind), kind).toBe(true);
      expect(unansweredWhy(kind), kind).toBe(UNANSWERED[kind]);
    }
    // So a week of reads counted made never reads as unused, while a kind a person answers does.
    const made = (kind: string, n: number) => ({ [kind]: { [kind]: { v0: { none: { made: n } } } } });
    const week = { c: { ...made("publisher_articles", 12), ...made("publisher_site", 4), ...made("content_write", 2) } };
    const unused = unusedForWeek([week]);
    expect(unused.has("publisher_articles")).toBe(false);
    expect(unused.has("publisher_site")).toBe(false);
    expect(unused.get("content_write")).toBe(2);
  });

  it("say why in house style", () => {
    for (const [kind, why] of Object.entries({ ...UNANSWERED, record_off: RECORD_OFF_WHY, originals_off: ORIGINALS_OFF_WHY })) {
      expect(why!.trim().length, kind).toBeGreaterThan(20);
      expect(dashesIn(why!), kind).toEqual([]);
      expect(aiTellsIn(why!), kind).toEqual([]);
    }
  });
});
