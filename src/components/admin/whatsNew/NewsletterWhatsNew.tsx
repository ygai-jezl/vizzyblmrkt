"use client";

import { useEffect, useState } from "react";
import { api, type PublicConnection } from "@/components/admin/connect/api";
import { ideaErrorText } from "@/lib/ideas/words";
import type { Idea } from "@/lib/types/campaign";
import { whatsNewOf, type WhatsNewSettings } from "@/lib/types/whatsNew";
import { WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";
import { WhatsNewToggle } from "./WhatsNewToggle";

/**
 * What's new on the newsletter screens (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39, piece 2): the
 * same toggle as the product's Settings, for the product a newsletter takes What's new from. It
 * loads the brand's products itself and shows nothing while What's new is off, so a page needs no
 * flag passed down.
 *
 * - NewsletterWhatsNewPick (Create): which product a new newsletter takes its section from, kept on
 *   the plan as `whatsNewFrom`.
 * - LaunchWhatsNew (the journey's newsletter step, the launch's Settings): the launch's product, the
 *   one it was handed off to, or, for a Just a list launch, the one picked here.
 */

export interface WhatsNewProduct {
  id: string;
  name: string;
  setting: WhatsNewSettings | null;
}

export interface WhatsNewProducts {
  products: WhatsNewProduct[];
  canEdit: boolean;
}

/** The products What's new can come from, or null while it is off, loading or can't be read. */
export function useWhatsNewProducts(): WhatsNewProducts | null {
  const [loaded, setLoaded] = useState<WhatsNewProducts | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ connections?: PublicConnection[]; features?: { whatsNew?: boolean }; canEdit?: boolean }>("/api/admin/connections").then((r) => {
      if (!live || !r.ok || r.data.features?.whatsNew !== true) return;
      setLoaded({
        canEdit: r.data.canEdit === true,
        products: (r.data.connections ?? [])
          .filter((c) => c.kind === "custom" && c.status !== "revoked")
          .map((c) => ({ id: c.id, name: c.name, setting: whatsNewOf(c) })),
      });
    });
    return () => {
      live = false;
    };
  }, []);
  return loaded;
}

const SELECT = "rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700";

function ProductSelect({
  products,
  value,
  onChange,
  disabled,
  placeholder,
}: {
  products: WhatsNewProduct[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
  placeholder: string;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-neutral-600 dark:text-neutral-400">{W.fromProduct}</span>
      <select aria-label={W.fromProduct} className={SELECT} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{placeholder}</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The toggle for one product, remembering what it saved so a picker change shows the right state. */
function ProductToggle({ product, canEdit, onSaved }: { product: WhatsNewProduct; canEdit: boolean; onSaved: (s: WhatsNewSettings | null) => void }) {
  return <WhatsNewToggle key={product.id} connectionId={product.id} productName={product.name} setting={product.setting} canEdit={canEdit} shared onSaved={onSaved} />;
}

/**
 * Create: the product a new newsletter takes its What's new section from. Controlled: the caller
 * sends it as `whatsNewFrom`. `value` is undefined until chosen: with one product, that one is
 * picked for you, and None is still there to choose.
 */
export function NewsletterWhatsNewPick({ value, onChange }: { value: string | null | undefined; onChange: (id: string | null) => void }) {
  const loaded = useWhatsNewProducts();
  const [settings, setSettings] = useState<Record<string, WhatsNewSettings | null>>({});
  const only = loaded?.products.length === 1 ? loaded.products[0]!.id : null;
  useEffect(() => {
    if (only && value === undefined) onChange(only);
  }, [only, value, onChange]);
  if (!loaded || !loaded.products.length) return null;
  const product = loaded.products.find((p) => p.id === value);
  return (
    <div className="space-y-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <ProductSelect products={loaded.products} value={product?.id ?? null} onChange={onChange} disabled={false} placeholder={W.noProduct} />
      {product ? (
        <>
          <ProductToggle
            product={{ ...product, setting: product.id in settings ? settings[product.id]! : product.setting }}
            canEdit={loaded.canEdit}
            onSaved={(s) => setSettings((cur) => ({ ...cur, [product.id]: s }))}
          />
          <p className="text-xs text-neutral-500">{W.intoNewsletter}</p>
        </>
      ) : null}
    </div>
  );
}

/** Whether a launch may name the product its newsletter takes What's new from. */
export function canNameProduct(idea: Pick<Idea, "status" | "justAList"> | null | undefined): boolean {
  return idea?.status === "launched" || idea?.justAList === true;
}

/**
 * The journey's newsletter step and the launch's Settings: the launch's product and its toggle.
 * `framed` draws a box round it (Settings), so nothing is drawn while it has nothing to show.
 */
export function LaunchWhatsNew({ campaignId, idea, framed = false }: { campaignId: string; idea: Idea | null | undefined; framed?: boolean }) {
  const loaded = useWhatsNewProducts();
  const [named, setNamed] = useState<string | null>(idea?.productConnectionId ?? null);
  const [settings, setSettings] = useState<Record<string, WhatsNewSettings | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!loaded || !loaded.products.length) return null;
  const product = loaded.products.find((p) => p.id === named) ?? null;
  const canName = canNameProduct(idea);
  const canEdit = loaded.canEdit;

  async function name(id: string | null) {
    if (!id || id === named) return;
    setBusy(true);
    setError(null);
    const r = await api<{ error?: string; idea?: Idea }>(`/api/admin/campaigns/${campaignId}/idea`, { method: "PATCH", body: JSON.stringify({ productConnectionId: id }) });
    setBusy(false);
    if (!r.ok) return setError(ideaErrorText(r.data.error));
    setNamed(r.data.idea?.productConnectionId ?? id);
  }

  return (
    <div className={framed ? "space-y-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800" : "space-y-2"}>
      {canName && canEdit && (!product || loaded.products.length > 1) ? (
        <ProductSelect products={loaded.products} value={product?.id ?? null} onChange={(id) => void name(id)} disabled={busy} placeholder={W.pickProduct} />
      ) : null}
      {product ? (
        <ProductToggle
          product={{ ...product, setting: product.id in settings ? settings[product.id]! : product.setting }}
          canEdit={canEdit}
          onSaved={(s) => setSettings((cur) => ({ ...cur, [product.id]: s }))}
        />
      ) : named ? (
        <p className="text-xs text-neutral-500">{W.productGone}</p>
      ) : !canName ? (
        <p className="text-xs text-neutral-500">{W.handOffFirst}</p>
      ) : null}
      {error ? <p className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
