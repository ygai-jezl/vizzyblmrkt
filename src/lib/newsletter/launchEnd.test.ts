import { describe, expect, it } from "vitest";
import { launchEnd, launchNewsletterRow, launchWhatsNewMoved } from "./launchEnd";
import { LAUNCH_WORDS } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

const listed = { newsletter: { id: "ws_nl", name: "Acme weekly", listed: true } };
const unlisted = { newsletter: { id: "ws_nl", name: "Acme weekly", listed: false } };
const none = { newsletter: null };

describe("launchEnd", () => {
  it("with the switch off, keeps the old words and the launch's What's new picker", () => {
    expect(launchEnd(null)).toEqual({
      addTo: "Then add them to the weekly newsletter",
      handoff: "Weekly newsletter",
      subscribe: "Subscribe to the weekly newsletter",
      whatsNew: true,
      note: null,
    });
    expect(launchEnd(undefined).whatsNew).toBe(true);
  });

  it("names the newsletter and says it sends to this list", () => {
    expect(launchEnd(listed)).toEqual({
      addTo: "Then add them to Acme weekly",
      handoff: "Acme weekly",
      subscribe: "Subscribe to Acme weekly",
      whatsNew: false,
      note: { text: "Acme weekly sends to this list, so they get every issue.", link: { label: LAUNCH_WORDS.openThisWeek, href: "/admin/workspace/ws_nl/weekly" } },
    });
  });

  it("says when the newsletter doesn't send to this list yet, with its Settings", () => {
    const end = launchEnd(unlisted);
    expect(end.addTo).toBe("Then add them to Acme weekly");
    expect(end.whatsNew).toBe(false);
    expect(end.note).toEqual({ text: LAUNCH_WORDS.notListed("Acme weekly"), link: { label: LAUNCH_WORDS.settings, href: "/admin/workspace/ws_nl/settings" } });
  });

  it("with no newsletter yet, keeps the old words, drops the picker and points to Content", () => {
    const end = launchEnd(none);
    expect(end.addTo).toBe(LAUNCH_WORDS.addToWeekly);
    expect(end.whatsNew).toBe(false);
    expect(end.note).toEqual({ text: LAUNCH_WORDS.noNewsletter, link: { label: LAUNCH_WORDS.goToContent, href: "/admin/workspace" } });
  });
});

describe("launchWhatsNewMoved", () => {
  it("is nothing with the switch off, and points to the newsletter's Settings with it on", () => {
    expect(launchWhatsNewMoved(null)).toBeNull();
    expect(launchWhatsNewMoved(listed)).toEqual({ text: LAUNCH_WORDS.whatsNewMoved("Acme weekly"), link: { label: LAUNCH_WORDS.settings, href: "/admin/workspace/ws_nl/settings" } });
    expect(launchWhatsNewMoved(none)?.link.href).toBe("/admin/workspace");
  });
});

describe("launchNewsletterRow", () => {
  it("shows the sends when there are some, and what to do when the list isn't ticked or there's no newsletter", () => {
    expect(launchNewsletterRow(listed, "2 sent")).toEqual({ title: "Acme weekly", line: "2 sent", action: { label: LAUNCH_WORDS.openThisWeek, href: "/admin/workspace/ws_nl/weekly" } });
    expect(launchNewsletterRow(listed, null).line).toBe(LAUNCH_WORDS.listed("Acme weekly"));
    expect(launchNewsletterRow(unlisted, "2 sent")).toEqual({ title: "Acme weekly", line: LAUNCH_WORDS.notListed("Acme weekly"), action: { label: LAUNCH_WORDS.settings, href: "/admin/workspace/ws_nl/settings" } });
    expect(launchNewsletterRow(none, null)).toEqual({ title: LAUNCH_WORDS.weekly, line: LAUNCH_WORDS.noNewsletter, action: { label: LAUNCH_WORDS.goToContent, href: "/admin/workspace" } });
  });
});

describe("LAUNCH_WORDS", () => {
  it("keeps the house style", () => {
    const n = "Acme weekly";
    for (const w of [LAUNCH_WORDS.addTo(n), LAUNCH_WORDS.subscribeTo(n), LAUNCH_WORDS.listed(n), LAUNCH_WORDS.notListed(n), LAUNCH_WORDS.noNewsletter, LAUNCH_WORDS.whatsNewMoved(n)]) {
      expect(dashesIn(w)).toEqual([]);
      expect(aiTellsIn(w)).toEqual([]);
    }
  });
});
