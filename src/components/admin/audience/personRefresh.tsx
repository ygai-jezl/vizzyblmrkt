"use client";

import { createContext, useContext } from "react";

/**
 * Reload a person's page (their fields and timeline) after a panel inside it changed them, such as
 * the Intro panel's I sent it. WholePersonView provides it; null outside a person's page.
 */
export const PersonRefreshContext = createContext<(() => void) | null>(null);

export function usePersonRefresh(): (() => void) | null {
  return useContext(PersonRefreshContext);
}
