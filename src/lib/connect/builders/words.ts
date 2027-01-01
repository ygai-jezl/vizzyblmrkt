/**
 * The words that name no one builder (Work task 85): the choice in Connect a product and in a
 * product's settings. Each builder's own words are in its file, so a screen never says one builder's name for another.
 */
export const BUILT_WORDS = {
  label: "How is your app built?",
  other: "Something else",
  /** With more than one builder to pick from. With one, its own hint (BuilderWords.builtHint) shows. */
  hint: "Pick the one that handles your sign ups. The ones named here have their own steps, with no code to write.",
  /** In a connected product's settings (Work task 44), for one connected before its builder was known. */
  setting: {
    label: "Built with",
    hint: "Already connected? Say what it's built with, and its guide changes to match. Its key and secret stay the same.",
  },
} as const;

/**
 * A map an app builder's AI proposed, on Learn from repo and in Review. `label` is the builder's name;
 * without one, a builder this version doesn't know proposed it, and the words say only that an AI did.
 */
export function proposedWords(label?: string | null): { from: string; badge: string; note: string; memberNote: string; review: string } {
  const who = label ? `${label}'s AI` : "an AI";
  const proposed = `${label ? who : "An AI"} proposed these from your app.`;
  return {
    from: `Proposed by ${who}`,
    badge: `from ${who}`,
    note: `${proposed} New ones come ticked, so untick what isn't right: nothing changes until you add the rest to the catalog.`,
    /** For someone who can look and not add. */
    memberNote: `${proposed} Nothing changes until an admin adds what's right to the catalog.`,
    review: `Proposed by ${who}, with no code behind it`,
  };
}

/** The secret's row in a builder's steps, the same for each: masked, copied whole, made new if it's lost. */
export const SECRET_ROW_WORDS = {
  openNow: "Open it now",
  name: "Name",
  value: "Value",
  show: "Show the secret",
  hide: "Hide the secret",
  copyName: "Copy name",
  copySecret: "Copy secret",
  copied: "Copied",
  keep: "It stays here until your first sign in arrives.",
  lost: "Closed this window?",
  makeNew: "Make a new secret",
  making: "Making a new secret",
} as const;

/** The steps that make a key for a builder's AI, the lines that are the same for each. */
export const AI_KEY_WORDS = {
  makeKey: "Make key",
  making: "Making the key",
  signInNote: "After you sign in you come back to this product's Integration guide to make the key.",
  signIn: "Sign in again",
  addWait: "Make the key first. Then these are the settings to fill in.",
  copy: "Copy",
  copied: "Copied",
} as const;
