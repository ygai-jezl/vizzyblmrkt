import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "@/lib/audience/personTimelineView";
import { dotClass, EntryBody } from "./PersonTimeline";

// A timeline entry's words (ADR-0032): a voice chat's AI summary, which the server sends to admins
// only, shows above their Read the conversation. Made-up words.
const chat: TimelineEntry = {
  id: "voice:su1",
  at: "2026-11-30T09:00:00.000Z",
  kind: "voice_chat",
  text: "Voice chat on the Spring sale sign-up page",
  detail: "Grows herbs on a balcony.",
  signupId: "su1",
} as TimelineEntry;
const html = (entry: TimelineEntry, canEdit: boolean) => renderToStaticMarkup(createElement(EntryBody, { entry, canEdit, onRead: () => undefined }));

describe("a timeline entry", () => {
  it("shows an admin a voice chat's summary and Read the conversation", () => {
    const out = html(chat, true);
    expect(out).toContain("Grows herbs on a balcony.");
    expect(out).toContain("Read the conversation");
    expect(out.indexOf("Grows herbs")).toBeLessThan(out.indexOf("Read the conversation"));
  });

  it("shows a member what happened only, since their entry comes with no summary", () => {
    const out = html({ ...chat, detail: null }, false);
    expect(out).toContain("Voice chat on the Spring sale sign-up page");
    expect(out).not.toContain("Read the conversation");
    expect(out).not.toContain("herbs");
  });
});

describe("a timeline entry's dot", () => {
  it("is red for a consent entry that withdrew or stopped email, green for an agreement", () => {
    expect(dotClass({ kind: "consent", stopped: true })).toBe("bg-red-500");
    expect(dotClass({ kind: "consent" })).toBe("bg-green-500");
    expect(dotClass({ kind: "field", stopped: true })).toBe("bg-blue-500");
  });
});
