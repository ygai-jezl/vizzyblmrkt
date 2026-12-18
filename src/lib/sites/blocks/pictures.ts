import type { Picture } from "./schema";

/**
 * A page picture as a page draws it: its address on YouGrow's public picture route and its pixel
 * size, so the browser keeps its place before it loads. Looked up on the server from the ids a draft
 * holds, in the page's own brand only. Nothing here reads the server, so the editor imports it.
 */
export interface PagePicture {
  src: string;
  width: number;
  height: number;
  /** What it weighs, in bytes, for the page weight check. */
  byteSize: number;
}

/** The pictures a page can draw, by id. An id that isn't here isn't drawn. */
export type PagePictures = Record<string, PagePicture>;

/** A picture ready to draw: where it is, its size and its description, or null when the page can't draw it. */
export interface ShownPicture extends PagePicture {
  alt: string;
}

/** The picture a block holds, as the page draws it, or null when it has none or the brand no longer has it. */
export function shownPicture(picture: Picture | null | undefined, pictures: PagePictures | undefined): ShownPicture | null {
  if (!picture) return null;
  const found = pictures?.[picture.id];
  return found ? { ...found, alt: picture.description } : null;
}

/** One of the brand's page pictures, as the picture picker lists it. */
export interface PagePictureChoice extends PagePicture {
  id: string;
  title: string;
  createdAt: string;
}

/** The most a page's pictures may weigh together, in bytes, before the checks advise. Change it here. */
export const PAGE_PICTURES_BUDGET = 1_000_000;

/** The most a page picture may be: what an upload or a copy from Images is held to. */
export const PAGE_PICTURE_LIMITS = { bytes: 4 * 1024 * 1024, width: 4096, height: 4096, count: 20 } as const;
