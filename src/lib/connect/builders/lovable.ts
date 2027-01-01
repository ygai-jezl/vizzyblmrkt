import { LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import type { Builder } from "./types";

/** Lovable (Work task 85, LOVABLE_CONNECT_ENABLED): its AI writes one function from our prompt, on either of its stacks. */
export const LOVABLE: Builder = {
  id: "lovable",
  label: "Lovable",
  icon: { light: "/marks/builders/lovable/icon.svg", owner: "Lovable" },
  appHost: "lovable.app",
  secretName: LOVABLE_SECRET,
  guide: "lovable",
  help: "grow-your-lovable-app",
  // Where its sign ins go back to, as its own page says: https://api.lovable.dev/.well-known/oauth-client
  signInSite: "lovable.dev",
  words: LOVABLE_WORDS,
};
