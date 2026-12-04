import { compileJourneyEmail } from "@/lib/agents/compiler";
import { escapeHtml } from "@/lib/email/emailRender";
import type { ResolvedEmailStyle } from "@/lib/email/emailStyle";
import type { FooterMergeValues } from "@/lib/email/mergeVars";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { changeWords, emailLabel } from "./numberText";
import { UPDATE_SECTIONS, type RaiseUpdate } from "./types";
import { UPDATE_WORDS } from "./words";

/**
 * An update as an email: the opening, the numbers (each with its change since the last update sent
 * and where it came from, with its date), then the three lists, in the brand's Email style, with the
 * footer every email carries (who sent it, Unsubscribe and the privacy policy). Everything a person
 * wrote is escaped, braces too, so no text can become a merge token. Pure.
 */

const SECTION_TITLE = { wins: UPDATE_WORDS.wins, hard: UPDATE_WORDS.hard, help: UPDATE_WORDS.help } as const;

/** Escaped, with {{ turned into entities so a person's text is never filled in as a token. */
const safe = (s: string) => escapeHtml(s).replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");

/** The body's HTML: no footer, which compileJourneyEmail appends. */
export function updateBodyHtml(u: Pick<RaiseUpdate, "intro" | "numbers" | "wins" | "hard" | "help">, brand: string, now: Date = new Date()): string {
  const parts: string[] = [];
  for (const para of u.intro.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) parts.push(`<p>${safe(para).replace(/\n/g, "<br>")}</p>`);
  if (u.numbers.length) {
    parts.push(`<h3 style="font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280;margin:22px 0 6px">${safe(UPDATE_WORDS.emailNumbers)}</h3>`);
    const rows = u.numbers.map((n) => {
      const b = n.block;
      const change = changeWords(n);
      const name = b.periodWords ? `${b.name}, ${b.periodWords}` : b.name;
      return (
        `<tr><td style="padding:10px 0;border-bottom:1px solid #e5e7eb">` +
        `<div style="font-size:22px;font-weight:700;line-height:1.2">${safe(b.display || "none")}</div>` +
        `<div style="font-size:14px;font-weight:600">${safe(name)}</div>` +
        (change ? `<div style="font-size:13px;color:#4b5563">${safe(change)}</div>` : "") +
        `<div style="font-size:12px;color:#6b7280">${safe(emailLabel(b, brand, now))}</div>` +
        `</td></tr>`
      );
    });
    parts.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 8px">${rows.join("")}</table>`);
  }
  for (const k of UPDATE_SECTIONS) {
    if (!u[k].length) continue;
    parts.push(`<h3 style="font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280;margin:22px 0 6px">${safe(SECTION_TITLE[k])}</h3>`);
    parts.push(`<ul style="margin:0;padding-left:20px">${u[k].map((l) => `<li style="margin:0 0 6px">${safe(l)}</li>`).join("")}</ul>`);
  }
  parts.push(`<p style="color:#6b7280;font-size:12px;margin-top:24px">${safe(UPDATE_WORDS.emailWhy(brand))}</p>`);
  return parts.join("\n");
}

export interface RenderUpdateInput {
  update: Pick<RaiseUpdate, "title" | "intro" | "numbers" | "wins" | "hard" | "help">;
  brand: string;
  campaign: Campaign;
  footer: FooterMergeValues;
  style?: ResolvedEmailStyle | null;
  /** The person it goes to; a test or the kept copy has none. */
  signup?: Signup | null;
  now?: Date;
}

/** The email for one person, or for a test or the kept copy. */
export function renderUpdateEmail(input: RenderUpdateInput): { subject: string; html: string; text: string } {
  const signup = input.signup ?? ({ id: "update", tenantId: input.campaign.tenantId, campaignId: input.campaign.id, firstName: null, email: null } as unknown as Signup);
  const body = updateBodyHtml(input.update, input.brand, input.now);
  const preheader = (input.update.intro || input.update.title).replace(/\s+/g, " ").trim().slice(0, 150);
  const compiled = compileJourneyEmail({ subject: "", body, heroImageUrl: null }, { signup, campaign: input.campaign, footer: input.footer }, input.style ?? null, preheader);
  return {
    // Plain text; CR and LF taken out so no value can add a header.
    subject: input.update.title.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim(),
    html: compiled.html,
    text: compiled.text ?? "",
  };
}
