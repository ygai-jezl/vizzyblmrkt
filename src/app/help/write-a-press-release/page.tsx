import { notFound } from "next/navigation";
import WriteAPressReleaseHelp from "@/components/help/pages/write-a-press-release";
import { helpMetadata } from "@/lib/help/metadata";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("write-a-press-release");

/** Served only while PRESS_RELEASES_ENABLED is on. */
export default function Page() {
  if (!isPressReleasesEnabled()) notFound();
  return <WriteAPressReleaseHelp />;
}
