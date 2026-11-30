import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { AccountChooserCard, CHOOSER_COPY, partialOnlyLine, type ChooserCard } from "./GitHubAccountChooser";

// "Which GitHub account?" as people see it: each Use this keeps its visible words at the start of
// its name, and a card with nothing to pick still says why and offers Install on another account.
const noop = () => undefined;
const render = (card: ChooserCard | null, busy: number | null = null) =>
  renderToStaticMarkup(createElement(AccountChooserCard, { card, busy, onUse: noop, onAnother: noop, onCancel: noop }));
const fernhillWeb = { installationId: 48213075, accountLogin: "fernhill-web", accountType: "Organization" as const, repositorySelection: "all" };
const sam = { installationId: 9, accountLogin: "sam-example", accountType: "User" as const, repositorySelection: "selected" };
/** The text people read, tags taken out. */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("the account card", () => {
  it("names each Use this by its visible words first, then the account and the brand", () => {
    const html = render({ brand: "Fernhill Plants", nonce: "n", choices: [fernhillWeb, sam], partial: 0 });
    const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Use this: fernhill-web for Fernhill Plants", "Use this: sam-example for Fernhill Plants"]);
    for (const l of labels) expect(l!.startsWith(CHOOSER_COPY.use)).toBe(true);
    expect(html).not.toContain('aria-busy="true"');
  });

  it("marks the button that is saving as busy", () => {
    const html = render({ brand: "Fernhill Plants", nonce: "n", choices: [fernhillWeb, sam], partial: 0 }, 9);
    expect(html).toMatch(/aria-label="Use this: sam-example for Fernhill Plants" aria-busy="true"/);
    expect(html).toMatch(/aria-label="Use this: fernhill-web for Fernhill Plants" aria-busy="false"/);
  });

  it("with nothing to pick, says why and still offers Install on another account", () => {
    const t = text(render({ brand: "Fernhill Plants", nonce: "n", choices: [], partial: 1 }));
    expect(t).toContain("None of the YouGrow app's installs can be connected to Fernhill Plants yet.");
    expect(t).toContain(partialOnlyLine(1));
    expect(t).toContain(CHOOSER_COPY.another);
    expect(t).not.toContain(CHOOSER_COPY.use);
    expect(t).not.toContain("more install");
  });

  it("lists what it can and says how many it left out", () => {
    const t = text(render({ brand: "Fernhill Plants", nonce: "n", choices: [sam], partial: 2 }));
    expect(t).toContain("Pick one to connect to Fernhill Plants , or install it on another account.");
    expect(t).toContain("2 more installs aren't listed");
  });

  it("says loading before the list arrives", () => {
    expect(text(render(null))).toContain(CHOOSER_COPY.loading);
  });

  it("the empty card's words keep the house style, one install or several", () => {
    expect(partialOnlyLine(1)).toBe(
      "You can see only some of the repositories on the one install you can reach. Ask whoever manages it on GitHub, or install the app on another account.",
    );
    expect(partialOnlyLine(3)).toBe(
      "You can see only some of the repositories on each of the 3 installs you can reach. Ask whoever manages them on GitHub, or install the app on another account.",
    );
    for (const s of [partialOnlyLine(1), partialOnlyLine(3), `${CHOOSER_COPY.introNone} Fernhill Plants${CHOOSER_COPY.introNoneEnd}`]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });
});
