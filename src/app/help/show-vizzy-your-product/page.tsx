import { notFound } from "next/navigation";
import ShowVizzyYourProductHelp from "@/components/help/pages/show-vizzy-your-product";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { helpMetadata } from "@/lib/help/metadata";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("show-vizzy-your-product");

/** Served only while PRODUCT_SCREENS_ENABLED and CAROUSELS_ENABLED are on. */
export default function Page() {
  if (!isShowProductOn()) notFound();
  return <ShowVizzyYourProductHelp />;
}
