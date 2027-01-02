import { describe, expect, it } from "vitest";
import { createHubs } from "./createHub";
import { CREATE_WORDS, ISSUES_WORDS } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

const NL = { id: "ws_nl", name: "Acme weekly" };

describe("createHubs", () => {
  it("with the switch off, offers both hubs and the What's new picker, as before", () => {
    expect(createHubs(null, false)).toEqual({ hubs: ["newsletter", "blog"], defaultHub: "newsletter", whatsNewPick: true, note: null });
    expect(createHubs(null, true).defaultHub).toBe("blog");
  });

  it("in another programme, offers a blog only and points to the newsletter's This week", () => {
    const hubs = createHubs({ here: false, newsletter: NL }, false);
    expect(hubs.hubs).toEqual(["blog"]);
    expect(hubs.defaultHub).toBe("blog");
    expect(hubs.whatsNewPick).toBe(false);
    expect(hubs.note).toEqual({
      text: "Newsletter issues are written in Acme weekly, from its This week page.",
      link: { label: CREATE_WORDS.openThisWeek, href: "/admin/workspace/ws_nl/weekly" },
    });
  });

  it("with no newsletter yet, says to make it on Content", () => {
    const hubs = createHubs({ here: false, newsletter: null }, false);
    expect(hubs.hubs).toEqual(["blog"]);
    expect(hubs.note).toEqual({ text: CREATE_WORDS.noNewsletter, link: { label: CREATE_WORDS.goToContent, href: "/admin/workspace" } });
  });

  it("in the newsletter, keeps both hubs but drops the picker: the sections come from its Settings", () => {
    const hubs = createHubs({ here: true, newsletter: NL }, false);
    expect(hubs.hubs).toEqual(["newsletter", "blog"]);
    expect(hubs.defaultHub).toBe("newsletter");
    expect(hubs.whatsNewPick).toBe(false);
    expect(hubs.note).toEqual({ text: CREATE_WORDS.fromSettings, link: { label: CREATE_WORDS.settings, href: "/admin/workspace/ws_nl/settings" } });
    expect(createHubs({ here: true, newsletter: NL }, true).defaultHub).toBe("blog");
  });

  it("offers a LinkedIn post on its own last, wherever it is, and never ticks it first", () => {
    for (const view of [null, { here: true, newsletter: NL }, { here: false, newsletter: NL }, { here: false, newsletter: null }]) {
      const before = createHubs(view, false);
      const hubs = createHubs(view, false, true);
      expect(hubs).toEqual({ ...before, hubs: [...before.hubs, "linkedin"] });
    }
  });

  it("offers a press release after everything else, wherever it is, and never ticks it first", () => {
    for (const view of [null, { here: true, newsletter: NL }, { here: false, newsletter: NL }, { here: false, newsletter: null }]) {
      for (const ownPosts of [false, true]) {
        const before = createHubs(view, false, ownPosts);
        expect(createHubs(view, false, ownPosts, true)).toEqual({ ...before, hubs: [...before.hubs, "press_release"] });
      }
    }
  });

  it("keeps the house style in its words", () => {
    const words = [CREATE_WORDS.elsewhere("Acme weekly"), CREATE_WORDS.noNewsletter, CREATE_WORDS.fromSettings, CREATE_WORDS.blogOrEbook, CREATE_WORDS.openThisWeek, CREATE_WORDS.goToContent, ...Object.values(ISSUES_WORDS)];
    for (const w of words) {
      expect(dashesIn(w)).toEqual([]);
      expect(aiTellsIn(w)).toEqual([]);
    }
  });
});
