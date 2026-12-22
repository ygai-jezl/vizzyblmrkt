import type { Metadata } from "next";

/**
 * Sign in with YouGrow's pages (website builder 9): no admin shell and no sidebar, like the sign in
 * page. The site's headers already keep them out of frames (frame-ancestors 'none').
 */
export const metadata: Metadata = {
  title: "Connect an app to YouGrow",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function OAuthLayout({ children }: { children: React.ReactNode }) {
  return children;
}
