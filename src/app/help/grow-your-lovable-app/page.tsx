import { notFound } from "next/navigation";
import GrowYourLovableAppHelp from "@/components/help/pages/grow-your-lovable-app";
import { helpMetadata } from "@/lib/help/metadata";
import { isLovableConnectEnabled } from "@/lib/connect/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("grow-your-lovable-app");
}

/** Served only while LOVABLE_CONNECT_ENABLED is on (with API v2, which it needs). */
export default function Page() {
  if (!isLovableConnectEnabled()) notFound();
  return <GrowYourLovableAppHelp />;
}
