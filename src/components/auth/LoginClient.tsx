"use client";

import { useCallback, useEffect, useState } from "react";
import { signOut } from "firebase/auth";
import { takeStoppedBrand } from "@/lib/auth/clientSession";
import { getClientAuth } from "@/lib/auth/firebaseClient";
import { GoogleOnlyLogin } from "./GoogleOnlyLogin";
import { PasswordLogin } from "./PasswordLogin";
import { BrandStoppedView, type LegalHrefs } from "./views";

export interface LoginClientProps {
  /** Password sign-in can be offered (isPasswordSigninAvailable). Off: the Google-only page, as before. */
  passwordSignin: boolean;
  /** Anyone may create an account (isSelfServeSignupOpen); off, only addresses an admin added. */
  selfServeSignup: boolean;
  /** The legal pages this copy publishes, linked under Create account. */
  legal?: LegalHrefs;
  /** The brand this browser was signed in to when it was stopped, by name (stoppedBrandHere). */
  stoppedBrand?: string | null;
}

const NO_LEGAL: LegalHrefs = { terms: null, privacy: null };

/**
 * /login in the browser: the server reads the switches and picks the page. When the account's own
 * brand is stopped, that takes the page's place, whether the door said so to a sign in here or to a
 * page left open that came here with it (goToStoppedPage), or the server found this browser's session
 * ended with the brand (stoppedBrand).
 */
export function LoginClient({ passwordSignin, selfServeSignup, legal, stoppedBrand }: LoginClientProps) {
  const [stopped, setStopped] = useState<string | null>(stoppedBrand ?? null);
  const showStopped = useCallback(() => {
    const brand = takeStoppedBrand();
    if (brand !== null) setStopped(brand);
  }, []);
  useEffect(showStopped, [showStopped]);

  async function signOutHere() {
    // Both halves: the ended session, or /login would say it again, and this browser's own sign-in.
    // Neither can let anyone in, so the sign-in page comes back whatever happens to them.
    await Promise.allSettled([fetch("/api/auth/session", { method: "DELETE" }), (async () => signOut(getClientAuth()))()]);
    setStopped(null);
  }

  if (stopped !== null) return <BrandStoppedView brand={stopped} onSignOut={signOutHere} />;
  if (!passwordSignin) return <GoogleOnlyLogin onBrandStopped={showStopped} />;
  return <PasswordLogin selfServeSignup={selfServeSignup} legal={legal ?? NO_LEGAL} onBrandStopped={showStopped} />;
}
