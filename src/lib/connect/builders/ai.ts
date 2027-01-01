import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import type { ConnectUrls } from "@/lib/work/keys/screenWords";
import { BUILDER_KEY_APPS } from "@/lib/work/keys/types";
import { builderKeyOff } from "./on";

/** What the steps that make a key for a builder's AI need from the server: this copy's addresses, for the settings a person fills in there. */
export interface BuilderAi {
  urls: ConnectUrls;
}

/** By builder, the ones whose AI a key can be made for now. */
export type BuilderAis = Partial<Record<BuiltWithPlatform, BuilderAi>>;

/**
 * The builders' AIs a product's screens may offer a key for (Work tasks 34 and 85, BASE44_MCP_ENABLED and
 * LOVABLE_MCP_ENABLED). One whose switch is off is left out, so its screens show the app secret only.
 */
export function builderAis(h: Headers): BuilderAis {
  const on = BUILDER_KEY_APPS.filter((app) => builderKeyOff({ app }) === null);
  if (!on.length) return {};
  const urls = connectUrlsFor(platformOrigin() || originFromHeaders(h), true);
  return Object.fromEntries(on.map((app) => [app, { urls }]));
}
