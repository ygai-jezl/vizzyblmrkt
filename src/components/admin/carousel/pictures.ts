import type { Area } from "@/lib/carousel/types";
import type { ShowOptions } from "@/lib/productScreens/access";
import type { BrandAsset } from "@/lib/types/brandAsset";

/** One of the brand's pictures, as the editor lists it. Its file is at brandAssetFileUrl(id). */
export interface EditorPicture {
  id: string;
  title: string;
  kind: "screenshot" | "graphic";
  /** What it shows, in the brand's words. */
  shows?: string;
  madeUp?: boolean;
}

/** The brand's pictures, and what a carousel covers on them, wherever a slide's own are changed. */
export interface Shelf {
  /** Null when they couldn't be read. */
  pictures: readonly EditorPicture[] | null;
  /** How this brand can show Vizzy its product, when it may. */
  show: ShowOptions | null;
  covers: (picture: string) => Area[];
  /** There is room for another cover. */
  roomToCover: boolean;
  onCovers: (picture: string, change: (covers: readonly Area[]) => readonly Area[], typing?: string) => void;
  /** Somebody just added one to Brand. */
  onAdded: (picture: EditorPicture) => void;
  /** Brand now says whether its data is made up. */
  onMadeUp: (picture: string, madeUp: boolean) => void;
}

/** The page lists them on the server, so nothing here needs a browser. */
export const editorPicture = ({ id, title, category, shows, madeUp }: BrandAsset): EditorPicture => ({
  id,
  title,
  kind: category === "screenshot" ? "screenshot" : "graphic",
  ...(shows ? { shows } : {}),
  ...(madeUp ? { madeUp } : {}),
});
