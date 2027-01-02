import { helpFile, helpPageMarkdown, MARKDOWN } from "@/lib/help/agentFiles";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/write-a-press-release as Markdown, for AI assistants (only while PRESS_RELEASES_ENABLED is on). */
export function GET() {
  return helpFile(() => (isPressReleasesEnabled() ? helpPageMarkdown("write-a-press-release") : null), MARKDOWN);
}
