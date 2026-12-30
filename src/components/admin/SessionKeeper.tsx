"use client";

import { useEffect, useState } from "react";
import { signInWithPopup, signOut } from "firebase/auth";
import { getClientAuth, googleProvider } from "@/lib/auth/firebaseClient";
import { accessDeniedMessage, WORKSPACE_NOT_SET_UP_MESSAGE } from "@/lib/auth/accessDenied";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { authErrorCode } from "@/lib/auth/passwordClient";
import {
  goToStoppedPage,
  installSessionFetchInterceptor,
  msSinceSessionMint,
  mustSignOut,
  refreshSession,
  REMINT_AFTER_MS,
  SESSION_EXPIRED_EVENT,
  setPageBrand,
  signBackInTo,
} from "@/lib/auth/clientSession";

/** How often the proactive timer re-checks the mint age. */
const REFRESH_CHECK_MS = 10 * 60 * 1000;

/**
 * Keeps the admin session alive and recovers when it dies (the session
 * cookie has a hard 5-day expiry; see clientSession.ts). Mounted once in the
 * admin layout. Proactively re-mints on mount / tab focus / a slow timer, and
 * installs the 401 fetch interceptor. Only when silent recovery is impossible
 * does it overlay a re-auth prompt — in place, so a canvas full of unsaved
 * work survives the sign-in and the operator can simply retry their action.
 * `brandId`: the brand the page was opened in, which has to be open again
 * before its work can be saved. `founder`: that brand was made with a sign-up
 * link, so whoever has it open is on no list, and any Google account of theirs
 * can be picked.
 */
export function SessionKeeper({ brandId, founder }: { brandId: string; founder: boolean }) {
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // First, so the check below knows it.
  useEffect(() => {
    setPageBrand(brandId);
    return () => setPageBrand(null);
  }, [brandId]);

  useEffect(() => {
    installSessionFetchInterceptor();
    const onExpired = () => setExpired(true);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);

    const maybeRefresh = () => {
      const age = msSinceSessionMint();
      // Unknown age (fresh browser / pre-existing login) counts as stale: an
      // extra re-mint is idempotent and stamps the age for next time.
      if (age === null || age >= REMINT_AFTER_MS) void refreshSession();
    };
    maybeRefresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") maybeRefresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", maybeRefresh);
    const timer = window.setInterval(maybeRefresh, REFRESH_CHECK_MS);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", maybeRefresh);
      window.clearInterval(timer);
    };
  }, []);

  async function signBackIn() {
    setBusy(true);
    setError(null);
    try {
      const cred = await signInWithPopup(getClientAuth(), googleProvider({ anyone: founder }));
      const result = await signBackInTo(brandId, cred.user);
      if (result === "ok" || result === "brand_stopped") {
        // Before the page leaves too: whoever stays for their unsaved words has to get at them.
        setExpired(false);
        setBusy(false);
        if (result === "brand_stopped") goToStoppedPage();
        return;
      }
      // The door removed an account it couldn't trust, or moved a renamed Google address (which
      // revoked this sign-in): drop the sign-in so the next try starts fresh.
      if (mustSignOut(result)) await signOut(getClientAuth()).catch(() => undefined);
      setError(
        result === "forbidden"
          ? accessDeniedMessage(founder ? "some" : "none")
          : result === "not_set_up"
            ? WORKSPACE_NOT_SET_UP_MESSAGE
            : result === "sign_in_again"
              ? AUTH_MESSAGES.signInAgainBody
              : result === "address_updated"
                ? AUTH_MESSAGES.googleAddressChanged
                : result === "brand_unreadable"
                  ? AUTH_MESSAGES.brandUnreadable
                  : result === "other_brand"
                    ? AUTH_MESSAGES.otherBrand
                    : "Sign-in failed. Please try again.",
      );
    } catch (err) {
      // A password account's address: Google can't sign it in here, the sign-in page can.
      setError(
        authErrorCode(err) === "auth/account-exists-with-different-credential"
          ? AUTH_MESSAGES.usePasswordInstead
          : "Sign-in failed. Please try again.",
      );
    }
    setBusy(false);
  }

  if (!expired) return null;

  const next = encodeURIComponent(window.location.pathname + window.location.search);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-lg border border-neutral-200 bg-white p-6 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Your session has expired</h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Sign back in to continue — your unsaved work stays right here.
          </p>
        </div>
        <button
          onClick={signBackIn}
          disabled={busy}
          className="w-full rounded-md bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
        >
          {busy ? "Signing in…" : "Sign in with Google"}
        </button>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <p className="text-center text-xs text-neutral-400">
          <a href={`/login?next=${next}`} className="underline hover:text-neutral-600">
            Go to the sign-in page instead
          </a>{" "}
          (unsaved changes will be lost)
        </p>
      </div>
    </div>
  );
}
