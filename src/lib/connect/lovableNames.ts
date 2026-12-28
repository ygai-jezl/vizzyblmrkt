/**
 * Built with Lovable (LOVABLE_CONNECT_ENABLED, Work task 85): the names a Lovable app gives what sends its
 * users to YouGrow. Apart from the code (./lovableCode.ts), so a screen can name them without carrying it.
 */

/** The secret's name in Lovable's Secrets. Lovable refuses names that start with VITE_, SUPABASE_ or LOVABLE_. */
export const LOVABLE_SECRET = "YOUGROW_SECRET";
/** What sends one signed in person: a server function on a newer app, an edge function on an older one. */
export const LOVABLE_FUNCTION = "sendToYouGrow";
export const LOVABLE_EDGE_FUNCTION = "send-to-yougrow";
/** What sends the people the app already has, once, for its owner. */
export const LOVABLE_EVERYONE_FUNCTION = "sendEveryoneToYouGrow";
export const LOVABLE_EVERYONE_EDGE_FUNCTION = "send-everyone-to-yougrow";
/** How a person or Lovable's AI tells the stacks apart: package.json lists this on a newer app. */
export const LOVABLE_NEWER_PACKAGE = "@tanstack/react-start";
/** The guide's section for an app that came from another tool, which the prompt names. */
export const LOVABLE_MOVED_TITLE = "An app moved to Lovable";
/** The part of the prompt with the catalog's steps and facts, as the help page tells people to name it. */
export const LOVABLE_STEPS_TITLE = "Getting started steps and facts";

/** Where each file goes, on each stack. */
export const LOVABLE_FILES = {
  shared: { newer: "src/lib/yougrow.server.ts", older: "supabase/functions/_shared/yougrow.ts" },
  send: { newer: "src/lib/yougrow.functions.ts", older: `supabase/functions/${LOVABLE_EDGE_FUNCTION}/index.ts` },
  everyone: { newer: "src/lib/yougrow.functions.ts", older: `supabase/functions/${LOVABLE_EVERYONE_EDGE_FUNCTION}/index.ts` },
  /** What goes in every page's head: the waitlist's script, and the tag that proves a page address. */
  head: { newer: "src/routes/__root.tsx", older: "index.html" },
} as const;
