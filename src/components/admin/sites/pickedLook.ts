"use client";

import { useSyncExternalStore } from "react";

/**
 * The look picked for an idea's page plan, shared by Vizzy's plan card and the canvas comparing the
 * plan's looks (SITES_CANVAS_ENABLED), so a look picked on either is the one Write the draft sends.
 * Kept in the browser only, for this visit: nothing is saved until Vizzy writes.
 */

const picked = new Map<string, string>();
const listeners = new Set<() => void>();

export function setPickedLook(campaignId: string, key: string): void {
  if (picked.get(campaignId) === key) return;
  picked.set(campaignId, key);
  for (const hear of [...listeners]) hear();
}

export function pickedLookOf(campaignId: string): string | null {
  return picked.get(campaignId) ?? null;
}

function subscribe(hear: () => void): () => void {
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
  };
}

/** The look picked for this idea's plan, or null before one is picked. */
export function usePickedLook(campaignId: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => pickedLookOf(campaignId),
    () => null,
  );
}

/** The look of these to show: the one picked when it is one of them, else the first. */
export function shownLook<K extends string>(keys: readonly K[], pick: string | null): K | null {
  return (keys as readonly string[]).includes(pick ?? "") ? (pick as K) : (keys[0] ?? null);
}

/** For tests: forget every pick. */
export function forgetPickedLooks(): void {
  picked.clear();
  for (const hear of [...listeners]) hear();
}
