import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { ConnectionDetail } from "@/components/admin/connect/ConnectionDetail";
import { base44AiFor } from "@/lib/connect/base44Ai";
import { builderSignIn } from "@/lib/connect/builders/signIn";

export const dynamic = "force-dynamic";

/** One connected product: sandbox, event debugger, users, context test, catalog, settings. */
export default async function ConnectionPage({ params }: { params: Promise<{ connectionId: string }> }) {
  const ctx = await requireAdminContext();
  if (!isLifecycleEnabled()) notFound();
  const { connectionId } = await params;
  const h = await headers();
  return <ConnectionDetail connectionId={connectionId} canEdit={ctx.role === "admin"} base44Ai={base44AiFor(h)} signIn={builderSignIn(h)} />;
}
