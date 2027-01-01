import { LoginClient } from "@/components/auth/LoginClient";
import { isPasswordSigninAvailable, isSelfServeSignupOpen } from "@/lib/auth/flags";
import { closedBrandHere } from "@/lib/auth/session";
import { legalHrefs } from "@/lib/legal/hrefs";
import { foundersHere } from "@/lib/signupLinks/founders";

// The sign-in switches are read on each request, so turning one on needs no new build.
export const dynamic = "force-dynamic";

/**
 * Admin sign in. With password sign-in unavailable (switch off, or no way to deliver the code)
 * this is the Google-only page, unchanged where no founder signs in. Someone whose brand was closed
 * while they had it open is told so instead.
 */
export default async function LoginPage() {
  const passwordSignin = isPasswordSigninAvailable();
  const [founders, closed] = await Promise.all([foundersHere(), closedBrandHere()]);
  return (
    <LoginClient
      passwordSignin={passwordSignin}
      selfServeSignup={passwordSignin && isSelfServeSignupOpen()}
      founders={founders}
      legal={passwordSignin ? legalHrefs() : undefined}
      closed={closed}
    />
  );
}
