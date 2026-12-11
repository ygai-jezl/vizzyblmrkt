import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { confirmWhy, newIdeaConfirms, startsConfirming } from "./confirmByRegion";
import { WORDING_WORDS } from "./words";

// Decision 9: a NEW idea in a brand whose data is in the EU starts with confirming on, while
// CONSENT_WORDING_ENABLED is on; other regions start as today; ideas that exist never change.
const ON = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED", "CONSENT_WORDING_ENABLED"];
const on = () => {
  for (const s of ON) vi.stubEnv(s, "true");
};

describe("confirming by region", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is on for a new idea only in an EU brand, and only with the switch on", () => {
    expect(newIdeaConfirms({ region: "eu" })).toBe(false);
    on();
    expect(newIdeaConfirms({ region: "eu" })).toBe(true);
    expect(newIdeaConfirms({ region: "us" })).toBe(false);
    expect(newIdeaConfirms({ region: "asia" })).toBe(false);
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    expect(newIdeaConfirms({ region: "eu" })).toBe(false);
  });

  it("never ticks it for a phone only list, which can't confirm by email", () => {
    expect(startsConfirming(true, "EMAIL")).toBe(true);
    expect(startsConfirming(true, "BOTH")).toBe(true);
    expect(startsConfirming(true, "EITHER")).toBe(true);
    expect(startsConfirming(true, "PHONE")).toBe(false);
    expect(startsConfirming(false, "EMAIL")).toBe(false);
  });

  it("says why on an idea's settings, in plain words", () => {
    expect(confirmWhy({ region: "eu" })).toBeNull();
    on();
    expect(confirmWhy({ region: "eu" })).toBe("New ideas start with this on because your brand's data is kept in the EU. Confirming proves each person agreed. You can turn it off.");
    expect(confirmWhy({ region: "us" })).toBeNull();
    expect(dashesIn(WORDING_WORDS.confirmWhyEu)).toEqual([]);
    expect(aiTellsIn(WORDING_WORDS.confirmWhyEu)).toEqual([]);
  });

  it("starts the new idea form ticked with the reason in an EU brand, and as before elsewhere", async () => {
    vi.doMock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
    vi.doMock("@/components/admin/nav/WordsProvider", () => ({ useWords: () => ({ ideas: true }) }));
    const { NewLaunchForm } = await import("@/components/admin/NewLaunchForm");
    const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(NewLaunchForm, props) as ReactElement).replace(/&#x27;/g, "'");
    const verifyBox = (out: string) => /<input type="checkbox"([^>]*)\/?>\s*Require email verification/.exec(out)?.[1] ?? "";
    const before = html({});
    expect(verifyBox(before)).not.toContain("checked");
    expect(before).not.toContain(WORDING_WORDS.confirmWhyEu);
    const eu = html({ confirmWhy: WORDING_WORDS.confirmWhyEu });
    expect(verifyBox(eu)).toContain('checked=""');
    expect(eu).toContain(WORDING_WORDS.confirmWhyEu);
    vi.doUnmock("next/navigation");
    vi.doUnmock("@/components/admin/nav/WordsProvider");
  });
});
