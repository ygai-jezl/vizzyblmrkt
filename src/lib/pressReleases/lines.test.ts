import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locale";
import { releaseLine, type ReleaseLine } from "./lines";
import { leadOf } from "./text";

/** The few words of a release that aren't the brand's own, in every language it can be written in. */

const PLACES: Record<ReleaseLine, string[]> = { lead: ["date", "place"], quote: ["words"], said: ["person", "role"], about: ["name"], contact: [] };
const codes = LOCALES.map(({ code }) => code);

describe("a release's own words", () => {
  it("are there in every language a brand can choose, with a place for each of the brand's", () => {
    for (const code of codes) for (const [line, places] of Object.entries(PLACES)) expect([...releaseLine(code, line as ReleaseLine).matchAll(/\{(\w+)\}/g)].map(([, place]) => place).sort(), `${code} ${line}`).toEqual(places);
  });

  it("are English in English alone", () => {
    for (const line of ["about", "contact"] as const) {
      const english = codes.filter((code) => releaseLine(code, line) === releaseLine("en", line));
      expect(english, line).toEqual(["en"]);
    }
  });

  it("have the brand's put in, and are English for a language nobody can choose", () => {
    expect([releaseLine("nl", "about", { name: "Wrenfold" }), releaseLine("ko", "about", { name: "Wrenfold" }), releaseLine("pt-BR", "about", { name: "Wrenfold" })]).toEqual(["Over Wrenfold", "Wrenfold 소개", "Sobre Wrenfold"]);
    expect(releaseLine("xx", "about", { name: "Wrenfold" })).toBe("About Wrenfold");
  });

  it("end the first line with one full stop", () => {
    for (const language of codes) expect(leadOf({ place: "Hexley", date: "2027-02-03", language }), language).toMatch(/[^.。][.。]$/);
  });
});
