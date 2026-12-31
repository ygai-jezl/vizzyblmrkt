"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { isNavV2Phase2Enabled } from "@/lib/nav/flags";
import { ADMIN_THEME_ROOT_ID, themeCookie, type ThemePreference } from "@/lib/theme";
import { PhoneShell } from "./PhoneShell";

interface AdminTheme {
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
}

const ThemeContext = createContext<AdminTheme | null>(null);

/**
 * The admin shell's theme boundary. With an explicit choice it carries
 * `data-theme`, which the Tailwind `darkMode` variant honours for everything
 * inside; with System it carries nothing, so `dark:` follows the OS as before.
 * `initial` comes from the cookie on the server, so the first paint is already right.
 * `phone` (PHONE_LAYOUT_ENABLED, from the server) lays the shell out for a phone too: PhoneShell
 * holds what its parts share, and `data-phone` is for globals.css.
 */
export function AdminThemeRoot({ initial, phone = false, children }: { initial: ThemePreference; phone?: boolean; children: ReactNode }) {
  const [preference, setState] = useState<ThemePreference>(initial);
  const setPreference = useCallback((pref: ThemePreference) => {
    setState(pref);
    document.cookie = themeCookie(pref, window.location.protocol === "https:");
  }, []);
  const explicit = preference === "system" ? undefined : preference;
  return (
    <ThemeContext.Provider value={{ preference, setPreference }}>
      <div
        id={ADMIN_THEME_ROOT_ID}
        data-theme={explicit}
        data-palette={isNavV2Phase2Enabled() ? "v2" : undefined}
        data-phone={phone ? "" : undefined}
        style={explicit ? { colorScheme: explicit } : undefined}
        className="yg-shell flex min-h-screen bg-shell-page"
      >
        <PhoneShell enabled={phone}>{children}</PhoneShell>
      </div>
    </ThemeContext.Provider>
  );
}

/** The theme control, or null outside the nav v2 shell. */
export function useAdminTheme(): AdminTheme | null {
  return useContext(ThemeContext);
}

/** For libraries with their own theming (React Flow's `colorMode`). */
export function useAdminColorMode(): ThemePreference {
  return useContext(ThemeContext)?.preference ?? "system";
}

/**
 * Where portals should render so they stay inside the theme boundary. Null until
 * mounted (and outside the shell), which Radix and callers treat as <body>.
 */
export function useThemePortalContainer(): HTMLElement | null {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useEffect(() => setContainer(document.getElementById(ADMIN_THEME_ROOT_ID)), []);
  return container;
}
