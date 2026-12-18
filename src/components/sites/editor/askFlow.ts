import { isVizzyBlockKind, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import type { PageCheck } from "@/lib/types/sitePage";
import type { SaveStatus } from "./autosave";

/**
 * Asking Vizzy about the selected block (VIZZY_SITES_ENABLED, website builder slice 6): wait for
 * every change to save, so Vizzy reads the words the person sees, then send "On the Hero block of
 * <idea>'s page: …" into the Vizzy panel. A change that won't save stops the ask and says why.
 * Pure: the editor hands in its save and its panel.
 */

/** The most an ask takes, in characters. */
export const ASK_MAX = 300;

/** "cancelled": the ask was let go while it waited (its block left the page), so nothing was sent. */
export type AskOutcome = "asked" | "empty" | "cancelled" | Exclude<SaveStatus, "saved" | "waiting" | "saving">;

/** An ask as it is sent: on one line, spaces joined, and no longer than ASK_MAX. */
export function cleanAsk(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, ASK_MAX);
}

export async function askAfterSave(input: {
  text: string;
  /** Saves now and answers how saving settled. */
  whenSaved: () => Promise<SaveStatus>;
  /** Sends the words into the Vizzy panel and opens it. */
  send: (words: string) => void;
  /** The words sent, from the ask. */
  words: (ask: string) => string;
  /** Whether the ask still stands once saving settled; one let go meanwhile sends nothing and says nothing. */
  wanted?: () => boolean;
}): Promise<AskOutcome> {
  const ask = cleanAsk(input.text);
  if (!ask) return "empty";
  const status = await input.whenSaved();
  if (input.wanted && !input.wanted()) return "cancelled";
  if (status === "failed" || status === "invalid" || status === "conflict") return status;
  if (status !== "saved") return "failed";
  input.send(input.words(ask));
  return "asked";
}

/**
 * The block Fix with Vizzy asks about for a check: house words advice on a block Vizzy can reword.
 * Never Proof, whose quotes stay word for word (its advice says to edit or remove them yourself),
 * and never a block the person added from Add a block, which Vizzy doesn't write.
 */
export function blockToFix(check: PageCheck, draft: PageDraft): Block | null {
  if (check.code !== "house_words" || check.stops || !check.blockId) return null;
  const block = draft.blocks.find((b) => b.id === check.blockId);
  return block && block.kind !== "proof" && isVizzyBlockKind(block.kind) ? block : null;
}
