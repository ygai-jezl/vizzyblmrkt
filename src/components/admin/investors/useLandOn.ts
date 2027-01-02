"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * Lands focus once what was pressed has gone: on the first of these ids there is, as soon as it is
 * drawn. Someone already in a field somewhere else stays there. `drawn`: what they are on is on the page.
 */
export function useLandOn(drawn = true): Dispatch<SetStateAction<readonly string[] | null>> {
  const [landOn, setLandOn] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (!landOn || !drawn) return;
    const el = landOn.map((id) => document.getElementById(id)).find((x) => x);
    if (el && (!document.activeElement || document.activeElement.contains(el))) el.focus();
    setLandOn(null);
  }, [landOn, drawn]);
  return setLandOn;
}
