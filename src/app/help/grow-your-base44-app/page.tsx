import { notFound } from "next/navigation";
import GrowYourBase44AppHelp from "@/components/help/pages/grow-your-base44-app";
import { helpMetadata } from "@/lib/help/metadata";
import { isBase44ConnectEnabled } from "@/lib/connect/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("grow-your-base44-app");
}

/** Served only while BASE44_CONNECT_ENABLED is on (with API v2, which it needs). */
export default function Page() {
  if (!isBase44ConnectEnabled()) notFound();
  return <GrowYourBase44AppHelp />;
}
