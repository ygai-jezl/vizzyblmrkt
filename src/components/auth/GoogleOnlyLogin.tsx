"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithPopup, signOut } from "firebase/auth";
import { getClientAuth, googleProvider } from "@/lib/auth/firebaseClient";
import { accessDeniedMessage, WORKSPACE_NOT_SET_UP_MESSAGE, signInNote, type FoundersHere } from "@/lib/auth/accessDenied";
import { goToStartPage, mintSession, mustSignOut } from "@/lib/auth/clientSession";
import { AUTH_LABELS, AUTH_MESSAGES } from "@/lib/auth/messages";
import { afterSignInPath } from "@/lib/auth/passwordClient";
import { START_WORDS } from "@/lib/signupLinks/words";
import { GoogleMark } from "./parts";

/**
 * The sign-in page while password sign-in is unavailable: Google only, the same page and
 * behaviour as before password sign-in existed. Where `founders` come back through it too, it speaks to
 * them as well. `onBrandStopped`: the account's own brand is stopped, and LoginClient says so in this
 * page's place.
 */
export function GoogleOnlyLogin({ founders, onBrandStopped }: { founders: FoundersHere; onBrandStopped: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const cred = await signInWithPopup(getClientAuth(), googleProvider({ anyone: founders !== "none" }));
      const result = await mintSession(cred.user);
      if (result === "forbidden" || result === "not_set_up") {
        setError(result === "forbidden" ? accessDeniedMessage(founders) : WORKSPACE_NOT_SET_UP_MESSAGE);
        setBusy(false);
        return;
      }
      // The door removed an account it couldn't trust, or moved a renamed Google address (which
      // revoked this sign-in): drop the sign-in so the next try starts fresh.
      if (mustSignOut(result)) await signOut(getClientAuth()).catch(() => undefined);
      if (result === "address_updated") {
        setError(AUTH_MESSAGES.googleAddressChanged);
        setBusy(false);
        return;
      }
      if (result === "brand_stopped") return onBrandStopped();
      // They came with a sign-up link and stopped before their brand: back to its page, for the rest.
      if (result === "name_your_brand") return goToStartPage();
      const again = result === "brand_unreadable" ? AUTH_MESSAGES.brandUnreadable : result === "link_unreadable" ? START_WORDS.linkUnreadable : result === "link_closed" ? START_WORDS.closedSince : null;
      if (again) {
        setError(again);
        setBusy(false);
        return;
      }
      if (result !== "ok") throw new Error("session");
      // Return to where the session expired (validated, internal paths only);
      // read at click time so the client page needs no useSearchParams Suspense.
      router.push(afterSignInPath(window.location.search));
      router.refresh();
    } catch {
      setError("Sign-in failed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6">
      <div className="space-y-1 text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-neutral-500">
          YouGrow
        </p>
        <h1 className="text-2xl font-semibold">{founders === "none" ? "Admin sign in" : AUTH_LABELS.signInTitle}</h1>
      </div>
      <button
        onClick={signIn}
        disabled={busy}
        className="flex w-full items-center justify-center gap-3 rounded-md border border-neutral-300 px-4 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900"
      >
        <GoogleMark />
        {busy ? "Signing in…" : "Sign in with Google"}
      </button>
      {error ? <p className="text-center text-sm text-red-600">{error}</p> : null}
      <p className="text-center text-xs text-neutral-400">
        {signInNote(founders)}
      </p>
    </main>
  );
}
