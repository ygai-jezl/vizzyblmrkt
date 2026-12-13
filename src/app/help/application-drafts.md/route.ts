import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/application-drafts as Markdown, for AI assistants (only while RAISE_APPLICATIONS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseApplicationsEnabled() ? helpPageMarkdown("application-drafts") : null), MARKDOWN);
}
