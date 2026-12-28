import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { BuilderPromptInput } from "./builders/types";
import {
  LOVABLE_EVERYONE_EDGE_FUNCTION,
  LOVABLE_EVERYONE_FUNCTION,
  LOVABLE_FILES,
  LOVABLE_NEWER_PACKAGE,
  LOVABLE_SECRET,
  lovableNewerCode,
  lovableOlderCode,
  lovableSharedCode,
  lovableSignInCode,
} from "./lovableCode";
import { buildLovablePrompt } from "./lovablePrompt";
import { LOVABLE_WORDS } from "./lovableWords";

// Built with Lovable (Work task 85): the prompt for Lovable's AI chat. What its code does is in lovableCode.test.ts.

const ORIGIN = "https://yougrow.test";
const input: BuilderPromptInput = {
  productName: "Fernhill",
  keyId: "ygk_fernhill",
  origin: ORIGIN,
  docs: true,
  steps: [{ id: "first_booking", label: "Made a first booking", completion: "a booking is saved", how: null, per: null }],
  facts: [{ id: "last_booked_at", label: "Last booking", unit: null, source: "bookings.created_at", per: null, appliesWhen: null, date: true }],
  proposed: { steps: false, facts: false },
};
const titles = (p: string) => [...p.matchAll(/^#### \d+\. (.+)$/gm)].map((m) => m[1]);

describe("the Lovable prompt", () => {
  it("finds out which kind of app it is first, and stops when the app has no sign in", () => {
    const p = buildLovablePrompt(input);
    expect(titles(p)[0]).toBe("Which kind of app this is");
    expect(p).toContain(`If it lists \`${LOVABLE_NEWER_PACKAGE}\`, this is a **newer app**`);
    expect(p).toContain("If this app has no sign in, stop and tell me");
  });

  it("asks for the secret by name in Lovable's own form, and never holds one", () => {
    const p = buildLovablePrompt(input);
    // Lovable's form can offer to make up a value of its own: the secret is one YouGrow issued.
    expect(p).toContain(`**Ask me** for \`${LOVABLE_SECRET}\` with your secret form. YouGrow issued it, so don't generate one.`);
    expect(p).toContain("I'll enter it there, never in a message.");
    expect(p).toContain(`The key id \`ygk_fernhill\` and the address \`${ORIGIN}\` aren't secret`);
    expect(p).not.toMatch(/ygs_|secret:\s*"[^"]+"/);
    expect(p).toContain("name it with `VITE_`");
  });

  it("gives the code for both kinds of app in full, with this connection's key id and address", () => {
    const p = buildLovablePrompt(input);
    for (const code of [lovableSharedCode({ origin: ORIGIN, keyId: "ygk_fernhill" }), lovableNewerCode(), lovableOlderCode(), lovableSignInCode()]) expect(p).toContain(`\`\`\`ts\n${code}\n\`\`\``);
    for (const file of [...Object.values(LOVABLE_FILES.shared), ...Object.values(LOVABLE_FILES.send)]) expect(p).toContain(`\`${file}\``);
    expect(p).toContain(`PATCH ${ORIGIN}/api/v2/users/{userId}`);
  });

  it("puts the steps in order: the kind of app, secret, function, sign ups, consent, deletion, existing people, catalog, hand off", () => {
    expect(titles(buildLovablePrompt(input))).toEqual([
      "Which kind of app this is",
      "The secret",
      "The function",
      "New sign ups",
      "Consent",
      "Deleting an account",
      "People you already have",
      "Getting started steps and facts",
      "Hand off",
    ]);
  });

  it("only ever sends who the server says is signed in, and stops when it can't tell", () => {
    const p = buildLovablePrompt(input);
    expect(p).toContain("Never take a user id, an email or a name from the call");
    expect(p).toContain("**If the server can't tell you who is signed in, stop and tell me.** Don't work around it.");
    expect(p).toContain("Called with no one signed in, it is refused and sends nothing.");
  });

  it("asks before sending the people the app already has, lets only its owner, and removes it after", () => {
    const p = buildLovablePrompt(input);
    const step = p.slice(p.indexOf("People you already have"), p.indexOf("Getting started steps and facts"));
    expect(step).toContain("**Ask me** before this step");
    expect(step).toContain(`\`${LOVABLE_EVERYONE_FUNCTION}\` in a newer app, or the edge function \`${LOVABLE_EVERYONE_EDGE_FUNCTION}\` in an older one, as the guide shows`);
    expect(step).toContain("it refuses everyone but my user id");
    expect(step).toContain("remove the button and the function");
  });

  it("lists the catalog's ids, marks proposals, and leaves the step out with no catalog", () => {
    const p = buildLovablePrompt(input);
    expect(p).toContain("- `first_booking`: Made a first booking, done when a booking is saved");
    expect(p).toContain("- `last_booked_at`: Last booking. A date: send the date itself as text, never a count of days");
    expect(p).not.toContain("**proposals**");
    expect(buildLovablePrompt({ ...input, proposed: { steps: true, facts: false } })).toContain("These step ids are **proposals** from YouGrow");
    const bare = buildLovablePrompt({ ...input, steps: [], facts: [] });
    expect(bare).not.toContain("Getting started steps and facts");
    expect(bare).toContain("#### 8. Hand off");
  });

  it("links the guide only when this YouGrow publishes docs", () => {
    expect(buildLovablePrompt(input)).toContain(`${ORIGIN}/developers/lovable.md`);
    const without = buildLovablePrompt({ ...input, docs: false });
    expect(without).not.toMatch(/\/developers|as the guide shows/);
  });

  it("keeps to the house style: no dashes as punctuation, no AI tells", () => {
    for (const line of buildLovablePrompt(input).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("the words for a Lovable app", () => {
  /** Every string in a words object, with its functions called on a sample. */
  const strings = (v: unknown): string[] =>
    typeof v === "string" ? [v] : typeof v === "function" ? strings((v as (s: string) => unknown)("10:15")) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

  it("keep to the house style and never name another builder", () => {
    const all = strings(LOVABLE_WORDS);
    expect(all.length).toBeGreaterThan(30);
    for (const s of all) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
      expect(s).not.toMatch(/Base44|n8n/);
    }
  });
});
