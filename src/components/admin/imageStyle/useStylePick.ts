"use client";

import { useState } from "react";

/**
 * An image's own style in its menu, and whether a person changed the menu since it opened on this
 * image. Only that is their pick for it (PICKS_KEPT_ENABLED, Work task 54): a style saved with the
 * image earlier, or brought along by a template, shows in the menu with nobody choosing it now.
 * `image` names the image where one panel stays open as a person moves between them, so the menu
 * opens again on each one's own style.
 */
export function useStylePick(saved: string | null, image = ""): { styleId: string | null; stylePicked: boolean; pickStyle: (next: string | null) => void } {
  const [last, setLast] = useState({ image, styleId: saved, picked: false });
  const now = last.image === image ? last : { image, styleId: saved, picked: false };
  if (now !== last) setLast(now);
  return { styleId: now.styleId, stylePicked: now.picked, pickStyle: (styleId) => setLast({ image, styleId, picked: true }) };
}
