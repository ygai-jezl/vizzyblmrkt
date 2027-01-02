import type { CopyKind } from "@/lib/pressReleases/copy";

/**
 * Puts a copy on the clipboard. HTML goes as both: pasted into an editor it keeps its headings and
 * links, and pasted into a box for code it is the code. Rejects when the browser doesn't allow it.
 */
export function toClipboard(copy: string, kind: CopyKind): Promise<void> {
  if (kind !== "html" || typeof ClipboardItem === "undefined") return navigator.clipboard.writeText(copy);
  const as = (type: string) => new Blob([copy], { type });
  return navigator.clipboard.write([new ClipboardItem({ "text/html": as("text/html"), "text/plain": as("text/plain") })]);
}
