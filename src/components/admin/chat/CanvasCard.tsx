"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowUpRight, LayoutTemplate, Workflow } from "lucide-react";
import { LookSample } from "@/components/admin/brand-kit/LookCard";
import type { PageLookKey } from "@/lib/looks/keys";
import type { PageTokens } from "@/lib/looks/tokens";
import { ASK_WORDS, CARD_WORDS } from "@/lib/sites/vizzy/words";
import { backFrom, canvasHref, looksHref } from "@/lib/sites/canvas";
import { SITE_CANVAS_WORDS } from "@/lib/sites/words";
import { useShell } from "../nav/ShellProvider";
import { planPick, setPickedLook, shownLook, usePickedLook } from "../sites/pickedLook";
import { choiceAsk, choiceButton, statLine, type CanvasCardData, type CardChoice, type CardLookPreview, type CardOutlineRow } from "./cardData";
import { prefillChat } from "./prefill";

/**
 * A draft an agent just saved on a canvas — shown under its chat message with
 * the headline numbers and an "Open canvas" link. Drafts only: nothing sends
 * until a human publishes from the canvas. A kind may word the note and the
 * link itself (an Email style suggestion: "Review and apply"). Each stat reads
 * as its value then its label ("3 emails"), its label first when it says so
 * ("version 2"), or its value alone with no label.
 *
 * A page plan (site_page, VIZZY_SITES_ENABLED) is a plain chat card whose buttons send chat words
 * (ADR-0022): the six blocks, three looks drawn small in the brand's colours, Write the draft
 * (sends "Write the draft for <idea> in the <look> look") and Change the plan (puts "Change the
 * plan: " in the box). A drafted page's card lists its blocks under the usual line, and with the
 * page canvas on (SITES_CANVAS_ENABLED) its button opens the canvas. With the canvas on, a plan
 * also has Open in canvas, comparing its looks at full size, and a look picked there is picked here.
 */
export function CanvasCard({ card }: { card: CanvasCardData }) {
  if (card.choice) return <PagePlanCard card={card} choice={card.choice} />;
  return (
    <div className="mt-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            {card.outline ? <LayoutTemplate size={16} /> : <Workflow size={16} />}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{card.title}</div>
            <div className="text-xs text-neutral-500">
              {statLine(card.subtitle, card.stats)}
              {card.warnings > 0 ? (
                <span className="text-amber-600 dark:text-amber-400">
                  {" "}
                  · {card.warnings} {card.warnings === 1 ? "thing" : "things"} to fix
                </span>
              ) : null}
            </div>
            <div className="text-xs text-neutral-400">{card.note ?? "Draft: nothing sends until you publish."}</div>
            {card.unchecked ? (
              <div role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                {card.unchecked}
              </div>
            ) : null}
          </div>
        </div>
        <OpenLink card={card} />
      </div>
      {card.outline ? <Outline rows={card.outline} /> : null}
    </div>
  );
}

function OpenLink({ card }: { card: CanvasCardData }) {
  const shell = useShell();
  const pathname = usePathname();
  const open = cardOpens(card, { canvas: shell?.sitesCanvas === true, pathname });
  if (!open) return null;
  return (
    <Link
      href={open.href}
      className="inline-flex items-center gap-1 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
      data-yge-card-open=""
    >
      {open.label} <ArrowUpRight size={14} />
    </Link>
  );
}

/**
 * Where a card's button goes, and what it says. With the page canvas on (SITES_CANVAS_ENABLED) a
 * drafted page's card opens its canvas, coming back to the page the chat was on; on that canvas
 * already, the card has no button, since the canvas shows the change. Otherwise the card's own link.
 */
export function cardOpens(card: Pick<CanvasCardData, "kind" | "id" | "url" | "cta" | "choice">, now: { canvas: boolean; pathname: string | null }): { href: string; label: string } | null {
  if (now.canvas && card.kind === "site_page" && !card.choice) {
    const href = canvasHref(card.id);
    if (now.pathname === href) return null;
    return { href: canvasHref(card.id, now.pathname), label: SITE_CANVAS_WORDS.open };
  }
  return { href: card.url, label: card.cta ?? "Open canvas" };
}

/** A plan's Open in canvas: the canvas comparing its looks, coming back to where the chat is. */
function LooksLink({ campaignId, looks }: { campaignId: string; looks: string[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const href = looksHref(campaignId, looks, backFrom(pathname, params?.get("from") ?? null));
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
      data-yge-plan-canvas=""
    >
      {SITE_CANVAS_WORDS.openLooks} <ArrowUpRight size={14} />
    </Link>
  );
}

/** Each block's name and what it says; a hidden block is greyed. */
function Outline({ rows }: { rows: CardOutlineRow[] }) {
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-neutral-100 pt-3 text-xs dark:border-neutral-800">
      {rows.map((row) => (
        <div key={row.name} className={`contents ${row.shown ? "" : "text-neutral-400 dark:text-neutral-500"}`}>
          <dt className="font-medium">{row.name}</dt>
          <dd className={row.shown ? "text-neutral-600 dark:text-neutral-300" : ""}>{row.says}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The few tokens a look's small drawing needs, made whole for LookSample (no uploaded fonts or logo). */
function tokensOf(key: string, p: CardLookPreview): PageTokens {
  return { key: key as PageLookKey, ...p, fontFaces: [], logoUrl: null };
}

/** A page plan: what each block will say, the looks to pick from, and the two buttons. Nothing is written until Write is pressed. */
function PagePlanCard({ card, choice }: { card: CanvasCardData; choice: CardChoice }) {
  const shell = useShell();
  const canvas = shell?.sitesCanvas === true;
  // Each card's own radio group: two plans for one idea in a chat never uncheck each other's look.
  const group = `page-plan-look-${useId()}`;
  const [own, setOwn] = useState(choice.looks[0]!.key);
  // With the canvas on, the pick is the plan's, shared with the canvas comparing its looks, which
  // shows the same look by the same rule.
  const keys = choice.looks.map((l) => l.key);
  const plan = planPick(card.id, keys);
  const shared = usePickedLook(plan);
  const picked = canvas ? (shownLook(keys, shared) ?? own) : own;
  const setPicked = (key: string) => {
    if (canvas) setPickedLook(plan, key);
    else setOwn(key);
  };
  // Pressed, then Vizzy's turn running (waiting or still streaming its words): the card waits. When
  // the turn ends it opens again, so a refusal (too many asks, a write that failed) never leaves it
  // stuck on Asked Vizzy, and it never opens while a write is still on its way.
  const [phase, setPhase] = useState<"idle" | "sent" | "running">("idle");
  const busy = (shell?.chat.isLoading ?? false) || (shell?.chat.isStreaming ?? false);
  useEffect(() => {
    if (phase === "sent" && busy) setPhase("running");
    if (phase === "running" && !busy) setPhase("idle");
  }, [phase, busy]);
  const asked = phase !== "idle";
  const write = () => {
    const words = choiceAsk(choice, picked);
    if (!shell || !words) return;
    setPhase("sent");
    shell.ask(words);
  };
  return (
    <div className="mt-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
          <LayoutTemplate size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{card.title}</div>
          {choice.note ? <div className="text-xs text-neutral-500">{CARD_WORDS.note(choice.note)}</div> : null}
        </div>
      </div>
      {card.outline ? <Outline rows={card.outline} /> : null}
      <fieldset className="mt-3 border-t border-neutral-100 pt-3 dark:border-neutral-800" disabled={asked}>
        <legend className="text-xs font-semibold">{CARD_WORDS.pickLook}</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {choice.looks.map((look) => {
            const chosen = look.key === picked;
            return (
              <label
                key={look.key}
                className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-1.5 focus-within:ring-2 focus-within:ring-blue-600 ${chosen ? "border-blue-600 ring-1 ring-blue-600" : "border-neutral-200 dark:border-neutral-800"}`}
              >
                <input type="radio" name={group} value={look.key} checked={chosen} onChange={() => setPicked(look.key)} className="sr-only" />
                {look.preview ? <LookSample choice={{ key: look.key as PageLookKey, preview: tokensOf(look.key, look.preview) }} /> : null}
                <span className="text-xs font-medium">{look.label}</span>
                {look.reason ? <span className="text-[11px] text-neutral-500">{look.reason}</span> : null}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-neutral-500">{CARD_WORDS.readable}</p>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {shell ? (
          <>
            <button
              type="button"
              onClick={write}
              disabled={asked || busy}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              {asked ? CARD_WORDS.asked : choiceButton(choice)}
            </button>
            <button
              type="button"
              onClick={() => prefillChat(ASK_WORDS.changePlan)}
              disabled={asked}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {CARD_WORDS.changePlan}
            </button>
            {canvas ? <LooksLink campaignId={card.id} looks={keys} /> : null}
          </>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-neutral-400">{card.note ?? CARD_WORDS.cost}</p>
    </div>
  );
}
