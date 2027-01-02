import { isShowProductOn } from "@/lib/productScreens/flags";
import { helpFile, helpPageMarkdown, MARKDOWN } from "@/lib/help/agentFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/show-vizzy-your-product as Markdown, for AI assistants (only while PRODUCT_SCREENS_ENABLED and CAROUSELS_ENABLED are on). */
export function GET() {
  return helpFile(() => (isShowProductOn() ? helpPageMarkdown("show-vizzy-your-product") : null), MARKDOWN);
}
