import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { Base44Steps } from "./Base44Steps";
import { CopyAgentPrompt } from "./CopyAgentPrompt";

// Connect your Base44 app (BASE44_CONNECT_ENABLED): the three rows, the copy box for Base44's AI
// and the guide link, in words that keep to the house style.

/** Every string in the words, a function's with a sample place. */
const words = (v: unknown = BASE44_WORDS): string[] =>
  typeof v === "string" ? [v] : typeof v === "function" ? [String(v("Settings › Sending"))] : v && typeof v === "object" ? Object.values(v).flatMap((x) => words(x)) : [];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Connect your Base44 app", () => {
  it("shows the three rows in order, then the copy box for Base44's AI", () => {
    const html = text(renderToStaticMarkup(createElement(Base44Steps, { connectionId: "con_1", guideUrl: "/developers/base44", onNext: () => {} })));
    const at = BASE44_WORDS.rows.map((r) => html.indexOf(r.title));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html.indexOf(BASE44_WORDS.copyTitle)).toBeGreaterThan(at[2]!);
    expect(html).toContain(BASE44_WORDS.guideLink);
    expect(html).toContain(BASE44_WORDS.next);
  });

  it("links the guide only when this YouGrow publishes docs", () => {
    const html = renderToStaticMarkup(createElement(Base44Steps, { connectionId: "con_1", guideUrl: null, onNext: () => {} }));
    expect(html).not.toContain(BASE44_WORDS.guideLink);
  });

  it("keeps the coding agent's copy box as it was", () => {
    const html = text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1" })));
    expect(html).toContain("Hand this to your coding agent");
    expect(html).not.toContain(BASE44_WORDS.copyTitle);
  });

  it("names the secret only through a Set secrets request, never asks for it in the chat", () => {
    expect(BASE44_WORDS.rows[1]!.body).toBe(`When the AI asks for ${BASE44_SECRET} with a Set secrets request, enter the secret in that form, never in the chat.`);
    expect(BASE44_WORDS.keysHint).toContain(BASE44_SECRET);
  });

  it("keeps to the house style", () => {
    expect(words().length).toBeGreaterThan(25);
    for (const w of words()) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
