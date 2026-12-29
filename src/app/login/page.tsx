import { LoginClient } from "@/components/auth/LoginClient";
import { isPasswordSigninAvailable, isSelfServeSignupOpen, isSignupLinksEnabled } from "@/lib/auth/flags";
import { closedBrandHere } from "@/lib/auth/session";
import { legalHrefs } from "@/lib/legal/hrefs";

// The sign-in switches are read on each request, so turning one on needs no new build.
export const dynamic = "force-dynamic";

/**
 * Admin sign in. With password sign-in unavailable (switch off, or no way to deliver the code)
 * this is the Google-only page, unchanged. Someone whose brand was closed while they had it open is
 * told so instead.
 */
export default async function LoginPage() {
  const passwordSignin = isPasswordSigninAvailable();
  return (
    <LoginClient
      passwordSignin={passwordSignin}
      selfServeSignup={passwordSignin && isSelfServeSignupOpen()}
      signupLinks={isSignupLinksEnabled()}
      legal={passwordSignin ? legalHrefs() : undefined}
      closed={await closedBrandHere()}
    />
  );
}
