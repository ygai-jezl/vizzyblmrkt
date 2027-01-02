import type { BrandAsset } from "@/lib/types/brandAsset";
import { forBrand } from "@/lib/productScreens/forBrand";
import { KEEP_WORDS as W, SHOW_WORDS } from "@/lib/productScreens/words";

/** A picture somebody took and hasn't kept or binned. Nothing about it is in Brand yet. */
export interface Taken {
  key: string;
  /** The brand it was taken for, which is the only one it can go to. */
  brandId: string;
  /** Where the browser opens it. */
  src: string;
  /** The picture itself, when it's only in this browser. */
  file?: Blob;
  title: string;
  /** How many of its pixels across make one of the page's, when whoever took it knows. */
  density?: number;
  /** That is only what this screen has, and it may have been taken on another. */
  densityGuessed?: boolean;
  /** Something to know about it before it's kept. */
  note?: string;
  /** Lets go of it, once it's kept or binned, or says in words why it couldn't. */
  forget: () => Promise<string | null>;
}

export interface Facts {
  shows: string;
  madeUp: boolean;
}

/** What Brand takes for one picture. */
const MOST = 8_000_000;

/** Puts a picture in its brand, or says in words why it couldn't. */
export async function keepPicture({ brandId, src, file: here, title, density, densityGuessed }: Omit<Taken, "key" | "note" | "forget">, { shows, madeUp }: Facts): Promise<{ asset: BrandAsset } | { say: string }> {
  let picture = here;
  if (!picture) {
    const res = await fetch(src, { headers: forBrand(brandId) }).catch(() => null);
    // Only when it's known to be gone: a bad line is worth another try.
    if (!res?.ok) return { say: res?.status === 404 ? W.cantOpen : res?.status === 409 ? W.otherBrand : W.notKept };
    picture = await res.blob().catch(() => undefined);
    if (!picture) return { say: W.notKept };
  }
  const file = await smallEnough(picture);
  if (!file) return { say: W.cantOpen };
  const form = new FormData();
  form.append("file", new File([file], nameOf(title), { type: file.type }));
  for (const [name, value] of Object.entries({ category: "screenshot", private: "true", shows, madeUp: String(madeUp) })) form.append(name, value);
  if (density) form.append("density", String(density));
  if (density && !densityGuessed) form.append("densitySure", "true");
  const res = await fetch("/api/admin/brand-kit/assets/upload", { method: "POST", headers: forBrand(brandId), body: form }).catch(() => null);
  const out = (await res?.json().catch(() => null)) as { asset?: BrandAsset; message?: string } | null;
  return out?.asset ? { asset: out.asset } : { say: out?.message ?? W.notKept };
}

/** Brand names it after the last part of a path, so a page called "Orders / Today" has to lose the stroke. */
const nameOf = (title: string) => title.replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "Screen";

/** A picture of a busy screen full of photos can be over what Brand takes as a PNG, and never is as a JPEG. */
async function smallEnough(picture: Blob): Promise<Blob | null> {
  if (picture.size <= MOST) return picture;
  const bitmap = await createImageBitmap(picture).catch(() => null);
  if (!bitmap) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92));
}

/** Whether to close what holds pictures that are only in this tab. Asks first when there are any. */
export const mayDrop = (waiting: number): boolean => !waiting || window.confirm(SHOW_WORDS.leave(waiting));
