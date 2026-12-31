import { cleanEdges, cutsThrough, greysWidth, type Greys } from "@/lib/carousel/edges";
import type { Side, Size } from "@/lib/carousel/boxes";
import type { Area } from "@/lib/carousel/types";

/** A picture's greys, read once in the browser, to clean the edges of a crop. The last few are remembered. */
const read = new Map<string, Promise<Greys | null>>();

async function greysOf(src: string, size: Size): Promise<Greys | null> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const width = greysWidth(size);
  const canvas = Object.assign(document.createElement("canvas"), { width, height: Math.max(1, Math.round((size.height * width) / size.width)) });
  const paper = canvas.getContext("2d", { willReadFrequently: true });
  if (!paper) return null;
  paper.fillStyle = "#fff";
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.drawImage(img, 0, 0, canvas.width, canvas.height);
  return toGreys(paper.getImageData(0, 0, canvas.width, canvas.height));
}

export function toGreys({ data, width, height }: Pick<ImageData, "data" | "width" | "height">): Greys {
  const greys = new Uint8Array(width * height);
  for (let i = 0; i < greys.length; i++) greys[i] = (data[4 * i]! * 77 + data[4 * i + 1]! * 150 + data[4 * i + 2]! * 29) >> 8;
  return { data: greys, width, height };
}

function greysFor(src: string, size: Size): Promise<Greys | null> {
  const known = read.get(src);
  if (known) return known;
  if (read.size >= 3) read.delete(read.keys().next().value!);
  const greys = greysOf(src, size).catch(() => null);
  read.set(src, greys);
  return greys;
}

/** The box with those sides moved to the nearest gap. The box itself when the picture can't be read. */
export async function cleaned(src: string, size: Size, area: Area, sides: readonly Side[]): Promise<Area> {
  const greys = await greysFor(src, size);
  return greys ? cleanEdges(area, greys, size, sides) : area;
}

/** Whether one of those sides cuts through something it could miss. */
export async function runsThrough(src: string, size: Size, area: Area, sides: readonly Side[]): Promise<boolean> {
  const greys = await greysFor(src, size);
  return greys !== null && cutsThrough(area, greys, size, sides);
}
