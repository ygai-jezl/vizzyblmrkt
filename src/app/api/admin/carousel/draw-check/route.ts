import { availableParallelism } from "node:os";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { openFont } from "@/lib/carousel/draw/fonts";
import { paintSlide } from "@/lib/carousel/draw/paint";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { googleFontTtf } from "@/lib/content/imageStyle/render/googleFonts";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isLoopsOperator } from "@/lib/loops/operators";
import { mb, measured } from "./measured";
import { CHECK_BRANDS, checkScreen, checkSlide, type CheckFonts } from "./slide";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Draws one slide on this server, to see that it can before anything is built on it. The slide as a
 * PNG, or with `facts=1` how long it took, the longest it held everyone else up, and its memory.
 * `brand=2` is a second made-up brand, whose fonts arrive after the first has drawn.
 *
 * It says things about the server, so it's only for the people who run this copy (the admins
 * LOOPS_OPERATOR_EMAILS names), not every brand's. It keeps nothing but the fonts it fetched, in the
 * cache that images use. The step that draws real slides takes this route out.
 */

const Query = z.object({ brand: z.enum(["1", "2"]).default("1"), facts: z.literal("1").optional() });

/** One at a time: a page reloaded while it draws shouldn't ask for the memory twice. */
let busy = false;

export async function GET(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isCarouselsEnabled()) return NextResponse.json({ error: "carousels_disabled" }, { status: 503 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin" || !isLoopsOperator(ctx)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const query = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "invalid_input", issues: query.error.issues }, { status: 400 });
  if (busy) return NextResponse.json({ error: "busy" }, { status: 429 });

  busy = true;
  try {
    const brand = CHECK_BRANDS[query.data.brand];
    const files = await Promise.all([googleFontTtf(brand.title, 700), googleFontTtf(brand.body, 400)]);
    const fonts = open(files);
    if (!fonts) return NextResponse.json({ error: "font_unavailable" }, { status: 502 });
    const screen = await checkScreen(fonts, brand.accent);
    // With the fonts opened afresh, so that reading their letters counts too.
    const drawn = await measured(async () => {
      const fresh = open(files)!;
      return paintSlide(checkSlide(brand, fresh, screen), fresh);
    });

    if (!query.data.facts) {
      return new NextResponse(new Uint8Array(drawn.value), { headers: { "content-type": "image/png", "cache-control": "no-store" } });
    }
    return NextResponse.json(
      {
        brand: brand.name,
        ...drawn.facts,
        picture: { kb: kb(drawn.value.byteLength), screenKb: kb(screen.byteLength) },
        server: {
          system: `${process.platform} ${process.arch}`,
          node: process.version,
          sharp: sharp.versions.sharp,
          libvips: sharp.versions.vips,
          cores: availableParallelism(),
          memoryLimitMb: mb(process.constrainedMemory()),
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    console.error("[carousel] the check slide failed:", err);
    return NextResponse.json({ error: "draw_failed", detail: err instanceof Error ? err.message.slice(0, 300) : null }, { status: 500 });
  } finally {
    busy = false;
  }
}

function open([titleFile, bodyFile]: (Buffer | null)[]): CheckFonts | null {
  const [title, body] = [titleFile, bodyFile].map((file) => file && openFont(file));
  return title && body ? { title, body } : null;
}

const kb = (bytes: number) => Math.round(bytes / 1024);
