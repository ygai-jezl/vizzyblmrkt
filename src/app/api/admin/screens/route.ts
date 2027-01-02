import { NextResponse } from "next/server";
import { z } from "zod";
import { triggerScreensJob } from "@/lib/knowledge/runJob";
import { validateIngestUrl } from "@/lib/knowledge/url";
import { canOpenLinks } from "@/lib/productScreens/access";
import { screensGate } from "@/lib/productScreens/gate";
import { askForScreen, forgetWaitingScreen, listWaitingScreens, MAX_WAITING } from "@/lib/tenant/waitingScreens";
import { isRateLimited } from "@/lib/tenant/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AskSchema = z.object({ url: z.string().trim().min(1).max(2048) });

/** The pages a brand gave a link to, with the pictures that wait to be kept or binned. */
export async function GET(req: Request) {
  const gate = await screensGate(req);
  if ("no" in gate) return gate.no;
  if (!canOpenLinks()) return NextResponse.json({ screens: [] });
  return NextResponse.json({ screens: await listWaitingScreens(gate.ctx.tenantId) });
}

/**
 * Takes a picture of one public page, at a computer's size and a phone's: `{ url }`. The knowledge
 * worker opens it, and refuses anything that isn't public and https, wherever the link leads. It
 * answers within about a minute, and GET has the pictures then.
 */
export async function POST(req: Request) {
  const gate = await screensGate(req);
  if ("no" in gate) return gate.no;
  const { tenantId } = gate.ctx;
  const no = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (!canOpenLinks()) return no("links_not_set_up", 503);
  const sent = AskSchema.safeParse(await req.json().catch(() => null));
  // "stillpoint.example/prices", as people write it.
  const page = sent.success ? validateIngestUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(sent.data.url) ? sent.data.url : `https://${sent.data.url}`, "website") : null;
  // One with a name and a password in it isn't a page anyone can open, and they would be kept with it.
  if (!page?.ok || new URL(page.url).username || new URL(page.url).password) return no("bad_link", 400);
  if ((await listWaitingScreens(tenantId)).length >= MAX_WAITING) return no("too_many_waiting", 409);
  if (await isRateLimited(tenantId, { prefix: "product_screens", burstLimit: 4, hourlyLimit: 30 })) return no("rate_limited", 429);

  let id: string | undefined;
  try {
    const asked = await askForScreen(tenantId, page.url);
    id = asked.id;
    await triggerScreensJob({ url: page.url, putAt: asked.putAt });
  } catch (err) {
    console.error("[screens] a page's pictures couldn't be asked for:", err instanceof Error ? err.message : err);
    if (id) await forgetWaitingScreen(tenantId, id).catch(() => {});
    return no("not_started", 502);
  }
  return NextResponse.json({ id, url: page.url });
}
