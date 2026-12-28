import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import type { Builder } from "./types";

/** Base44 (Work task 34, BASE44_CONNECT_ENABLED): its AI writes one backend function from our prompt. */
export const BASE44: Builder = {
  id: "base44",
  label: "Base44",
  icon: { light: "/marks/builders/base44/icon.svg", owner: "Base44" },
  appHost: "base44.app",
  secretName: BASE44_SECRET,
  guide: "base44",
  help: "grow-your-base44-app",
  words: BASE44_WORDS,
};
