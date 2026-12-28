import { N8N_WORDS } from "@/lib/connect/n8nWords";
import type { Builder } from "./types";

/**
 * n8n (Work task 85, N8N_CONNECT_ENABLED): a workflow, not an app. A person pastes our nodes into it. Its
 * products show on no host of n8n's, so no address ever says one was built with it, and the secret is the
 * Password of a login there, so it has no name of its own.
 */
export const N8N: Builder = {
  id: "n8n",
  label: "n8n",
  icon: { light: "/marks/builders/n8n/icon.svg", owner: "n8n" },
  appHost: null,
  secretName: null,
  guide: "n8n",
  help: "connect-your-n8n-product",
  words: N8N_WORDS,
};
