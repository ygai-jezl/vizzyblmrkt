"use client";

import { useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { LogOut } from "lucide-react";
import { getClientAuth } from "@/lib/auth/firebaseClient";
import { safeNextPath } from "@/lib/auth/clientSession";
import { mayLeaveBrand } from "./saving/leaving";

/** Where sign out goes: /login, with ?next= only for a path safeNextPath accepts. */
export function loginPath(next?: string): string {
  const back = safeNextPath(next);
  return back ? `/login?next=${encodeURIComponent(back)}` : "/login";
}

/**
 * The server's sign out. `keepBrand` keeps the brand chosen, for Sign in again: a plain sign out
 * starts the next session at the person's home brand.
 */
export function signOutUrl(o: { keepBrand?: boolean } = {}): string {
  return o.keepBrand ? "/api/auth/session?keep=brand" : "/api/auth/session";
}

function useSignOutTo(next: string | undefined, keepBrand: boolean): () => Promise<void> {
  const router = useRouter();
  const login = loginPath(next);
  return async function logout() {
    if (!mayLeaveBrand()) return;
    await fetch(signOutUrl({ keepBrand }), { method: "DELETE" });
    try {
      await signOut(getClientAuth());
    } catch {
      // ignore: the server session cookie is already cleared
    }
    router.push(login);
    router.refresh();
  };
}

/**
 * Clears the server session and Firebase sign-in, then goes to /login. With `next`, a path on this
 * copy checked by safeNextPath, the fresh sign-in comes back there (afterSignInPath reads it).
 * The next session starts at the person's home brand.
 */
export function useSignOut(next?: string): () => Promise<void> {
  return useSignOutTo(next, false);
}

/**
 * Sign in again, for a screen that needs a recent sign in (making a key): signs out, and the fresh
 * sign in comes back to `next` in the brand it left, so a path that names one of the brand's
 * ideas still opens. The server checks that brand against whoever signs in, as it does for every
 * brand switch, and falls back to their home brand.
 */
export function useSignInAgain(next: string): () => Promise<void> {
  return useSignOutTo(next, true);
}

export function LogoutButton({ variant = "link" }: { variant?: "link" | "icon" }) {
  const logout = useSignOut();

  if (variant === "icon") {
    return (
      <button
        onClick={logout}
        aria-label="Sign out"
        title="Sign out"
        className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
      >
        <LogOut size={16} />
      </button>
    );
  }

  return (
    <button
      onClick={logout}
      className="text-sm text-neutral-500 underline underline-offset-4 hover:text-neutral-800 dark:hover:text-neutral-200"
    >
      Sign out
    </button>
  );
}
