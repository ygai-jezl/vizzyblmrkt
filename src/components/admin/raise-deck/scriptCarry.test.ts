import { describe, expect, it } from "vitest";
import { scriptView } from "@/lib/raise/docs/scriptView";
import { NOW, slide } from "@/lib/raise/docs/testing/fixtures";
import { acmeView } from "@/lib/raise/docs/testing/view";
import type { PitchScript } from "@/lib/raise/docs/types";
import { withScriptsFrom } from "./scriptCarry";

/** A script Vizzy writes in the chat reaches the open deck page (RAISE_SCRIPTS_ENABLED). */

const slides = [slide({ id: "sl_hook0001", section: "problem" }), slide({ id: "sl_ask00001", section: "ask" })];
const stored = (minutes: 1 | 3, at = NOW.toISOString()): PitchScript => ({
  minutes,
  fromVersion: 2,
  parts: [
    { key: "hook", text: "Small shops lose a whole Sunday to counting stock.", slideIds: ["sl_hook0001"] },
    { key: "ask", text: "We are raising our first round.", slideIds: ["sl_ask00001"] },
  ],
  blocks: [],
  words: 140,
  at,
  by: "vizzy",
});
const view = (s: PitchScript) => scriptView(s, { version: 2, audience: "investor", slides }, "Vizzy");

describe("pitch scripts from a read of the same deck version", () => {
  it("takes a script Vizzy wrote, and keeps the slides on the page", () => {
    const prev = acmeView({ version: 2, scripts: [], canScript: true });
    const onPage = { ...prev, slides: prev.slides.map((s, i) => (i === 0 ? { ...s, headline: "An unsaved headline" } : s)) };
    const next = acmeView({ version: 2, scripts: [view(stored(3))], canScript: true });
    const r = withScriptsFrom(onPage, next);
    expect(r.scripts?.map((s) => s.minutes)).toEqual([3]);
    expect(r.slides[0]?.headline).toBe("An unsaved headline");
  });

  it("takes a script written again over the old one", () => {
    const prev = acmeView({ version: 2, scripts: [view(stored(1))], canScript: true });
    const next = acmeView({ version: 2, scripts: [view(stored(1, "2026-11-27T09:00:00.000Z"))], canScript: true });
    expect(withScriptsFrom(prev, next).scripts?.[0]?.at).toBe("2026-11-27T09:00:00.000Z");
  });

  it("gives the same view back when nothing changed, so the page doesn't draw again", () => {
    const prev = acmeView({ version: 2, scripts: [view(stored(1))], canScript: true });
    const next = acmeView({ version: 2, scripts: [view(stored(1))], canScript: true });
    expect(withScriptsFrom(prev, next)).toBe(prev);
    const off = acmeView({ version: 2, scripts: null, canScript: false });
    expect(withScriptsFrom(off, acmeView({ version: 2, scripts: null, canScript: false }))).toBe(off);
  });

  it("leaves another version to the page's own newer deck handling", () => {
    const prev = acmeView({ version: 2, scripts: [], canScript: true });
    expect(withScriptsFrom(prev, acmeView({ version: 3, scripts: [view(stored(1))], canScript: true }))).toBe(prev);
    expect(withScriptsFrom(prev, acmeView({ version: 1, scripts: [view(stored(1))], canScript: true }))).toBe(prev);
  });

  it("takes the switch going off or on between reads", () => {
    const prev = acmeView({ version: 2, scripts: [view(stored(1))], canScript: true });
    const r = withScriptsFrom(prev, acmeView({ version: 2, scripts: null, canScript: false }));
    expect(r.scripts).toBeNull();
    expect(r.canScript).toBe(false);
  });
});
