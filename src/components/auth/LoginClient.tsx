"use client";

import { useCallback, useEffect, useState } from "react";
import type { FoundersHere } from "@/lib/auth/accessDenied";
import { openBrand, signOutHere, takeStoppedBrand } from "@/lib/auth/clientSession";
import { AUTH_MESSAGES, type ClosedBrand } from "@/lib/auth/messages";
import type { LegalHrefs } from "@/lib/legal/hrefs";
import { GoogleOnlyLogin } from "./GoogleOnlyLogin";
import { PasswordLogin } from "./PasswordLogin";
import { BrandClosedView } from "./views";

export interface LoginClientProps {
  /** Password sign-in can be offered (isPasswordSigninAvailable). Off: the Google-only page, as before. */
  passwordSignin: boolean;
  /** Anyone may create an account (isSelfServeSignupOpen); off, only addresses an admin added. */
  selfServeSignup: boolean;
  /** Whether founders sign in here too, who are on no list, and whether one may be coming with a sign-up link. */
  founders: FoundersHere;
  /** The legal pages this copy publishes, linked under Create account. */
  legal?: LegalHrefs;
  /** The brand this browser had open when it was stopped or deleted (closedBrandHere). */
  closed?: ClosedBrand | null;
}

const NO_LEGAL: LegalHrefs = { terms: null, privacy: null };

/**
 * /login in the browser: the server reads the switches and picks the page. When the account's own
 * brand is stopped, that takes the page's place, whether the door said so to a sign in here or to a
 * page left open that came here with it (goToStoppedPage), or the server found this browser's session
 * ended with the brand (closed). So does a brand they had switched to that was stopped or deleted: they
 * are still signed in, and the button takes them to their own.
 */
export function LoginClient({ passwordSignin, selfServeSignup, founders, legal, closed: found }: LoginClientProps) {
  const [closed, setClosed] = useState<ClosedBrand | null>(found ?? null);
  const [error, setError] = useState<string | null>(null);
  const showStopped = useCallback(() => {
    const brand = takeStoppedBrand();
    if (brand !== null) setClosed((c) => c ?? { brand, own: null });
  }, []);
  useEffect(showStopped, [showStopped]);

  async function leave() {
    // The ended session goes too, or /login would say it again. The sign-in page comes back whatever
    // happens to it.
    await signOutHere();
    setClosed(null);
  }

  async function goHome(tenantId: string) {
    setError(null);
    const { status } = await openBrand(tenantId);
    // A whole page load, so nothing of the closed brand is left on it.
    if (status === 200) window.location.assign("/admin");
    // Their session ran out while they read this: sign in, then.
    else if (status === 401) setClosed(null);
    else setError(AUTH_MESSAGES.somethingWentWrong);
  }

  if (closed) return <BrandClosedView closed={closed} error={error} onLeave={() => (closed.own ? goHome(closed.own.id) : leave())} />;
  if (!passwordSignin) return <GoogleOnlyLogin founders={founders} onBrandStopped={showStopped} />;
  return <PasswordLogin selfServeSignup={selfServeSignup} founders={founders} legal={legal ?? NO_LEGAL} onBrandStopped={showStopped} />;
}
