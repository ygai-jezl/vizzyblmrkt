"use client";

import { useSyncExternalStore } from "react";

/**
 * The look picked for an idea's page plan, shared by Vizzy's plan card and the canvas comparing the
 * plan's looks (SITES_CANVAS_ENABLED), so a look picked on either is the one Write the draft sends.
 * One pick per plan, by the idea and the looks it dealt, so a later plan with other looks keeps its
 * own. Both show the look with shownLook, so they agree. Kept in the browser only, for this visit:
 * nothing is saved until Vizzy writes.
 */

const picked = new Map<string, string>();
const listeners = new Set<() => void>();

/** A plan's pick, by its idea and the looks it dealt, in order. */
export function planPick(campaignId: string, looks: readonly string[]): string {
  return JSON.stringify([campaignId, ...looks]);
}

export function setPickedLook(plan: string, look: string): void {
  if (picked.get(plan) === look) return;
  picked.set(plan, look);
  for (const hear of [...listeners]) hear();
}

export function pickedLookOf(plan: string): string | null {
  return picked.get(plan) ?? null;
}

function subscribe(hear: () => void): () => void {
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
  };
}

/** The look picked for this plan (planPick), or null before one is picked. */
export function usePickedLook(plan: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => pickedLookOf(plan),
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
