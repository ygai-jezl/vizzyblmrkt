import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import { isBase44McpEnabled } from "./flags";

/**
 * What route 2's screens need (Work task 34, BASE44_MCP_ENABLED): this copy's addresses, for the
 * settings a person fills in Base44. Null while the switch is off, so the screens show route 1 only.
 */
export function base44AiFor(h: Headers): { urls: ReturnType<typeof connectUrlsFor> } | null {
  if (!isBase44McpEnabled()) return null;
  return { urls: connectUrlsFor(platformOrigin() || originFromHeaders(h), true) };
}
