import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { ProductsHome } from "@/components/admin/connect/ProductsHome";
import { base44AiFor } from "@/lib/connect/base44Ai";
import { isBase44ConnectEnabled } from "@/lib/connect/flags";
import { isDevelopersDocsEnabled } from "@/lib/developers/flags";

export const dynamic = "force-dynamic";

/**
 * Products — connect your own product (or a Sandbox) so lifecycle journeys know
 * your users and their onboarding state. Flag-gated (LIFECYCLE_ENABLED).
 */
export default async function ProductsPage() {
  const ctx = await requireAdminContext();
  if (!isLifecycleEnabled()) notFound();
  const base44 = isBase44ConnectEnabled() ? { guideUrl: isDevelopersDocsEnabled() ? "/developers/base44" : null, ai: base44AiFor(await headers()) } : null;
  return <ProductsHome canEdit={ctx.role === "admin"} base44={base44} />;
}
