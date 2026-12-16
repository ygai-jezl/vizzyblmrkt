import { afterEach, describe, expect, it, vi } from "vitest";
import { SWITCH_NAMES } from "@/lib/switches/names";
import { isBlogEditorialEnabled } from "@/lib/content/blog/flags";
import {
  isBrandNotesChatEnabled,
  isBrandNotesEnabled,
  isBrandNotesQuestionsEnabled,
  isBrandNotesQuestionsUiEnabled,
  isBrandNotesRestEnabled,
  isBrandNotesRestUiEnabled,
} from "./flags";

afterEach(() => vi.unstubAllEnvs());

const SWITCHES = [
  "CREATE_BLOG_EDITORIAL_ENABLED",
  "BRAND_NOTES_ENABLED",
  "NEXT_PUBLIC_BRAND_NOTES_ENABLED",
  "BRAND_NOTES_CHAT_ENABLED",
  "BRAND_NOTES_QUESTIONS_ENABLED",
  "NEXT_PUBLIC_BRAND_NOTES_QUESTIONS_ENABLED",
  "BRAND_NOTES_REST_ENABLED",
  "NEXT_PUBLIC_BRAND_NOTES_REST_ENABLED",
];

describe("the switches for editorial articles and What we've seen", () => {
  it("the editorial writer needs the CITABLE blog hub, and Vizzy's notes need the notes", () => {
    vi.stubEnv("CREATE_BLOG_EDITORIAL_ENABLED", "true");
    vi.stubEnv("BRAND_NOTES_CHAT_ENABLED", "true");
    expect([isBlogEditorialEnabled(), isBrandNotesChatEnabled()]).toEqual([false, false]);
    vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
    vi.stubEnv("BRAND_NOTES_ENABLED", "true");
    expect([isBlogEditorialEnabled(), isBrandNotesEnabled(), isBrandNotesChatEnabled()]).toEqual([true, true, true]);
  });

  it("open questions need the notes, on the server and in the browser", () => {
    vi.stubEnv("BRAND_NOTES_QUESTIONS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_QUESTIONS_ENABLED", "true");
    expect([isBrandNotesQuestionsEnabled(), isBrandNotesQuestionsUiEnabled()]).toEqual([false, false]);
    vi.stubEnv("BRAND_NOTES_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_ENABLED", "true");
    expect([isBrandNotesQuestionsEnabled(), isBrandNotesQuestionsUiEnabled()]).toEqual([true, true]);
    vi.stubEnv("BRAND_NOTES_QUESTIONS_ENABLED", "yes");
    expect(isBrandNotesQuestionsEnabled()).toBe(false);
  });

  it("resting notes need the open questions, on the server and in the browser", () => {
    vi.stubEnv("BRAND_NOTES_REST_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_REST_ENABLED", "true");
    vi.stubEnv("BRAND_NOTES_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_ENABLED", "true");
    expect([isBrandNotesRestEnabled(), isBrandNotesRestUiEnabled()]).toEqual([false, false]);
    vi.stubEnv("BRAND_NOTES_QUESTIONS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_QUESTIONS_ENABLED", "true");
    expect([isBrandNotesRestEnabled(), isBrandNotesRestUiEnabled()]).toEqual([true, true]);
    vi.stubEnv("BRAND_NOTES_REST_ENABLED", "yes");
    expect(isBrandNotesRestEnabled()).toBe(false);
  });

  it("are in the switch list, off until a deployment turns them on, like every switch", () => {
    for (const v of SWITCHES) {
      expect(SWITCH_NAMES, v).toContain(v);
    }
  });
});
