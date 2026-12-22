import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deckLanguageChoices, deckLanguagesFor, pickDeckLanguage } from "./deckLanguages";
import { deckLanguagesForVizzy, isRaiseDeckLanguagesEnabled } from "./flags";

/** A made up brand writing in French, with Japanese and Arabic too. */
const FRENCH = { defaultLocale: "fr", supportedLocales: ["fr", "ja", "ar"] };
const ENGLISH_ONLY = { defaultLocale: "en", supportedLocales: [] };

function on() {
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "true");
  vi.stubEnv("RAISE_DECK_LANGUAGES_ENABLED", "true");
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is on only with the Raise kit and content languages on too, and exactly true", () => {
    expect(isRaiseDeckLanguagesEnabled()).toBe(false);
    on();
    expect(isRaiseDeckLanguagesEnabled()).toBe(true);
    vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "false");
    expect(isRaiseDeckLanguagesEnabled()).toBe(false);
    on();
    vi.stubEnv("RAISE_KIT_ENABLED", "");
    expect(isRaiseDeckLanguagesEnabled()).toBe(false);
    on();
    vi.stubEnv("RAISE_DECK_LANGUAGES_ENABLED", "TRUE");
    expect(isRaiseDeckLanguagesEnabled()).toBe(false);
  });

  it("tells Vizzy 1 while on, empty while its deck tools are on and this isn't, and nothing without them", () => {
    expect(deckLanguagesForVizzy()).toBeUndefined();
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    expect(deckLanguagesForVizzy()).toBe("");
    on();
    expect(deckLanguagesForVizzy()).toBe("1");
  });
});

describe("the languages a deck can be in", () => {
  it("are the brand's, its default first, and English always", () => {
    expect(deckLanguagesFor(FRENCH)).toEqual(["fr", "ja", "ar", "en"]);
    expect(deckLanguagesFor({ defaultLocale: "de", supportedLocales: ["en"] })).toEqual(["de", "en"]);
    expect(deckLanguagesFor(null)).toEqual(["en"]);
  });

  it("offer New deck nothing while off or when the brand only writes English", () => {
    expect(deckLanguageChoices(FRENCH)).toBeNull();
    on();
    expect(deckLanguageChoices(ENGLISH_ONLY)).toBeNull();
    expect(deckLanguageChoices(null)).toBeNull();
    expect(deckLanguageChoices(FRENCH)).toEqual([
      { code: "fr", name: "French", isDefault: true },
      { code: "ja", name: "Japanese", isDefault: false },
      { code: "ar", name: "Arabic", isDefault: false },
      { code: "en", name: "English", isDefault: false },
    ]);
  });

  it("make every deck English while off, whatever is asked", () => {
    expect(pickDeckLanguage(FRENCH, "ja")).toEqual({ ok: true, language: "en" });
    expect(pickDeckLanguage(FRENCH, "zz")).toEqual({ ok: true, language: "en" });
    for (const odd of [42, { code: "fr" }, "x".repeat(200)]) expect(pickDeckLanguage(FRENCH, odd)).toEqual({ ok: true, language: "en" });
  });

  it("start on the brand's default, take one it offers, and refuse any other with the list", () => {
    on();
    expect(pickDeckLanguage(FRENCH, undefined)).toEqual({ ok: true, language: "fr" });
    expect(pickDeckLanguage(FRENCH, "")).toEqual({ ok: true, language: "fr" });
    expect(pickDeckLanguage(FRENCH, "ja")).toEqual({ ok: true, language: "ja" });
    expect(pickDeckLanguage(FRENCH, " en-US ")).toEqual({ ok: true, language: "en" });
    for (const odd of [42, { code: "fr" }, "x".repeat(200)]) expect(pickDeckLanguage(FRENCH, odd)).toMatchObject({ ok: false });
    expect(pickDeckLanguage(FRENCH, "EN")).toEqual({ ok: true, language: "en" });
    expect(pickDeckLanguage(FRENCH, "de")).toEqual({ ok: false, offered: ["fr", "ja", "ar", "en"] });
    expect(pickDeckLanguage(FRENCH, "klingon")).toEqual({ ok: false, offered: ["fr", "ja", "ar", "en"] });
  });
});
