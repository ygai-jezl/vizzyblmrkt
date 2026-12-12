"use client";

import { useEffect, useRef } from "react";
import { sendVisitBeacon } from "@/lib/analytics/viewBeacon";

/**
 * The hosted waitlist page's visit, sent once per page load. The page renders this only while the
 * server counts visits (SITES_VISITS_ENABLED) and never for a link only list. No cookie is read or
 * set; the visit keeps the page, its source and the browser class, nothing about the person.
 */
export function VisitBeacon({ campaignId }: { campaignId: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    sendVisitBeacon(campaignId, "hosted");
  }, [campaignId]);
  return null;
}
