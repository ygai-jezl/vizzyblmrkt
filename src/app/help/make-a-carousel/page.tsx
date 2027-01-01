import { notFound } from "next/navigation";
import MakeACarouselHelp from "@/components/help/pages/make-a-carousel";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { helpMetadata } from "@/lib/help/metadata";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("make-a-carousel");

/** Served only while CAROUSELS_ENABLED is on. */
export default function Page() {
  if (!isCarouselsEnabled()) notFound();
  return <MakeACarouselHelp />;
}
