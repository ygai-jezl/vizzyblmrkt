import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { roomPageHtml } from "./pageHtml";
import type { RoomAskView, RoomPageView } from "./pageView";

// The room page's last line never contradicts the Ask box above it (dev check, 11 Dec): with the box,
// questions go to the box, so the line says only where files open.
const view = (ask: RoomAskView | null): RoomPageView => ({ brand: "Acme", logo: null, name: "Jo Example", firm: null, ready: 1, counted: 2, sections: [], ask });
const ask: RoomAskView = { brand: "Acme", who: "Alex", action: "/room/r-x", privacy: "https://acme.example.test/privacy", days: 180, note: null, thread: [] };
const foot = (html: string) => [...html.matchAll(/<p class="foot">([^<]*)/g)].map((m) => m[1]!.replace(/&#39;/g, "'")).pop();

describe("the room page's last line", () => {
  it("says questions go by email when there is no Ask box", () => {
    expect(foot(roomPageHtml(view(null)))).toBe("Files open in Acme's own tools. Questions go to Acme by email.");
  });

  it("keeps questions by email when the Ask box can't pass a question on (ROOM_QUESTIONS_ENABLED off)", () => {
    // The hand off then says "please ask them": email is the way to.
    expect(foot(roomPageHtml(view(ask)))).toBe("Files open in Acme's own tools. Questions go to Acme by email.");
    expect(foot(roomPageHtml(view({ ...ask, passOn: false })))).toBe("Files open in Acme's own tools. Questions go to Acme by email.");
  });

  it("says only where files open when the Ask box on the page passes questions on", () => {
    const html = roomPageHtml(view({ ...ask, passOn: true }));
    expect(html).not.toContain("Questions go to Acme by email.");
    expect(foot(html)).toBe("Files open in Acme's own tools.");
    expect(dashesIn(foot(html)!)).toEqual([]);
    expect(aiTellsIn(foot(html)!)).toEqual([]);
  });
});
