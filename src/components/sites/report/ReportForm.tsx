"use client";

import { useId, useState } from "react";
import { getRecaptchaToken } from "@/lib/security/recaptchaClient";

export interface ReportWords {
  reason: string;
  reasons: Array<{ value: string; label: string }>;
  details: string;
  hint: string;
  send: string;
  sent: string;
  failed: string;
  tooMany: string;
  unknown: string;
  gone: string;
}

/** The report form: a reason, what they saw (optional, up to 1,000 characters), and Send. */
export function ReportForm({ idea, endpoint, words }: { idea: string; endpoint: string; words: ReportWords }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [problem, setProblem] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!reason) return;
    setState("sending");
    setProblem(null);
    const recaptchaToken = await getRecaptchaToken("report").catch(() => undefined);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idea, reason, ...(details.trim() ? { details } : {}), ...(recaptchaToken ? { recaptchaToken } : {}) }),
    }).catch(() => null);
    if (res?.status === 201) {
      setState("sent");
      return;
    }
    setState("idle");
    setProblem(res?.status === 429 ? words.tooMany : res?.status === 404 ? words.unknown : res?.status === 410 ? words.gone : words.failed);
  }

  if (state === "sent") {
    return (
      <p role="status" className="rounded-md border border-neutral-300 p-4 text-sm">
        {words.sent}
      </p>
    );
  }

  return (
    <form onSubmit={send} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{words.reason}</legend>
        {words.reasons.map((r) => (
          <label key={r.value} className="flex items-center gap-2 text-sm">
            <input type="radio" name={`${id}-reason`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} required />
            {r.label}
          </label>
        ))}
      </fieldset>
      <div className="space-y-1">
        <label htmlFor={`${id}-details`} className="block text-sm font-medium">
          {words.details}
        </label>
        <textarea
          id={`${id}-details`}
          aria-describedby={`${id}-hint`}
          value={details}
          maxLength={1000}
          rows={5}
          onChange={(e) => setDetails(e.target.value)}
          className="w-full rounded-md border border-neutral-400 p-2 text-sm"
        />
        <p id={`${id}-hint`} className="text-xs text-neutral-600">
          {words.hint}
        </p>
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-red-700">
          {problem}
        </p>
      ) : null}
      <button type="submit" disabled={state === "sending" || !reason} className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {words.send}
      </button>
    </form>
  );
}
