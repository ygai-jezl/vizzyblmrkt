import type { LeftToDo } from "@/lib/carousel/checks";
import type { Carousel } from "@/lib/carousel/types";
import { EDITOR_WORDS, FILE_WORDS as W, saysLeft } from "@/lib/carousel/words";
import { imageAssetProxyUrl } from "@/lib/content/brandKit";

/** A carousel's files, by their names in the workspace. */
export interface Files {
  pdf: string;
  slides: string[];
}
export type Made = { files: Files } | { say: string; /** What somebody else saved meanwhile, when that's why. */ theirs?: Carousel | null };

const SAYS: Record<string, string> = { busy: W.busy, font_too_detailed: EDITOR_WORDS.font, no_slides: W.noSlides, changed: EDITOR_WORDS.changed };

/** Has the files of a saved version made, or says in words why it can't be done. */
export async function makeFiles(url: string, version: number): Promise<Made> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version }) }).catch(() => null);
  const out = (await res?.json().catch(() => null)) as { pdf?: string; slides?: string[] | number[]; error?: string; carousel?: Carousel | null } | null;
  if (res?.ok && out?.pdf) return { files: { pdf: out.pdf, slides: out.slides as string[] } };
  if (out?.error === "pictures_gone") return { say: W.picturesGone(out.slides as number[]) };
  if (out?.error === "unfinished") return { say: saysLeft(out as unknown as LeftToDo) };
  return { say: SAYS[out?.error ?? ""] ?? W.failed, ...(out?.error === "changed" ? { theirs: out.carousel ?? null } : {}) };
}

/** A name every computer takes, in any language. */
export const fileName = (title: string) =>
  title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 80)
    .trim() || "carousel";

async function read(workspaceId: string, filename: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(imageAssetProxyUrl({ workspaceId, filename }));
  if (!res.ok) throw new Error(`The file didn't come: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export const pdfOf = async (workspaceId: string, { pdf }: Files): Promise<Blob> => new Blob([await read(workspaceId, pdf)], { type: "application/pdf" });

/** Every slide as a picture, numbered, in one .zip file. */
export async function picturesOf(workspaceId: string, { slides }: Files): Promise<Blob> {
  const [{ zipSync }, ...pictures] = await Promise.all([import("fflate"), ...slides.map((name) => read(workspaceId, name))]);
  const named = pictures.map((bytes, i) => [`${String(i + 1).padStart(2, "0")}${/\.\w+$/.exec(slides[i]!)?.[0] ?? ""}`, bytes] as const);
  // A picture doesn't get any smaller, so they are only put together.
  return new Blob([new Uint8Array(zipSync(Object.fromEntries(named), { level: 0 }))], { type: "application/zip" });
}

/** Hands a file to the browser to save. */
export function saveAs(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  // Not at once: some browsers still read it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
