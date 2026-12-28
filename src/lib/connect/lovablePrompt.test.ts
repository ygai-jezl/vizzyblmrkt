import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { buildProductOnboardingDraft } from "@/lib/lifecycle/templates/productOnboarding";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import type { BuilderPromptInput } from "./builders/types";
import { lovableNewerCode, lovableOlderCode, lovableSharedCode, lovableSignInCode } from "./lovableCode";
import { LOVABLE_EVERYONE_EDGE_FUNCTION, LOVABLE_EVERYONE_FUNCTION, LOVABLE_FILES, LOVABLE_NEWER_PACKAGE, LOVABLE_SECRET } from "./lovableNames";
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

  it("asks for the date people really joined when they were moved to Lovable, and for the same call in a mobile app", () => {
    const p = buildLovablePrompt(input);
    const step = (from: string, to: string) => p.slice(p.indexOf(`. ${from}`), p.indexOf(`. ${to}`));
    // Moved accounts are made the day they move: that date would welcome people who joined long ago.
    expect(step("The function", "New sign ups")).toContain("`created_at` is the day they moved, not the day they joined. Send the date from their old records in its place, and leave `signedUpAt` out for any of them who has none");
    // Without its own line, a careful reader could leave the date out for everyone, and no one new would be welcomed.
    expect(step("The function", "New sign ups")).toContain("Someone who signs up after the move keeps `created_at`.");
    // A mobile app is a project of its own beside the website: it can't call the website's server function.
    expect(step("New sign ups", "Consent")).toContain("If this project has a mobile app too, its screens never run this component. Give the website an API route that checks who is signed in on the server");
  });

  it("keeps an app YouGrow knew before a move to its own product and its people's old ids, and checks one of them", () => {
    const p = buildLovablePrompt(input);
    const step = (from: string, to?: string) => p.slice(p.indexOf(`. ${from}`), to ? p.indexOf(`. ${to}`) : undefined);
    const fn = step("The function", "New sign ups");
    // One line each, so none is read past. A new product would hold everyone a second time, with no error anywhere.
    for (const line of [
      "If they were, **ask me** whether YouGrow knew this app before the move. If it did:",
      "- This prompt must come from that same product in YouGrow. If I connected the app again as a new one, stop:",
      "- YouGrow knows each of those people by their old user id. Use that as their `id` in every call",
      "- Take out any YouGrow code that came with the app",
    ]) expect(fn.split("\n").some((l) => l.startsWith(line)), line).toBe(true);
    expect(fn).toContain("If you can't tell whose old id is whose, stop and tell me.");
    // Every answer looks right with the wrong id too, so the check looks for the person.
    expect(step("New sign ups", "Consent")).toContain("Look up finds them by their old user id, and no one by the new one.");
    expect(step("Hand off")).toContain("tell me to turn the old app off once this one is live, or take YouGrow out of it");
  });

  it("checks the function with an account that is sent, never the made up person of a draft", () => {
    const p = buildLovablePrompt(input);
    // Lovable's AI makes its own test accounts: a real address must be the owner's, never a stranger's.
    expect(p).toContain('called with a test account signed in, it answers `{"ok":true}`. Ask me for an email address of mine with no account here yet, and for another when a later step needs a new account');
    expect(p).toContain("sign in with a new test account at a real email address of mine");
    expect(p).toContain("made up people at example.com, such as the ones a draft starts with, are never sent");
  });

  it("never promises more than the welcome to people who weren't asked about marketing email, and offers to ask them", () => {
    const p = buildLovablePrompt(input);
    const consent = p.slice(p.indexOf(". Consent"), p.indexOf(". Deleting an account"));
    expect(consent).toContain("people then get the welcome and nothing after it: the other emails in the journey YouGrow starts me with are marketing, and need their yes");
    expect(consent).toContain("**Ask me** whether to add an unticked box for it where people sign up.");
    // The box is new, and a no for everyone who joined before it would take away a yes YouGrow already holds.
    expect(consent).toContain("Leave `consent` out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the answer it has.");
    // As the journey YouGrow starts a product with really is.
    const items = buildProductOnboardingDraft({ onboardingSteps: [], events: [], traits: [], facts: [] } as unknown as ConnectionCatalog).pools.flatMap((pool) => pool.items);
    expect(items.filter((i) => i.messageClass === "service").map((i) => i.id)).toEqual(["w"]);
    expect(items.length).toBeGreaterThan(5);
  });

  it("asks for nothing that needs the app published before the hand off, which asks for it", () => {
    const p = buildLovablePrompt(input);
    const handOff = p.indexOf("Hand off");
    expect(p.slice(0, handOff)).not.toMatch(/publish/i);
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
