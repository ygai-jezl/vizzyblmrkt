"use client";

import { useEffect, useState } from "react";
import { brandAssetFileUrl } from "@/lib/content/brandKit";

export interface Size {
  width: number;
  height: number;
}

/** A picture's size, the right way up. Null when the browser can't open it. */
export async function sizeOf(src: string): Promise<Size | null> {
  const img = new Image();
  img.src = src;
  await img.decode().catch(() => undefined);
  return img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null;
}

/** The size of one of the brand's pictures. Undefined while it loads. */
export function usePictureSize(id: string): Size | null | undefined {
  const [found, setFound] = useState<{ id: string; size: Size | null }>();
  useEffect(() => {
    let here = true;
    void sizeOf(brandAssetFileUrl(id)).then((size) => here && setFound({ id, size }));
    return () => {
      here = false;
    };
  }, [id]);
  return found?.id === id ? found.size : undefined;
}
