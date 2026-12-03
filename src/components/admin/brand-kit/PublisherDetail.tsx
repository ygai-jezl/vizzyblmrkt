"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/admin/connect/api";
import { Badge, Banner, Button, Field, Section, inputClass } from "@/components/admin/connect/ui";
import { BRAND_KIT_PUBLISHERS_TAB } from "@/lib/content/brandKit";
import { PUBLISHER_LIMITS } from "@/lib/types/publisher";
import type { PublisherDetail as Detail } from "@/lib/publishers/view";
import { namesLine, NONE_READ_YET, NOT_SORTED, publisherErrorText, unsortableText } from "@/lib/publishers/words";
import { monthLine, shortDay } from "./PublishersPage";

/**
 * Brand › Who we watch › one publisher: its status and feed, this month's posts and the subjects
 * they were on, its latest posts (each title linked to the post, with the subjects it is about),
 * and its settings: rename, change the address (its feed is found again), check now, pause or
 * resume, stop watching. Members read; admins change it. With publisher reads
 * (PUBLISHER_ARTICLES_ENABLED), What they wrote: the articles read, newest first, each with the
 * question it answers, its main points in our words, its figures and where each comes from, and
 * who it names.
 */

const FEED_KIND: Record<Detail["feedKind"], string> = { feed: "Feed", news_sitemap: "News sitemap" };

export function PublisherDetail({ initial, canEdit }: { initial: Detail; canEdit: boolean }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [address, setAddress] = useState(initial.address);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const base = `/api/admin/brand-kit/publishers/${p.id}`;

  async function send(key: string, init: RequestInit) {
    setBusy(key);
    setError(null);
    const r = await api<{ publisher?: Detail }>(base, init);
    setBusy(null);
    if (!r.ok || !r.data.publisher) return setError(publisherErrorText(r.data));
    setP(r.data.publisher);
    setName(r.data.publisher.name);
    setAddress(r.data.publisher.address);
  }
  const patch = (key: string, body: unknown) => send(key, { method: "PATCH", body: JSON.stringify(body) });
  const act = (key: string, action: "check" | "retry") => send(key, { method: "POST", body: JSON.stringify({ action }) });

  async function stop() {
    setBusy("stop");
    const r = await api(base, { method: "DELETE" });
    setBusy(null);
    if (!r.ok) return setError(publisherErrorText(r.data));
    router.push(BRAND_KIT_PUBLISHERS_TAB);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold">{p.name}</h1>
          <a href={p.address} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-sm text-neutral-500 underline decoration-neutral-300 hover:decoration-neutral-600">
            {p.address}
          </a>
        </div>
        <span className="flex items-center gap-1.5">
          {p.learning ? <Badge tone="amber">{p.learning}</Badge> : null}
          <Badge tone={p.status === "watching" ? "green" : p.status === "needs_you" ? "red" : p.status === "paused" ? "neutral" : "amber"}>{p.statusText}</Badge>
        </span>
      </div>
      {error ? <Banner tone="err">{error}</Banner> : null}
      {p.problem === "check_failed" && p.status !== "needs_you" && p.problemText ? <Banner tone="info">{p.problemText}</Banner> : null}
      {p.status === "needs_you" && p.problemText ? (
        <div className="flex flex-wrap items-center gap-2">
          <Banner tone="err">{p.problemText}</Banner>
          {canEdit ? (
            <Button disabled={busy !== null} onClick={() => void act("retry", "retry")}>
              {busy === "retry" ? "Trying…" : "Try again"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Section title="This month">
        <p className="text-sm">{monthLine({ ...p, readThisMonth: p.articles?.read })}</p>
        {p.articles?.read ? <p className="text-xs text-neutral-600 dark:text-neutral-300">{namesLine(p.articles.namesYou, p.articles.competitors)}</p> : null}
        {unsortableText(p.unsortable) ? <p className="text-xs text-neutral-500">{unsortableText(p.unsortable)}</p> : null}
        {p.topSubjects.length ? (
          <ul className="space-y-0.5 text-sm text-neutral-600 dark:text-neutral-300">
            {p.topSubjects.map((s) => (
              <li key={s.id}>
                {s.name} <span className="text-neutral-500">· {s.posts}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-neutral-500">None of this month&apos;s posts are on your subjects yet.</p>
        )}
        <p className="text-xs text-neutral-500">
          {p.feedUrl ? (
            <>
              {FEED_KIND[p.feedKind]}:{" "}
              <a href={p.feedUrl} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline decoration-neutral-300 hover:decoration-neutral-600">
                {p.feedUrl}
              </a>
              {p.readThroughGoogle ? ` · ${p.readThroughGoogle}` : ""}
            </>
          ) : (
            "No feed yet."
          )}
          {p.lastCheckAt ? ` · Last checked ${shortDay(p.lastCheckAt)}` : ""}
          {p.nextCheckAt ? ` · Next check ${shortDay(p.nextCheckAt)}` : ""}
        </p>
      </Section>

      <Section title="Latest posts" description="The newest posts we counted, with the subjects on your brand map each one is about.">
        {p.latest.length ? (
          <ul className="space-y-2">
            {p.latest.map((x) => (
              <li key={x.hash} className="text-sm">
                <a href={x.url} target="_blank" rel="noopener noreferrer nofollow" className="font-medium underline decoration-neutral-300 hover:decoration-neutral-600">
                  {x.title}
                </a>
                <span className="text-xs text-neutral-500"> · {shortDay(`${x.day}T12:00:00Z`)}</span>
                {x.subjects === null ? (
                  <p className="text-xs text-neutral-500">{NOT_SORTED}</p>
                ) : x.subjects.length ? (
                  <p className="text-xs text-neutral-500">On: {x.subjects.join(", ")}</p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">No posts counted yet.</p>
        )}
      </Section>

      {p.wrote ? (
        <Section title="What they wrote" description="The articles we read in full, newest first: what each answers, its main points in our words, its figures and who it names. We keep these, never the article's text.">
          {p.wrote.length ? (
            <ul className="space-y-4">
              {p.wrote.map((a) => (
                <li key={a.id} className="space-y-1 text-sm">
                  <p>
                    <a href={a.url} target="_blank" rel="noopener noreferrer nofollow" className="font-medium underline decoration-neutral-300 hover:decoration-neutral-600">
                      {a.title || a.url}
                    </a>
                    <span className="text-xs text-neutral-500"> · {shortDay(`${a.day}T12:00:00Z`)}</span>
                  </p>
                  {a.question ? <p className="text-neutral-700 dark:text-neutral-300">Answers: {a.question}</p> : null}
                  {a.points.length ? (
                    <ul className="list-disc space-y-0.5 pl-5 text-neutral-600 dark:text-neutral-300">
                      {a.points.map((pt) => (
                        <li key={pt}>{pt}</li>
                      ))}
                    </ul>
                  ) : null}
                  {a.figures.length ? (
                    <ul className="space-y-0.5 text-xs text-neutral-600 dark:text-neutral-300">
                      {a.figures.map((f, i) => (
                        <li key={`${f.figure}-${i}`}>
                          <strong>{f.figure}</strong> {f.about} <span className="text-neutral-500">· {f.from}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {a.namesYou || a.names.length ? (
                    <p className="text-xs text-neutral-500">Names: {[...(a.namesYou ? ["you"] : []), ...a.names].join(", ")}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">{NONE_READ_YET}</p>
          )}
        </Section>
      ) : null}

      {canEdit ? (
        <div className="space-y-4">
          <Section title="Name">
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void patch("name", { name });
              }}
            >
              <div className="min-w-0 flex-1">
                <Field label="Name">
                  <input className={inputClass} value={name} maxLength={PUBLISHER_LIMITS.MAX_NAME} onChange={(e) => setName(e.target.value)} />
                </Field>
              </div>
              <Button type="submit" disabled={busy !== null || !name.trim() || name.trim() === p.name}>
                Rename
              </Button>
            </form>
          </Section>
          <Section title="Change the address" description="A site, a section of it, or its feed. We find its feed again; posts already counted stay counted.">
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void patch("address", { address });
              }}
            >
              <div className="min-w-0 flex-1">
                <Field label="Address">
                  <input className={inputClass} value={address} inputMode="url" maxLength={PUBLISHER_LIMITS.MAX_ADDRESS} onChange={(e) => setAddress(e.target.value)} />
                </Field>
              </div>
              <Button type="submit" disabled={busy !== null || !address.trim() || address.trim() === p.address}>
                {busy === "address" ? "Finding its feed…" : "Change the address"}
              </Button>
            </form>
          </Section>
          <Section title="Checks">
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy !== null || p.status !== "watching"} onClick={() => void act("check", "check")}>
                {busy === "check" ? "Checking…" : "Check now"}
              </Button>
              {p.status === "paused" ? (
                <Button disabled={busy !== null} onClick={() => void patch("pause", { paused: false })}>
                  Resume
                </Button>
              ) : (
                <Button disabled={busy !== null || p.status === "needs_you"} onClick={() => void patch("pause", { paused: true })}>
                  Pause
                </Button>
              )}
            </div>
            <p className="text-xs text-neutral-500">We read its feed once a day. Check now reads it again straight away; you can do it three times an hour.</p>
          </Section>
          <Section title="Stop watching" description="It goes from your list, and its posts are no longer counted.">
            {confirmStop ? (
              <div className="flex flex-wrap gap-2">
                <Button tone="danger" disabled={busy !== null} onClick={() => void stop()}>
                  Yes, stop watching {p.name}
                </Button>
                <Button onClick={() => setConfirmStop(false)}>Keep watching</Button>
              </div>
            ) : (
              <Button tone="danger" onClick={() => setConfirmStop(true)}>
                Stop watching
              </Button>
            )}
          </Section>
        </div>
      ) : null}
    </div>
  );
}
