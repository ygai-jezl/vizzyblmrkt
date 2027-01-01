import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildProductOnboardingDraft } from "@/lib/lifecycle/templates/productOnboarding";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import type { BuilderPromptInput } from "./builders/types";
import { lovableNewerCode, lovableOlderCode, lovableSharedCode, lovableSignInCode } from "./lovableCode";
import {
  LOVABLE_EVERYONE_EDGE_FUNCTION,
  LOVABLE_EVERYONE_FUNCTION,
  LOVABLE_FILES,
  LOVABLE_MOVED_TITLE,
  LOVABLE_NEWER_PACKAGE,
  LOVABLE_SECRET,
} from "./lovableNames";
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

  it("puts the steps in order, with the product's own steps and facts before the people it already has, so they are sent with them", () => {
    expect(titles(buildLovablePrompt(input))).toEqual([
      "Which kind of app this is",
      "The secret",
      "The function",
      "New sign ups",
      "Consent",
      "Deleting an account",
      "Getting started steps and facts",
      "People you already have",
      "Hand off",
    ]);
  });

  it("only ever sends who the server says is signed in, and stops when it can't tell", () => {
    const p = buildLovablePrompt(input);
    expect(p).toContain("Never take a user id, an email or a name from the call");
    expect(p).toContain("**If the server can't tell you who is signed in, or when they really signed up, stop and tell me.** Don't work around it, and never send today's date in its place.");
    expect(p).toContain("Called with no one signed in, it is refused and sends nothing.");
    // Lovable's new user accounts have no Supabase event to wait for.
    expect(p).toContain("If this app has no such event, as with Lovable's new user accounts, call `send()` once");
  });

  it("asks before anything else whether the app was moved here, and leaves the rules for that to the guide", () => {
    const p = buildLovablePrompt(input);
    const first = p.slice(p.indexOf("#### 1."), p.indexOf("#### 2."));
    // Asked of the app's owner, since moved accounts look like any other. "Will be": people can be brought in after the code is.
    expect(first).toContain("**Ask me** whether this app or its people were moved to Lovable from another tool, or will be, and whether YouGrow knew the app before the move.");
    expect(first).toContain(`make the changes under "${LOVABLE_MOVED_TITLE}" in the guide before you send anyone`);
    expect(first).toContain("I've told you whether it was moved");
    // Rare, and long to say: every other app reads one question and nothing more.
    expect(p.slice(p.indexOf("#### 2.")).match(/old user id|old records|old app/g)).toBeNull();
  });

  it("stops at a moved app when this YouGrow publishes no guide", () => {
    const p = buildLovablePrompt({ ...input, docs: false });
    expect(p).toContain("stop there, and tell me to ask whoever runs this copy of YouGrow for its guide to Lovable apps.");
    expect(p).not.toContain(LOVABLE_MOVED_TITLE);
  });

  it("asks for a call of its own from a mobile app, which never runs the website's component", () => {
    const p = buildLovablePrompt(input);
    // A mobile app is a project of its own beside the website: it can't call the website's server function.
    const signUps = p.slice(p.indexOf(". New sign ups"), p.indexOf(". Consent"));
    expect(signUps).toContain("If this project has a mobile app too, its screens never run this component. Give the website an API route that checks who is signed in on the server");
  });

  it("checks the function with an account that is sent, never the made up person of a draft", () => {
    const p = buildLovablePrompt(input);
    // Lovable's AI makes its own test accounts: a real address must be the owner's, never a stranger's.
    expect(p).toContain('called with a test account signed in, it answers `{"ok":true}`. Ask me for an email address of mine with no account here yet, and for another when a later step needs a new account');
    expect(p).toContain("sign in with a new test account at a real email address of mine");
    expect(p).toContain("made up people at example.com, such as the ones a draft starts with, are never sent");
  });

  it("says people who weren't asked still get the getting started emails and no marketing, and offers to ask them", () => {
    const p = buildLovablePrompt(input);
    const consent = p.slice(p.indexOf(". Consent"), p.indexOf(". Deleting an account"));
    expect(consent).toContain("people still get the welcome and the getting started emails, which need no yes, and no marketing, such as offers, news and the journeys that follow getting started");
    // An older journey may still have them as marketing, and this prompt can't see which it is.
    expect(consent).toContain("/help/troubleshooting#only-welcome says how to change that");
    expect(consent).toContain("**Ask me** whether to add an unticked box for it where people sign up.");
    // The box is new, and a no for everyone who joined before it would take away a yes YouGrow already holds.
    expect(consent).toContain("Leave `consent` out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the answer it has.");
    // As the journey YouGrow starts a product with really is.
    const items = buildProductOnboardingDraft({ onboardingSteps: [], events: [], traits: [], facts: [] } as unknown as ConnectionCatalog).pools.flatMap((pool) => pool.items);
    expect(items.filter((i) => i.messageClass !== "service")).toEqual([]);
    expect(items.length).toBeGreaterThan(5);
  });

  it("asks for nothing that needs the app published before the hand off, which asks for it", () => {
    const p = buildLovablePrompt(input);
    const handOff = p.indexOf("Hand off");
    // SUPABASE_PUBLISHABLE_KEYS, in an older app's code, is a name and not a step.
    expect(p.slice(0, handOff)).not.toMatch(/publish(?!able)/i);
    expect(p.slice(handOff)).toContain("Tell me to publish, since the live app has the secret and the new code only after that");
    expect(p.slice(handOff)).toContain("If there is a mobile app, tell me it sends people only once I've put out a new version of it and they've installed it.");
    expect(p).toContain("a new test account, signed in to the preview, shows in YouGrow");
  });

  it("erases a person in YouGrow before the app deletes them, and keeps the account when that fails", () => {
    const p = buildLovablePrompt(input);
    expect(p).toContain("in the same server code, just before the account is deleted. If it throws, don't delete the account");
    // An app where only its owner deletes accounts erases people too.
    expect(p).toContain("If nothing in this app deletes accounts, build nothing here.");
  });

  it("asks before sending the people the app already has, lets only its owner, and removes it after", () => {
    const p = buildLovablePrompt(input);
    const step = p.slice(p.indexOf("People you already have"), p.indexOf("Hand off"));
    expect(step).toContain("**Ask me** before this step");
    expect(step).toContain(`\`${LOVABLE_EVERYONE_FUNCTION}\` in a newer app, or the edge function \`${LOVABLE_EVERYONE_EDGE_FUNCTION}\` in an older one, as the guide shows`);
    expect(step).toContain("it refuses everyone but my user id");
    expect(step).toContain("remove the button and the function");
    // A draft in Lovable has made up accounts but the live secret, and an empty list answers with nothing failed.
    expect(step).toContain("in the main version of the project, never in a draft");
    expect(step).toContain('it answered `"failed":0`, its `sent` and `leftOut` come to the number of people in More → Users');
    expect(step).toContain("After a move from another tool, that can be most people.");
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
    // In its code only the comments are words: a minus there is a sum.
    const words = buildLovablePrompt(input).replace(/```ts\n([\s\S]*?)```/g, (_, code: string) => [...code.matchAll(/\/\/ .*/g)].join("\n"));
    expect(words).toContain("// Erases one person.");
    for (const line of words.split("\n")) {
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
