import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defaultCampaignSettings, withStrategyPick, type CampaignSettings } from "@/lib/admin/campaignSettings";
import { buildSettingsPayload } from "@/lib/admin/campaignSettingsPayload";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { OwnWords } from "@/lib/ideas/audience";

// Who an idea is for and its tone, in Settings (Work task 87): both lists open on the brand's own
// until a person picks, and say what those words are now.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { CampaignSettingsForm } = await import("./CampaignSettingsForm");

const NONE: OwnWords = { audience: null, unread: false, mapOn: true, voice: true };
const settings = (strategy = defaultCampaignSettings().strategy): CampaignSettings => ({ ...defaultCampaignSettings(), waitlistName: "Dog biscuits", strategy });
const html = (initial: CampaignSettings, ownWords: OwnWords) =>
  renderToStaticMarkup(createElement(CampaignSettingsForm, { campaignId: "biscuits", initial, senderConfig: {} as never, ownWords }));

/** One field of the form: its chosen option, and the words under its list. */
function field(page: string, label: string) {
  const at = page.slice(page.indexOf(`>${label}</label>`));
  const list = at.slice(0, at.indexOf("</select>"));
  const after = at.slice(at.indexOf("</select>") + 9);
  const hint = after.startsWith("<p") ? after.slice(0, after.indexOf("</p>")) : "";
  const text = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  return {
    options: [...list.matchAll(/<option[^>]*>([^<]*)</g)].map((m) => text(m[1]!)),
    chosen: text(/<option[^>]* selected=""[^>]*>([^<]*)</.exec(list)?.[1] ?? ""),
    hint: text(hint),
    links: [...hint.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
  };
}
const WHO = "Who it&#x27;s for";

describe("who an idea is for, and its tone, in Settings", () => {
  it("opens on the brand's own when nobody picked, and saving it changes nothing", () => {
    const page = html(settings(), NONE);
    expect(field(page, WHO)).toMatchObject({ chosen: "Use the brand's own words" });
    expect(field(page, WHO).options[0]).toBe("Use the brand's own words");
    expect(field(page, "Tone")).toMatchObject({ chosen: "Use your brand voice", hint: "" });
    expect(field(page, "Tone").options[0]).toBe("Use your brand voice");
    expect(buildSettingsPayload(settings(), [], "").strategy).toEqual({ ...settings().strategy, customToneInstructions: "" });
  });

  it("says whose words we use now, and where to change them", () => {
    const hint = (own: Partial<OwnWords>) => field(html(settings(), { ...NONE, ...own }), WHO);
    expect(hint({ audience: { from: "brand_map", words: ["Dog owners"] } })).toMatchObject({ hint: "Now: Dog owners, from your brand map.", links: ["/admin/brand-kit/map"] });
    expect(hint({ audience: { from: "brand_map", words: ["Dog owners", "Vets"] } }).hint).toBe("Now: Dog owners and Vets, from your brand map.");
    expect(hint({ audience: { from: "brand_map", words: ["Dog owners", "Vets", "Groomers", "Kennels", "Shops"] } }).hint).toBe("Now: Dog owners, Vets, Groomers and 2 more, from your brand map.");
    expect(hint({ audience: { from: "brand_line", words: ["Acme bakes biscuits for dogs."] } })).toMatchObject({
      hint: "Now: the sentence on your brand map, “Acme bakes biscuits for dogs.”",
      links: ["/admin/brand-kit/map"],
    });
  });

  it("says only what it knows when there's nothing to use, and points to the brand map only while there is one", () => {
    expect(field(html(settings(), NONE), WHO)).toMatchObject({
      hint: "Nobody has picked one, and your brand map doesn't say, so what we write leaves it out. Add it there, or pick one here.",
      links: ["/admin/brand-kit/map"],
    });
    expect(field(html(settings(), { ...NONE, unread: true }), WHO)).toMatchObject({
      hint: "We couldn't read your brand map just now, so what we write leaves out who it's for. Reload this page to try again, or pick one here.",
      links: ["/admin/brand-kit/map"],
    });
    expect(field(html(settings(), { ...NONE, mapOn: false }), WHO)).toMatchObject({
      hint: "Nobody has picked one, so what we write leaves it out. Pick one here if you know.",
      links: [],
    });
    expect(field(html(settings(), { ...NONE, voice: false }), "Tone")).toMatchObject({
      hint: "Your brand voice isn't written yet, so we have no tone to keep to. Write it, or pick a tone here.",
      links: ["/admin/brand-kit/voice"],
    });
  });

  it("shows a person's pick, developers included, and no words of the brand's under it", () => {
    const picked = withStrategyPick(withStrategyPick(settings().strategy, "audience", "DEVELOPERS_TECHNICAL_FOUNDERS"), "tone", "TECHNICAL_PEER");
    const page = html(settings(picked), { ...NONE, audience: { from: "brand_map", words: ["Dog owners"] }, voice: false });
    expect(field(page, WHO)).toMatchObject({ chosen: "Developers & Technical Founders", hint: "" });
    expect(field(page, "Tone")).toMatchObject({ chosen: "Developer-to-Developer", hint: "" });
    expect(buildSettingsPayload(settings(picked), [], "").strategy).toMatchObject({ targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER", chosen: ["audience", "tone"] });
  });

  it("suggests nothing about software, and keeps to our writing rules", () => {
    expect(html(settings(), NONE)).not.toMatch(/\bAPIs?\b/);
    for (const own of [{ voice: false }, { voice: false, unread: true }, { voice: false, mapOn: false }]) {
      const page = html(settings(), { ...NONE, ...own });
      for (const label of [WHO, "Tone"]) {
        expect(field(page, label).hint).not.toBe("");
        expect(dashesIn(field(page, label).hint)).toEqual([]);
        expect(aiTellsIn(field(page, label).hint)).toEqual([]);
      }
    }
  });
});
