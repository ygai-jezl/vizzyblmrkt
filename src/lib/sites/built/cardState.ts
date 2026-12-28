import { BUILT_PAGE_LIMITS, NEVER_SHOWN_CHECKS } from "@/lib/types/builtPage";
import { SITE_ADDRESS_MAX, SITE_ADDRESS_MIN, SITE_ADDRESSES_A_BRAND } from "@/lib/types/siteAddress";
import type { BuiltCard } from "./card";
import { ADDRESS_ERRORS, BUILT_ERRORS, builtLine } from "./words";

/**
 * What the buttons on Page from your editor may do, and what a refusal says (Work task 28). The
 * server decides again on every press (publish.ts, preview.ts): these only keep a button that can't
 * work from looking as if it could.
 *
 * Pure: the card uses it in the browser.
 */

const has = (card: BuiltCard, stops: (c: NonNullable<BuiltCard["draft"]>["checks"][number]) => boolean) => card.draft?.checks.some((c) => c.result === "stops" && stops(c)) ?? false;

/** Why Publish can't be pressed, or null when it can. */
export function publishStop(card: BuiltCard): "not_open" | "taken_down" | "no_draft" | "stops" | "draft_is_live" | "no_address" | null {
  const { draft, hosting } = card;
  if (!hosting?.open) return "not_open";
  if (hosting.takenDown) return "taken_down";
  if (!draft) return "no_draft";
  if (has(card, () => true)) return "stops";
  if (hosting.draftIsLive) return "draft_is_live";
  return hosting.address ? null : "no_address";
}

/** Whether the draft can be previewed: it needs no address, and only a page that isn't safe to show anyone gets none. */
export function canPreview(card: BuiltCard): boolean {
  const { draft, hosting } = card;
  return Boolean(draft && hosting?.open && !hosting.takenDown) && !has(card, (c) => NEVER_SHOWN_CHECKS.has(c.code)) && !hosting?.preview?.ofDraft;
}

/** Whether the page is there for visitors: published, and not taken down since. */
export const isOut = (card: BuiltCard): boolean => Boolean(card.hosting?.live && !card.hosting.takenDown);

/** Whether an earlier version can be made live now. */
export const canRestore = (card: BuiltCard): boolean => Boolean(card.hosting?.open && !card.hosting.takenDown && card.hosting.address);

/** What a refused action says, by the API's reason. A reason nobody wrote words for reads as `failed`. */
export function builtError(code: unknown): string {
  const text = typeof code === "string" && Object.hasOwn(BUILT_ERRORS, code) ? BUILT_ERRORS[code as keyof typeof BUILT_ERRORS] : BUILT_ERRORS.failed;
  return builtLine(text, { versions: String(BUILT_PAGE_LIMITS.versions) });
}

/** What a name that couldn't be used says, by the API's reason. The rest are the card's own. */
export function addressError(code: unknown): string {
  if (typeof code !== "string" || !Object.hasOwn(ADDRESS_ERRORS, code)) return builtError(code);
  return builtLine(ADDRESS_ERRORS[code as keyof typeof ADDRESS_ERRORS], { min: String(SITE_ADDRESS_MIN), max: String(SITE_ADDRESS_MAX), most: String(SITE_ADDRESSES_A_BRAND) });
}
