import { originFromHeaders } from "@/lib/http/origin";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import { signInAddresses } from "@/lib/work/keys/screen";
import { BUILDER_LIST } from "./index";
import { isBuilderAiOn } from "./on";

/** The address each builder's AI adds to sign in to YouGrow, by builder. None for one whose AI calls with a key. */
export type BuilderSignIn = Partial<Record<BuiltWithPlatform, string>>;

/**
 * What a product's Integration guide gives a person to add in their builder (Work task 85,
 * LOVABLE_MCP_ENABLED): this copy's Sites server, by the address Work keys lists for every app that
 * signs in. Empty while no such builder's AI is on, so the guide is as it was.
 */
export function builderSignIn(h: Headers): BuilderSignIn {
  const ids = BUILDER_LIST.filter((b) => b.signInReturn && isBuilderAiOn(b.id)).map((b) => b.id);
  const sites = ids.length ? signInAddresses(originFromHeaders(h)).find((a) => a.label === "Sites")?.url : undefined;
  return sites ? Object.fromEntries(ids.map((id) => [id, sites])) : {};
}
