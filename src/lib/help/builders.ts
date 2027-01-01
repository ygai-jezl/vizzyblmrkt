import { builderFlags, isBuilderAiOn } from "@/lib/connect/builders/on";
import { isBase44McpEnabled } from "@/lib/connect/flags";
import { isSitesPanelEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import type { BuildersHelp } from "./pages";

/**
 * What the help says about app builders (Work tasks 34 and 85). Server switches, like learningHelpProps():
 * the How to drawer draws the pages in the browser, where each reads off, so the admin shell is given this
 * one object, and a page that points to a builder's steps finds them there too.
 */
export function buildersHelp(): Required<BuildersHelp> {
  return {
    on: builderFlags(),
    anyPage: isSitesPanelEnabled(),
    tagAddresses: isSitesTagVerifyEnabled(),
    base44Ai: isBase44McpEnabled(),
    // As its refused sign in says whether to make a key (src/lib/oauth/authorize.ts), so the help never says otherwise.
    lovableAi: isBuilderAiOn("lovable"),
  };
}
