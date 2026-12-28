import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { publishesPages } from "@/lib/sites/built/hosts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/publish-a-built-page as Markdown, for AI assistants (only while this copy publishes pages). */
export function GET() {
  return helpFile(() => (publishesPages() ? helpPageMarkdown("publish-a-built-page") : null), MARKDOWN);
}
