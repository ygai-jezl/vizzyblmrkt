import { lifecycleAdmin, respond } from "@/lib/connect/admin";
import { forTenant } from "@/lib/tenant";
import { buildIntegrationGuide } from "@/lib/connect/integrationGuide";
import { latestUsableMap } from "@/lib/connect/repoAnalysis";
import { docsOrigin, isDevelopersDocsEnabled } from "@/lib/developers/flags";
import { originFromHeaders } from "@/lib/http/origin";
import { countBrandAssetsUpTo } from "@/lib/admin/brandAssets";
import { mayShowProduct } from "@/lib/productScreens/access";
import type { TenantContext } from "@/lib/tenant/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** This connection's integration guide: what the customer's developers need to build. */
export async function GET(req: Request, { params }: { params: Promise<{ connectionId: string }> }) {
  const gate = await lifecycleAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { connectionId } = await params;
  const connection = await forTenant(gate.ctx).productConnections.getById(connectionId);
  if (!connection) return respond({ status: 404, body: { error: "not_found" } });
  const [analysis, screens] = await Promise.all([latestUsableMap(gate.ctx, connectionId), screensKept(gate.ctx)]);
  return respond({ status: 200, body: { ...(screens ? { screens } : {}), guide: buildIntegrationGuide({ connection, analysis, origin: docsOrigin(originFromHeaders(req.headers)), productName: connection.name, docs: isDevelopersDocsEnabled() }) } });
}

/** Whether the brand has shown Vizzy its product, for the Setup tab. Null when it may not, or can't be read just now. */
async function screensKept(ctx: TenantContext): Promise<{ kept: number } | null> {
  try {
    return (await mayShowProduct(ctx)) ? { kept: await countBrandAssetsUpTo(ctx, "screenshot", 1) } : null;
  } catch {
    return null;
  }
}
