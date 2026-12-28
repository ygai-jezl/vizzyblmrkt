import { notFound } from "next/navigation";
import ConnectYourN8nProductHelp from "@/components/help/pages/connect-your-n8n-product";
import { helpMetadata } from "@/lib/help/metadata";
import { isN8nConnectEnabled } from "@/lib/connect/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("connect-your-n8n-product");
}

/** Served only while N8N_CONNECT_ENABLED is on (with API v2, which it needs). */
export default function Page() {
  if (!isN8nConnectEnabled()) notFound();
  return <ConnectYourN8nProductHelp />;
}
