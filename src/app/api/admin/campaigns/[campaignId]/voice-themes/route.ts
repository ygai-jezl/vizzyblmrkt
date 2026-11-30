import { NextResponse } from "next/server";
import { voiceThemesAdmin } from "@/lib/audience/admin";
import { isOneViewEnabled } from "@/lib/audience/flags";
import { personHref } from "@/lib/audience/paths";
import { THEME_PEOPLE_MAX, themePeople } from "@/lib/voiceInsights/themeRecords";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const THEME_ID = /^th_[a-f0-9]{12}$/;

/**
 * Who is in one of a launch's voice chat themes (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032): each
 * person's name, when AI summed up their chat and a link to their page, newest first. Admins only,
 * as reading a chat is; off, the route doesn't exist. `limit` is at most 500.
 */
export async function GET(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const gate = await voiceThemesAdmin(req);
  if (!gate.ok) return gate.response;
  const { campaignId } = await params;
  const url = new URL(req.url);
  const themeId = url.searchParams.get("theme") ?? "";
  const limit = Number(url.searchParams.get("limit") ?? "8");
  if (!THEME_ID.test(themeId) || !Number.isInteger(limit) || limit < 1 || limit > THEME_PEOPLE_MAX) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  }
  const found = await themePeople(gate.ctx, campaignId, themeId, limit).catch(() => null);
  if (!found) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const links = isOneViewEnabled();
  return NextResponse.json(
    {
      count: found.count,
      people: found.people.map((p) => ({ name: p.name, at: p.at, href: links && p.personId ? personHref(p.personId) : null })),
    },
    { headers: noStore },
  );
}
