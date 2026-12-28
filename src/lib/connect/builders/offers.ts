import type { Base44Ai } from "@/components/admin/connect/Base44AiKey";
import { base44AiFor } from "@/lib/connect/base44Ai";
import { isDevelopersDocsEnabled } from "@/lib/developers/flags";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import { BUILDERS } from "./index";
import { buildersOn } from "./on";

/** A builder a person may choose in Connect a product, with what its steps need from the server. */
export interface BuilderOffer {
  id: BuiltWithPlatform;
  /** The guide its AI reads; null while this copy of YouGrow publishes no developer docs. */
  guideUrl: string | null;
  /** Its AI can have a key of its own (Base44, BASE44_MCP_ENABLED): What's next offers it. */
  ai: Base44Ai | null;
}

/** The builders whose switch is on, in the order the screens list them; none leaves Connect a product as it was. */
export function builderOffers(headers: Headers): BuilderOffer[] {
  return buildersOn().map((id) => ({
    id,
    guideUrl: isDevelopersDocsEnabled() ? `/developers/${BUILDERS[id].guide}` : null,
    ai: id === "base44" ? base44AiFor(headers) : null,
  }));
}
