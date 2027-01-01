import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/start-your-brand as Markdown, for AI assistants (only while SIGNUP_LINKS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isSignupLinksEnabled() ? helpPageMarkdown("start-your-brand") : null), MARKDOWN);
}
