import { describe, expect, it } from "vitest";
import type { RaiseBriefAnswers, SectorKey } from "@/lib/types/raiseBrief";
import type { FieldValue, FieldValues, RecordField } from "@/lib/types/recordField";
import { judge } from "./judge";
import { factFields, investorSays } from "./roles";

/**
 * What the panel says of one firm's own words, beside what a person would say of them. A firm is ruled
 * out only by words that leave no doubt, and what nobody can be sure of is shown as the list has it.
 * Made-up lists only.
 */

const BRIEF: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "running" };

/** A firm's list by its headings. A list of words is a choice list's options, as a paste before amounts were kept whole made them. */
function on(row: Record<string, string | string[]>, over: Partial<RaiseBriefAnswers>) {
  const cells = Object.entries(row).map(([label, value], i) => {
    const options = Array.isArray(value) ? value.map((o, j) => ({ id: `opt_${j}`, label: o })) : null;
    const field = { id: `fld_${i}`, key: `f_${i}`, label, type: options ? "multi_select" : "text", object: "company", archivedAt: null, ...(options ? { options } : {}) } as unknown as RecordField;
    return { field, value: (options ? options.map((o) => o.id) : value) as FieldValue };
  });
  const values = Object.fromEntries(cells.map((c) => [c.field.key, c.value])) as FieldValues;
  const checks = judge(investorSays(factFields(cells.map((c) => c.field), "company"), values), { ...BRIEF, ...over });
  return Object.fromEntries(Object.entries(checks).map(([k, c]) => [k, c.says === null ? c.verdict : `${c.verdict}: ${c.says}`]));
}

const round = (stage: string, asked: RaiseBriefAnswers["round"]) => on({ Stage: stage }, { round: asked }).round;
const sector = (words: string | string[], ...sectors: SectorKey[]) => on({ Sector: words }, { sectors }).sector;
const country = (words: string, asked: string, heading = "Geography") => on({ [heading]: words }, { country: asked }).country;
const cheque = (row: Record<string, string | string[]>, amount: number, currency: string) => on(row, { amount, currency }).cheque;
const idea = (stage: string) => on({ Stage: stage }, { stage: "idea" }).idea;

describe("what a list leaves out", () => {
  it.each<[string, SectorKey, string]>([
    ["Generalist (no crypto, biotech, hardware)", "making", "out: Not Manufacturing and hardware"],
    ["Generalist (no crypto, biotech, hardware)", "home", "fits: Any sector (no crypto, biotech, hardware)"],
    ["Sector agnostic except biotech, real estate and gambling", "property", "out: Not Property"],
    ["Anything but fintech", "money", "out: Not Money and finance"],
    ["Anything but crypto", "home", "fits: Any sector (except crypto)"],
    // Known, and none of the 24.
    ["Anything but gambling", "home", "fits: Any sector (except gambling)"],
    ["Gambling, Gaming", "home", "unknown: Says Gaming, Gambling"],
    ["Sector agnostic. We don't do fintech.", "money", "out: Not Money and finance"],
    ["Sector agnostic. We don\u2019t do fintech.", "money", "out: Not Money and finance"],
  ])("is all that comes after except, no or but: %s, for %s", (words, asked, says) => {
    expect(sector(words, asked)).toBe(says);
  });

  it("is read the same from a choice list cut at its commas", () => {
    const cut = ["Generalist (no crypto", "biotech", "hardware)"];
    expect(sector(cut, "making")).toBe("out: Not Manufacturing and hardware");
    expect(sector(cut, "home")).toBe("fits: Any sector (no crypto, biotech, hardware)");
  });

  it("goes on after a comma in a round's and a country's list too", () => {
    expect(round("Any stage except pre-seed, seed", "seed")).toBe("out: Not Seed");
    expect(country("Global except China, US", "US")).toBe("out: Not United States");
    expect(country("Global except China, US", "GB")).toBe("fits: Anywhere (except China, US)");
    expect(country("Europe excluding UK, Ireland", "IE")).toBe("out: Not Ireland");
    expect(country("Europe excluding UK, Ireland", "FR")).toBe("fits: Europe (excluding UK, Ireland)");
  });

  it("is in doubt after no and a comma, so the firm isn't said to take it", () => {
    // Nobody can tell whether "no biotech, hardware" backs hardware.
    expect(sector("Sector agnostic, no biotech, hardware or crypto", "making")).toBe("unknown: Says hardware or crypto, no biotech");
    expect(sector("Sector agnostic, no biotech, hardware or crypto", "home")).toBe("fits: Any sector (no biotech)");
    expect(country("Global, not US, Canada", "CA")).toBe("unknown: Says Canada, not US");
  });

  it.each<[string, SectorKey, string]>([
    ["Sector agnostic (no alcohol, tobacco or gambling)", "food_drink", "fits: Any sector (no alcohol, tobacco or gambling)"],
    ["Generalist, no biotech", "health", "fits: Any sector (no biotech)"],
    ["Sector agnostic, no crypto", "money", "fits: Any sector (no crypto)"],
  ])("rules nobody out when it is only a part of their sector: %s, for %s", (words, asked, says) => {
    expect(sector(words, asked)).toBe(says);
  });

  it.each([
    ["UK (outside London)", "GB", "fits: United Kingdom (outside London)"],
    ["US (excl. California)", "US", "fits: United States (excl. California)"],
    ["Germany except Berlin", "DE", "fits: Germany (except Berlin)"],
    ["India excluding Bangalore", "IN", "fits: India (excluding Bangalore)"],
    ["Canada (excl. Quebec)", "CA", "fits: Canada (excl. Quebec)"],
  ])("rules no country out when it is only a part of it: %s", (words, asked, says) => {
    expect(country(words, asked)).toBe(says);
  });

  it("rules out a business in two sectors by either one", () => {
    expect(sector("B2B SaaS, no fintech", "software", "money")).toBe("out: Not Money and finance");
    expect(sector("B2B SaaS, no fintech", "software")).toBe("fits: Software (no fintech)");
  });

  it("isn't what comes after but when that is what a firm likes", () => {
    expect(sector("Sector agnostic but likes climate", "climate")).toBe("fits: Sector agnostic but likes climate");
    expect(sector("Sector agnostic but likes climate", "home")).toBe("fits: Any sector");
    expect(sector("All sectors but prefers climate", "climate")).toBe("fits: All sectors but prefers climate");
  });

  it("is never about what a firm doesn't ask for", () => {
    expect(round("Pre-seed & Seed (no revenue required)", "seed")).toBe("fits: Seed");
    expect(idea("Pre-seed (we don't do idea stage)")).toBe("out: Doesn't back ideas");
  });
});

describe("a word nobody here knows", () => {
  it.each<[string, SectorKey, string]>([
    ["Health and other sectors", "home", "unknown: Says Health and other sectors"],
    ["Fintech & others", "home", "unknown: Says Fintech & others"],
    ["Fintech & others", "money", "fits: Fintech & others"],
  ])("can add a fit, and never rules a firm out: %s, for %s", (words, asked, says) => {
    expect(sector(words, asked)).toBe(says);
  });

  it("is nothing when it only says there is nothing to say", () => {
    for (const none of ["N/A", "TBC", "None", "Unknown", "-"]) expect([none, sector(none, "home"), round(none, "series_a")]).toEqual([none, "unknown", "unknown"]);
    expect(round("Seed, N/A", "series_a")).toBe("out: Seed");
  });
});

describe("a word for many sectors", () => {
  it.each<[string, SectorKey, string]>([
    ["Technology", "education", "unknown: Says Technology"],
    ["Tech", "health", "unknown: Says Tech"],
    ["Tech", "shops", "unknown: Says Tech"],
    ["Tech", "home", "out: Tech"],
    ["B2B, Enterprise", "climate", "unknown: Says B2B, Enterprise"],
    ["Consumer", "home", "fits: Consumer"],
    ["Consumer", "health", "unknown: Says Consumer"],
    ["Impact", "home", "unknown: Says Impact"],
  ])("fits what it plainly means, and rules out nothing it can mean: %s, for %s", (words, asked, says) => {
    expect(sector(words, asked)).toBe(says);
  });
});

describe("a part of a sector", () => {
  it.each<[string, SectorKey, string]>([
    ["Crypto", "money", "fits: Crypto"],
    ["Oil & Gas", "climate", "fits: Oil & Gas"],
    ["Non-alcoholic drinks", "food_drink", "fits: Non-alcoholic drinks"],
    ["Cloud kitchens", "food_drink", "fits: Cloud kitchens"],
    ["Fish and chips", "food_drink", "fits: Fish and chips"],
    ["Social & environmental impact", "good_causes", "fits: Social & environmental impact"],
    ["Social & environmental impact", "games_media", "out: Social & environmental impact"],
  ])("is shown in the list's own words, so a founder can judge it: %s, for %s", (words, asked, says) => {
    expect(sector(words, asked)).toBe(says);
  });
});

describe("all of a place", () => {
  it.each([
    ["Anywhere in the UK", "GB", "fits: United Kingdom"],
    ["Anywhere in the UK", "DE", "out: United Kingdom"],
    ["US (all states)", "GB", "out: United States"],
    ["All of Europe", "US", "out: Europe"],
    ["All India", "GB", "out: India"],
    ["UK (all regions)", "US", "out: United Kingdom"],
    ["Open to US companies", "GB", "out: United States"],
    ["Anywhere", "GB", "fits: Anywhere"],
    ["UK & International", "US", "unknown: Says United Kingdom, UK & International"],
  ])("is that place, and not the world: %s, for %s", (words, asked, says) => {
    expect(country(words, asked)).toBe(says);
  });
});

describe("a place's letters", () => {
  it.each(["CA", "MA", "GA", "CO", "IL", "PA"])("are a state's as often as a country's, so nothing is said of %s by itself", (letters) => {
    expect(country(letters, "US")).toBe(`unknown: Says ${letters}`);
  });

  it.each([
    ["TX, CA, NY", "US", "fits: TX, CA, NY"],
    ["TX, CA, NY", "CA", "out: TX, CA, NY"],
    ["US, CA", "CA", "fits: Canada"],
    ["US + CA", "CA", "fits: Canada"],
    ["UK, DE, FR", "DE", "fits: Germany"],
    ["Perth, WA", "AU", "fits: Perth, WA"],
    ["Chennai, TN", "IN", "fits: Chennai, TN"],
    ["Paris, TX", "US", "fits: Paris, TX"],
    ["Paris, TX", "FR", "out: Paris, TX"],
    ["Casablanca, MA", "MA", "fits: Morocco"],
    ["UK, NA", "US", "fits: North America"],
    ["NA", "US", "unknown: Says NA"],
    ["UK & ROI", "IE", "fits: Ireland"],
    ["Australia & NZ", "NZ", "fits: New Zealand"],
  ])("are read by what is beside them: %s, for %s", (words, asked, says) => {
    expect(country(words, asked)).toBe(says);
  });

  it("say where a firm is the same way", () => {
    expect(country("Perth, WA", "GB", "HQ")).toBe("unknown: Based in Australia");
    expect(country("Birmingham, AL", "GB", "HQ")).toBe("unknown: Based in the United States");
    expect(country("NA", "GB", "HQ")).toBe("unknown");
  });
});

describe("a part of the world, or of a country", () => {
  it.each([
    ["New England", "US", "fits: New England"],
    ["New England", "GB", "out: New England"],
    ["North & South America", "US", "fits: Americas"],
    ["Central Europe", "DE", "fits: Central Europe"],
    ["Central Europe", "GB", "unknown: Says Central Europe"],
    ["Continental Europe", "GB", "out: Continental Europe"],
    ["SE Asia", "IN", "out: Southeast Asia"],
    ["N. Ireland", "GB", "fits: N. Ireland"],
    ["N. Ireland", "IE", "out: N. Ireland"],
    ["North West England", "GB", "fits: North West England"],
    ["East Africa", "KE", "unknown: Says East Africa"],
  ])("is read whole: %s, for %s", (words, asked, says) => {
    expect(country(words, asked)).toBe(says);
  });
});

describe("a range of rounds", () => {
  it.each<[string, RaiseBriefAnswers["round"], string]>([
    ["Early and growth stage", "pre_seed", "fits: Early and growth stage"],
    ["Seed to A", "series_a", "fits: Seed to A"],
    ["Pre-seed to A", "seed", "fits: Pre-seed to A"],
    ["From Seed", "series_a", "fits: From Seed"],
    ["From Seed", "pre_seed", "out: From Seed"],
    ["Start-ups and scale-ups", "pre_seed", "fits: Start-ups and scale-ups"],
    ["Mid to late stage", "pre_seed", "out: Mid to late stage"],
    ["Venture to growth", "pre_seed", "unknown: Says Venture to growth"],
    ["Before Series A", "seed", "fits: Before Series A"],
    ["Before Series A", "series_a", "out: Before Series A"],
    ["Under Series A", "pre_seed", "fits: Under Series A"],
    ["Not before Series A", "seed", "out: Not Seed"],
    ["Not before Series A", "series_a", "unknown: Says Not before Series A"],
    ["Nothing before Seed", "pre_seed", "out: Not Pre-seed"],
  ])("is read from one end to the other: %s, for %s", (words, asked, says) => {
    expect(round(words, asked)).toBe(says);
  });

  it("says nothing of ideas unless the list does", () => {
    expect([idea("Start-ups and scale-ups"), idea("Post-MVP"), idea("Beyond idea stage")]).toEqual(["unknown", "out: Doesn't back ideas", "out: Doesn't back ideas"]);
  });
});

describe("a cheque", () => {
  it("cut in two by an older paste isn't read, and one kept whole is", () => {
    expect(cheque({ "Cheque size": ["$1", "000"] }, 300_000, "USD")).toBe("unknown");
    expect(cheque({ "First cheque minimum": ["$500", "000"], "First cheque maximum": ["$2", "000"] }, 300_000, "USD")).toBe("unknown");
    expect(cheque({ "Cheque size": ["$500", "000 - $2", "000"] }, 300_000, "USD")).toBe("unknown");
    expect(cheque({ "Cheque size": ["$1,000,000"] }, 300_000, "USD")).toBe("out: $1,000,000");
    expect(cheque({ "Cheque size": ["£25k", "£50k"] }, 250_000, "GBP")).toBe("fits: £25,000 to £50,000");
  });

  it.each<[Record<string, string>, number, string, string]>([
    [{ "Min cheque (£k)": "1000", "Max cheque (£k)": "5000" }, 300_000, "GBP", "out: £1,000,000 to £5,000,000"],
    [{ "Cheque size (£k)": "500-2000" }, 300_000, "GBP", "out: £500,000 to £2,000,000"],
    [{ "Cheque size (£000)": "1,500" }, 300_000, "GBP", "out: £1,500,000"],
    [{ "Cheque size": "$1,000K - $5,000K" }, 300_000, "USD", "out: $1,000,000 to $5,000,000"],
    [{ "Cheque size": "₹50L - ₹2Cr" }, 10_000_000, "INR", "fits: ₹50,00,000 to ₹2,00,00,000"],
    [{ "Cheque size": "€500k - €2mln" }, 100_000, "EUR", "out: €500,000 to €2,000,000"],
    [{ "Cheque size": "Up to £250k (SEIS), up to £2m (EIS)" }, 150_000, "GBP", "fits: Up to £2,000,000"],
    [{ "Cheque size": "£0 - £250k" }, 150_000, "GBP", "fits: Up to £250,000"],
    [{ "Cheque size": "2024 fund: £500k-£1m" }, 250_000, "GBP", "out: £500,000 to £1,000,000"],
  ])("is read in the units its list or its heading gives: %j", (row, amount, currency, says) => {
    expect(cheque(row, amount, currency)).toBe(says);
  });
});
