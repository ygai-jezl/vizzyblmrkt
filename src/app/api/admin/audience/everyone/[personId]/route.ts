import { NextResponse } from "next/server";
import { oneViewAdmin } from "@/lib/audience/admin";
import { isPersonId } from "@/lib/audience/paths";
import { loadWholePerson } from "@/lib/audience/wholePerson";
import { isFieldFiltersEnabled, isFieldsEnabled, isPersonFirmPanelEnabled } from "@/lib/audience/peopleFlags";
import { isVoiceInsightsEnabled } from "@/lib/voiceInsights/flags";
import { isConsentRecordEnabled } from "@/lib/consent/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One person, whole (AUDIENCE_ONE_VIEW_ENABLED): their launches, products and launch emails, and
 * with AUDIENCE_FIELDS_ENABLED their field values, fields from elsewhere and voice chats. AI's
 * summary of a voice chat (VOICE_INSIGHTS_ENABLED) goes to admins only, as the conversation does.
 * With CONSENT_RECORD_ENABLED, the consent record's card too (anyone on the team reads it). With
 * PERSON_FIRM_PANEL_ENABLED, their firm: its field values and the names of others there.
 */
export async function GET(req: Request, { params }: { params: Promise<{ personId: string }> }) {
  const gate = await oneViewAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  const insights = isVoiceInsightsEnabled() && gate.ctx.role === "admin";
  const person = isPersonId(personId) ? await loadWholePerson(gate.ctx, personId, undefined, { fields: isFieldsEnabled(), groups: isFieldFiltersEnabled(), insights, ...(isConsentRecordEnabled() ? { consent: true } : {}), ...(isPersonFirmPanelEnabled() ? { firm: true } : {}) }) : null;
  if (!person) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.json({ person }, { headers: { "cache-control": "no-store" } });
}
