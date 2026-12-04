"use client";

import { useState } from "react";
import { appendTenantParam } from "@/lib/http/tenantParam";
import { getRecaptchaToken } from "@/lib/security/recaptchaClient";
import { UPDATE_WORDS } from "@/lib/raise/updates/words";

/**
 * The form on a link only list's page (an updates list, RAISE_UPDATES_ENABLED): name, email and an
 * optional firm, posted to the launch's own sign-up route with reCAPTCHA as any launch is. The
 * answer says only whether to check email: never a count, a position or a referral link.
 */
export function PrivateListForm({ campaignId, firmQuestion, buttonColor }: { campaignId: string; firmQuestion: string | null; buttonColor: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [firm, setFirm] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "check" | "already" | "error">("idle");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const body: Record<string, unknown> = { email: email.trim() };
    if (name.trim()) body.firstName = name.trim().slice(0, 100);
    if (firmQuestion && firm.trim()) body.answers = [{ question_value: firmQuestion, answer_value: firm.trim().slice(0, 200) }];
    try {
      const token = await getRecaptchaToken("signup");
      if (token) body.recaptchaToken = token;
      const res = await fetch(appendTenantParam(`/api/waitlist/${encodeURIComponent(campaignId)}/signup`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { alreadyJoined?: boolean; needsVerification?: boolean };
      if (!res.ok) return setState("error");
      setState(data.alreadyJoined && !data.needsVerification ? "already" : "check");
    } catch {
      setState("error");
    }
  }

  if (state === "check") return <p className="rounded-xl border border-neutral-200 p-5 text-center text-sm dark:border-neutral-800">{UPDATE_WORDS.pageCheckEmail}</p>;
  if (state === "already") return <p className="rounded-xl border border-neutral-200 p-5 text-center text-sm dark:border-neutral-800">{UPDATE_WORDS.pageAlready}</p>;

  const field = "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100";
  return (
    <form onSubmit={onSubmit} className="space-y-3 text-left">
      <label className="block space-y-1 text-sm">
        <span>{UPDATE_WORDS.nameLabel}</span>
        <input id="pl-name" className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{UPDATE_WORDS.emailLabel}</span>
        <input id="pl-email" className={field} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={320} />
      </label>
      {firmQuestion ? (
        <label className="block space-y-1 text-sm">
          <span>{UPDATE_WORDS.firmLabel}</span>
          <input id="pl-firm" className={field} value={firm} onChange={(e) => setFirm(e.target.value)} autoComplete="organization" maxLength={200} />
        </label>
      ) : null}
      {state === "error" ? <p className="text-sm text-red-600">{UPDATE_WORDS.pageError}</p> : null}
      <button type="submit" disabled={state === "sending"} className="w-full rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" style={{ background: buttonColor }}>
        {UPDATE_WORDS.pageButton}
      </button>
    </form>
  );
}
