"use client";

import { useEffect, useState } from "react";
import { LIST_MESSAGES, LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import { Banner, Button } from "../connect/ui";
import { Modal } from "../email/Modal";
import { decideCard, errorWords, loadCard, type AddCard } from "./listsApi";

/**
 * One of Vizzy's add cards (LISTS_VIZZY_ENABLED), opened on its list: straight after saving a list
 * Vizzy filled in, from the list's own "Vizzy suggested" line, or from Review (?add=). The list, the
 * stage, how many and where they are from. Add finds them again now and adds them; Dismiss adds
 * nobody; closing it decides nothing. Joining a list never adds consent, and no email goes to a list.
 */
export function AddCardSheet({ id, onClose, onAdded, onDismissed }: { id: string; onClose: () => void; onAdded: () => void; onDismissed?: () => void }) {
  const [card, setCard] = useState<AddCard | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    void loadCard(id).then((r) => (r.ok ? setCard(r.data.card) : setGone(true)));
  }, [id]);

  async function decide(action: "add" | "dismiss") {
    if (!card) return;
    setBusy(true);
    const r = await decideCard(card.id, action, card.rev);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: r.data?.error === "card_gone" ? LIST_REVIEW.gone : errorWords(r.data) });
    if (action === "add") {
      setMsg({ tone: "ok", text: LIST_REVIEW.added(r.data.added ?? 0, card.object) });
      onAdded();
    } else {
      onDismissed?.();
      onClose();
    }
    setCard(null);
  }

  return (
    <Modal open onClose={onClose} title={LIST_REVIEW.sectionAdd}>
      <div className="space-y-3 text-sm">
        {gone ? <Banner tone="info">{LIST_REVIEW.gone}</Banner> : null}
        {card ? (
          <>
            <p className="font-medium">{LIST_REVIEW.addTitle(card.count, card.object, card.list, card.stage)}</p>
            {card.from ? <p className="text-neutral-600 dark:text-neutral-400">{card.from}</p> : null}
            <p className="text-xs text-neutral-500">{LIST_MESSAGES.consent}</p>
            <p className="text-xs text-neutral-500">{LIST_REVIEW.later}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => void decide("dismiss")}>
                {LIST_WORDS.dismiss}
              </Button>
              <Button tone="primary" disabled={busy} onClick={() => void decide("add")}>
                {LIST_REVIEW.addButton(card.count, card.object)}
              </Button>
            </div>
          </>
        ) : !gone && !msg ? (
          <p className="text-neutral-500">{LIST_WORDS.loading}</p>
        ) : null}
        {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      </div>
    </Modal>
  );
}
