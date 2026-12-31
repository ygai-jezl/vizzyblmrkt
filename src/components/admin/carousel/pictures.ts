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

/** The page lists them on the server, so nothing here needs a browser. */
export const editorPicture = ({ id, title, category, shows, madeUp }: BrandAsset): EditorPicture => ({
  id,
  title,
  kind: category === "screenshot" ? "screenshot" : "graphic",
  ...(shows ? { shows } : {}),
  ...(madeUp ? { madeUp } : {}),
});
