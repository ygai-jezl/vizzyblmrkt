import { isCarouselsEnabled } from "@/lib/carousel/flags";

/**
 * Show Vizzy your product (Work task 90): pictures of a product's screens, from the Chrome add-on, a
 * public link or a file, that somebody keeps or bins. Off unless "true" (listed in the switch list,
 * turned on per deployment). Off: its route answers 503 and every screen is as before.
 */
export function isProductScreensEnabled(): boolean {
  return process.env.PRODUCT_SCREENS_ENABLED === "true";
}

/** Whether any brand here could show its product, which takes carousels too. It's what the help pages go by. */
export const isShowProductOn = (): boolean => isProductScreensEnabled() && isCarouselsEnabled();
