import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RetroPanelView } from "@/lib/loops/retro/panel";

// Settings › Loops' Weekly retro panel as drawn, in each state the mockup draws (learning loops
// step 6): not set, set, the repo cases, Run it now's wait, failing, home lost and Work off. The
// words are the server's (src/lib/loops/retro/panel.test.ts checks them); here, where they go and
// which buttons each state has. Made up: Acme.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { RetroPanelBody, retroErrorText } = await import("./RetroPanel");

const base: RetroPanelView = { workOff: null, fleetOff: null, helpHref: "/help/weekly-retro", lost: null, pick: null, home: null };
const notSet: RetroPanelView = {
  ...base,
  pick: {
    intro: "Every Tuesday the weekly retro reads this copy's counts, your Work and your repo's pull requests, writes what it found in Work's Log, and suggests up to 3 tasks in Review.",
    label: "Write it into Acme's Work",
    hint: "Only an owner of Acme who runs this copy can pick it. Everyone who sees Acme's whole Work will see the tasks you add from it.",
    can: true,
  },
};
const set: RetroPanelView = {
  ...base,
  home: {
    writes: "Writes into Acme's Work, picked by Nina on 1 Mar.",
    next: "Tuesday 18 May at 08:00 (Europe/London).",
    last: { words: "Week of 3 May, written Tuesday 11 May at 08:04, with 16 lines and 3 suggestions.", href: "/admin/work/log?day=2027-05-11" },
    repo: { words: "acme/app, pull requests into main, read through Acme's GitHub connection.", branch: null },
    notes: [],
    reads: [
      { label: "Counts across brands", later: false },
      { label: "Acme's Work", later: false },
      { label: "Vizzy across brands: not read yet", later: true },
    ],
    pending: null,
    failing: null,
    moveHere: null,
  },
};

const draw = (view: RetroPanelView, extra: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(RetroPanelBody, { view, ...extra }));
const controls = (html: string) => [...html.matchAll(/<(button|a)([^>]*)>([^<]*)<\/\1>/g)].map((m) => ({ text: m[3]!, disabled: /\sdisabled=""/.test(m[2]!) }));

describe("the Weekly retro panel", () => {
  it("not set: what it does, Write it into Acme's Work, who can pick it and the help page", () => {
    const html = draw(notSet);
    expect(html).toContain("Weekly retro");
    expect(html).toContain(notSet.pick!.intro.replace(/'/g, "&#x27;"));
    expect(html).toContain("Only an owner of Acme who runs this copy can pick it.");
    expect(controls(html)).toEqual([
      { text: "Write it into Acme&#x27;s Work", disabled: false },
      { text: "How the weekly retro works", disabled: false },
    ]);
    // Someone who can't pick it reads the same, with the button off.
    expect(controls(draw({ ...notSet, pick: { ...notSet.pick!, can: false } }))[0]).toEqual({ text: "Write it into Acme&#x27;s Work", disabled: true });
  });

  it("set: where it writes, Run it now, Next, Last with the Log, the repo with Change branch, and what it reads", () => {
    const html = draw(set);
    for (const text of ["Writes into Acme&#x27;s Work, picked by Nina on 1 Mar.", "Tuesday 18 May at 08:00 (Europe/London).", "with 16 lines and 3 suggestions.", "acme/app, pull requests into main"]) {
      expect(html, text).toContain(text);
    }
    expect(controls(html).map((c) => c.text)).toEqual(["Run it now", "Open in the Log", "Change branch"]);
    expect(html).toContain('href="/admin/work/log?day=2027-05-11"');
    expect(html).toContain("Vizzy across brands: not read yet");
    expect(html).toContain("border-dashed");
  });

  it("says when it runs only from the server's words: nothing before Run it now, once after it, and never beside Ready from", () => {
    expect(draw(set)).not.toContain("Runs within 10 minutes.");
    const soon = draw({ ...set, home: { ...set.home!, pending: "Runs within 10 minutes." } });
    expect(soon.split("Runs within 10 minutes.").length - 1).toBe(1);
    const early = draw({ ...set, home: { ...set.home!, pending: "Ready from Tuesday 11 May at 08:00. It runs then." } });
    expect(early).toContain("Ready from Tuesday 11 May at 08:00. It runs then.");
    expect(early).not.toContain("Runs within 10 minutes.");
    // Run it now once the week is written: it says so instead.
    expect(draw(set, { notice: "The week of 3 May is written already." })).toContain("The week of 3 May is written already.");
  });

  it("changes the branch in place, with a hint for working it out", () => {
    const html = draw(set, { editing: true, branch: "main" });
    expect(html).toContain('id="loops-retro-branch"');
    expect(html).toContain("Leave it empty to read the branch most pull requests merge into.");
    expect(controls(html).map((c) => c.text)).toEqual(["Run it now", "Open in the Log", "Save", "Cancel"]);
  });

  it("says why the repo isn't read, Run it now's wait, and a run that didn't finish", () => {
    const html = draw({
      ...set,
      home: {
        ...set.home!,
        repo: null,
        notes: ["This copy's source repo, acme/app, isn't on any of Acme's GitHub connections. Add it in Settings › Connections to read its pull requests."],
        pending: "Ready from Tuesday 11 May at 08:00. It runs then.",
        failing: "The last run didn't finish: a database read or write failed. It tries again at 14:10, at most 6 times a day.",
      },
    });
    expect(html).toContain("isn&#x27;t on any of Acme&#x27;s GitHub connections.");
    expect(html).toContain("Ready from Tuesday 11 May at 08:00. It runs then.");
    expect(html).toContain("It tries again at 14:10, at most 6 times a day.");
    expect(html).not.toContain("Change branch");
  });

  it("home lost asks to pick again above the button; Work off says so with no buttons", () => {
    const lost = draw({ ...notSet, lost: "Pick where the retro writes again: Nina is no longer an owner of Acme." });
    expect(lost.indexOf("Pick where the retro writes again")).toBeLessThan(lost.indexOf("Write it into"));
    const off = draw({ ...base, workOff: "Turn on Work to use the weekly retro." });
    expect(off).toContain("Turn on Work to use the weekly retro.");
    expect(controls(off)).toEqual([]);
  });

  it("offers moving it to the person's own organisation, and says what went wrong in words", () => {
    expect(controls(draw({ ...set, home: { ...set.home!, moveHere: "Write it into Lumen's Work instead" } })).map((c) => c.text)).toContain("Write it into Lumen&#x27;s Work instead");
    expect(retroErrorText({ error: "not_owner", message: "Only an owner of this organisation who runs this copy can pick where the retro writes." })).toBe(
      "Only an owner of this organisation who runs this copy can pick where the retro writes.",
    );
    expect(retroErrorText({ error: "network" })).toBe("Couldn't reach YouGrow. Check your connection and try again.");
  });
});
