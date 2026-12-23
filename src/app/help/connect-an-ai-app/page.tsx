import { notFound } from "next/navigation";
import ConnectAnAiAppHelp from "@/components/help/pages/connect-an-ai-app";
import { helpMetadata } from "@/lib/help/metadata";
import { isHelpPageShown } from "@/lib/help/pages";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("connect-an-ai-app");
}

/** Served only while apps may sign in (MCP_SIGN_IN_ENABLED, with Work keys). */
export default function Page() {
  if (!isHelpPageShown({ onlyWhen: "mcp_sign_in" })) notFound();
  return <ConnectAnAiAppHelp />;
}
