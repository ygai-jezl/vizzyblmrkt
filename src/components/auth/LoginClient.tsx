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
}

const NO_LEGAL: LegalHrefs = { terms: null, privacy: null };

/**
 * /login in the browser: the server reads the switches and picks the page. When the door says the
 * account's own brand is stopped, that takes the page's place, whether the answer came to a sign in
 * here or to a page left open that came here with it (goToStoppedPage).
 */
export function LoginClient({ passwordSignin, selfServeSignup, legal }: LoginClientProps) {
  const [stopped, setStopped] = useState<string | null>(null);
  const showStopped = useCallback(() => {
    const brand = takeStoppedBrand();
    if (brand !== null) setStopped(brand);
  }, []);
  useEffect(showStopped, [showStopped]);

  async function signOutHere() {
    try {
      await signOut(getClientAuth());
    } catch {
      // The door made no session: only this browser's own sign-in was left to drop.
    }
    setStopped(null);
  }

  if (stopped !== null) return <BrandStoppedView brand={stopped} onSignOut={signOutHere} />;
  if (!passwordSignin) return <GoogleOnlyLogin onBrandStopped={showStopped} />;
  return <PasswordLogin selfServeSignup={selfServeSignup} legal={legal ?? NO_LEGAL} onBrandStopped={showStopped} />;
}
