import { describe, expect, it } from "vitest";
import { suggestNewsletterHome } from "./pick";

describe("which programme to suggest as the newsletter", () => {
  it("is none when no programme has a newsletter hub", () => {
    expect(suggestNewsletterHome([])).toBeNull();
    expect(suggestNewsletterHome([{ id: "a", name: "A", newsletterHubs: 0, newestAt: null }])).toBeNull();
  });

  it("is the one with the newest newsletter hub, then more hubs, then the name", () => {
    expect(
      suggestNewsletterHome([
        { id: "old", name: "Old", newsletterHubs: 9, newestAt: "2026-10-01T00:00:00.000Z" },
        { id: "new", name: "New", newsletterHubs: 1, newestAt: "2026-12-01T00:00:00.000Z" },
      ]),
    ).toBe("new");
    const same = "2026-12-01T00:00:00.000Z";
    expect(
      suggestNewsletterHome([
        { id: "few", name: "A", newsletterHubs: 1, newestAt: same },
        { id: "many", name: "B", newsletterHubs: 3, newestAt: same },
      ]),
    ).toBe("many");
    expect(
      suggestNewsletterHome([
        { id: "b", name: "Beta", newsletterHubs: 1, newestAt: same },
        { id: "a", name: "Alpha", newsletterHubs: 1, newestAt: same },
      ]),
    ).toBe("a");
  });
});
