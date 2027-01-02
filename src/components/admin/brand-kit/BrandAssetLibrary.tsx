"use client";

import { useRef, useState } from "react";
import {
  LayoutGrid,
  LayoutList,
  MoreHorizontal,
  ImageOff,
  ImagePlus,
  Pencil,
  Trash2,
  Sparkles,
} from "lucide-react";
import type { BrandAsset, BrandAssetCategory } from "@/lib/types/brandAsset";
import { SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { brandAssetUrl } from "@/lib/content/brandKit";
import type { ShowOptions } from "@/lib/productScreens/access";
import { SHOW_WORDS } from "@/lib/productScreens/words";
import { Section } from "@/components/admin/connect/ui";
import { Modal } from "@/components/admin/email/Modal";
import { ShowVizzy } from "@/components/admin/screens/ShowVizzy";
import { ScreenshotFactsFields, Tick } from "./ScreenshotFacts";

type View = "grid" | "list";

/** Subtle checkerboard so transparent (PNG) assets read as transparent, not white/black. */
const CHECKER: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg,#00000010 25%,transparent 25%,transparent 75%,#00000010 75%,#00000010)," +
    "linear-gradient(45deg,#00000010 25%,transparent 25%,transparent 75%,#00000010 75%,#00000010)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0,8px 8px",
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} kB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  const s = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return iso.slice(0, 10);
}

/** Images may show a private screenshot, and somebody can always take that back, also in a brand that may no longer make carousels. */
const maybeInImages = (asset: BrandAsset) => Boolean(asset.private && asset.inImages);
const detailsLabel = (asset: BrandAsset, forCarousels: boolean) => (forCarousels || maybeInImages(asset) ? SCREENSHOT_WORDS.edit : "Rename");

const NOUN: Record<BrandAssetCategory, string> = { icon: "icon", graphic: "graphic", screenshot: "screenshot" };

/**
 * The Brand Kit → Icons / Graphics gallery. Tenant-global upload library (raster PNG/JPG/WebP),
 * grid/list views, rename + delete. Parameterised by `category` (icons + graphics share this
 * component and the `brand_assets` collection). Modelled on LogosGallery, minus the primary-logo
 * machinery. Anything uploaded here is fed to image generation as a visual reference (server-side).
 * With `forCarousels` (screenshots, for a brand that may make carousels) each one also says what it
 * shows and whether its data is made up. With `show` they are added from Show Vizzy your product, on top.
 */
export function BrandAssetLibrary({
  category,
  initialAssets,
  forCarousels = false,
  show = null,
}: {
  category: BrandAssetCategory;
  initialAssets: BrandAsset[];
  forCarousels?: boolean;
  show?: ShowOptions | null;
}) {
  const [rows, setRows] = useState<BrandAsset[]>(initialAssets);
  const [view, setView] = useState<View>("grid");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renameFor, setRenameFor] = useState<BrandAsset | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const noun = NOUN[category];

  const pick = () => inputRef.current?.click();

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 10);
    e.target.value = ""; // allow re-picking the same file after a failure
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("category", category);
        if (forCarousels) fd.append("private", "true"); // As this page says.
        const res = await fetch("/api/admin/brand-kit/assets/upload", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as { asset?: BrandAsset; message?: string };
        if (!res.ok || !data.asset) {
          setError(data.message ?? "Upload failed — try again.");
          break;
        }
        setRows((prev) => [data.asset as BrandAsset, ...prev]);
      }
    } catch {
      setError("Upload failed — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onChange(id: string, change: AssetChange) {
    setError(null);
    try {
      const res = await fetch(`/api/admin/brand-kit/assets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      if (!res.ok) throw new Error();
      setRows((prev) => prev.map((a) => (a.id === id ? { ...a, ...change } : a)));
      setRenameFor(null);
    } catch {
      setError(forCarousels || "inImages" in change ? SCREENSHOT_WORDS.notSaved : `Couldn't rename the ${noun} — try again.`);
    }
  }

  async function onDelete(asset: BrandAsset) {
    if (!window.confirm(`Delete "${asset.title}"? This can't be undone.`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/brand-kit/assets/${asset.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setRows((prev) => prev.filter((a) => a.id !== asset.id));
    } catch {
      setError(`Couldn't delete the ${noun} — try again.`);
    }
  }

  return (
    <div className="space-y-3">
      {show ? (
        <div className="pb-3">
          <Section title={SHOW_WORDS.title} description={SHOW_WORDS.why}>
            <ShowVizzy options={show} onKept={(asset) => setRows((prev) => [asset, ...prev])} />
          </Section>
        </div>
      ) : null}

      {/* Toolbar: view toggle + upload */}
      <div className="flex items-center justify-end gap-2">
        <div className="flex gap-1 rounded-md border border-neutral-300 p-0.5 dark:border-neutral-700">
          {(
            [
              ["grid", LayoutGrid, "Grid view"],
              ["list", LayoutList, "List view"],
            ] as const
          ).map(([v, Icon, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-label={label}
              aria-pressed={view === v}
              className={`rounded p-1.5 ${
                view === v
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                  : "text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-900"
              }`}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
        {show ? null : (
        <>
        <input
          ref={inputRef}
          type="file"
          accept={category === "screenshot" ? "image/png,image/jpeg" : "image/png,image/jpeg,image/webp"}
          multiple
          onChange={onPick}
          className="hidden"
        />
        <button
          type="button"
          disabled={busy}
          onClick={pick}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          <ImagePlus size={15} />
          {busy ? "Uploading…" : `Add ${noun}`}
        </button>
        </>
        )}
      </div>

      {error ? <p className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}

      {rows.length === 0 ? (
        <EmptyState noun={noun} forCarousels={forCarousels} onAdd={show ? null : pick} busy={busy} />
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {rows.map((asset) => (
            <AssetGridCard
              key={asset.id}
              asset={asset}
              forCarousels={forCarousels}
              menuOpen={openMenuId === asset.id}
              onToggleMenu={() => setOpenMenuId((cur) => (cur === asset.id ? null : asset.id))}
              onCloseMenu={() => setOpenMenuId(null)}
              onRename={() => setRenameFor(asset)}
              onDelete={() => onDelete(asset)}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-neutral-200 dark:border-neutral-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 text-neutral-500 dark:border-neutral-800">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Added</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((asset) => (
                <tr
                  key={asset.id}
                  className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50 dark:border-neutral-900 dark:hover:bg-neutral-900/50"
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      <AssetThumb asset={asset} className="h-8 w-8 shrink-0 rounded" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{asset.title}</span>
                        <AboutScreenshot asset={asset} forCarousels={forCarousels} onEdit={() => setRenameFor(asset)} />
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-neutral-500">Image</td>
                  <td className="px-3 py-2 tabular-nums text-neutral-500">
                    {formatRelative(asset.createdAt)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <AssetMenu
                      renameLabel={detailsLabel(asset, forCarousels)}
                      open={openMenuId === asset.id}
                      onToggle={() => setOpenMenuId((cur) => (cur === asset.id ? null : asset.id))}
                      onClose={() => setOpenMenuId(null)}
                      onRename={() => setRenameFor(asset)}
                      onDelete={() => onDelete(asset)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {renameFor ? (
        <RenameModal
          asset={renameFor}
          forCarousels={forCarousels}
          onClose={() => setRenameFor(null)}
          onSave={(change) => onChange(renameFor.id, change)}
        />
      ) : null}
    </div>
  );
}

/** What somebody changes of an asset: its name, and for a screenshot what a slide needs to know. */
type AssetChange = Partial<Pick<BrandAsset, "title" | "shows" | "madeUp" | "inImages">>;

/** What a screenshot says about itself, under its name. */
function AboutScreenshot({ asset, forCarousels, onEdit }: { asset: BrandAsset; forCarousels: boolean; onEdit: () => void }) {
  const quiet = "text-xs text-neutral-500 dark:text-neutral-400";
  const inImages = maybeInImages(asset) ? <span className={`block ${quiet}`}>{SCREENSHOT_WORDS.inImagesMark}</span> : null;
  if (!forCarousels) return inImages;
  return (
    <span className="block space-y-1">
      {asset.shows ? (
        <span className={`line-clamp-2 ${quiet}`}>{asset.shows}</span>
      ) : (
        <button type="button" onClick={onEdit} className="block text-xs font-medium text-purple-700 hover:underline dark:text-purple-300">
          {SCREENSHOT_WORDS.sayWhat}
        </button>
      )}
      {asset.madeUp ? (
        <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">{SCREENSHOT_WORDS.madeUpMark}</span>
      ) : null}
      {inImages}
      {asset.private ? null : <span className={`block ${quiet}`}>{SCREENSHOT_WORDS.openLink}</span>}
    </span>
  );
}

function AssetThumb({
  asset,
  className,
}: {
  asset: BrandAsset;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <div
      className={`grid place-items-center overflow-hidden bg-neutral-50 dark:bg-neutral-900 ${className ?? ""}`}
      style={CHECKER}
    >
      {broken ? (
        <ImageOff size={16} className="text-neutral-300 dark:text-neutral-600" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={brandAssetUrl(asset)}
          alt={asset.shows || asset.title}
          loading="lazy"
          onError={() => setBroken(true)}
          className="max-h-full max-w-full object-contain p-0.5"
        />
      )}
    </div>
  );
}

function AssetGridCard({
  asset,
  forCarousels,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onRename,
  onDelete,
}: {
  asset: BrandAsset;
  forCarousels: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="group relative overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div className="relative aspect-square">
        <AssetThumb asset={asset} className="h-full w-full" />
        <div className="absolute right-1.5 top-1.5">
          <AssetMenu
            renameLabel={detailsLabel(asset, forCarousels)}
            open={menuOpen}
            onToggle={onToggleMenu}
            onClose={onCloseMenu}
            onRename={onRename}
            onDelete={onDelete}
          />
        </div>
      </div>
      <div className="border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <p className="truncate text-sm font-medium">{asset.title}</p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Image • {formatBytes(asset.byteSize)}
        </p>
        <AboutScreenshot asset={asset} forCarousels={forCarousels} onEdit={onRename} />
      </div>
    </div>
  );
}

function AssetMenu({
  renameLabel,
  open,
  onToggle,
  onClose,
  onRename,
  onDelete,
}: {
  renameLabel: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-label="Asset actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded-md bg-white/90 p-1 text-neutral-600 shadow-sm ring-1 ring-neutral-200 hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-300 dark:ring-neutral-700"
      >
        <MoreHorizontal size={16} />
      </button>
      {open ? (
        <>
          {/* Click-away backdrop */}
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={onClose}
            className="fixed inset-0 z-10 cursor-default"
          />
          <div
            role="menu"
            className="absolute right-0 z-20 mt-1 w-36 overflow-hidden rounded-md border border-neutral-200 bg-white text-sm shadow-lg dark:border-neutral-800 dark:bg-neutral-950"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onRename();
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900"
            >
              <Pencil size={14} /> {renameLabel}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onDelete();
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function EmptyState({ noun, forCarousels, onAdd, busy }: { noun: string; forCarousels: boolean; /** Null where they are added further up. */ onAdd: (() => void) | null; busy: boolean }) {
  const screenshots = noun === "screenshot";
  return (
    <div className="grid place-items-center rounded-xl border border-dashed border-neutral-300 px-6 py-16 text-center dark:border-neutral-700">
      <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-purple-100 text-purple-600 dark:bg-purple-950/40 dark:text-purple-300">
        <Sparkles size={26} />
      </div>
      <p className="text-base font-semibold">Stay on brand, your way</p>
      <p className="mt-1 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
        {forCarousels
          ? SCREENSHOT_WORDS.empty
          : screenshots
          ? "Add screens of your product (PNG or JPG). Product noir images are built from them. Crop out customer names, emails and private numbers first."
          : `Add brand ${noun}s for consistency across your generated content. They're reused automatically as visual references when your brand images are created.`}
      </p>
      {onAdd ? (
        <button
          type="button"
          disabled={busy}
          onClick={onAdd}
          className="mt-5 rounded-md bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-60"
        >
          {busy ? "Uploading…" : `Add brand ${noun}s`}
        </button>
      ) : null}
    </div>
  );
}

function RenameModal({
  asset,
  forCarousels,
  onClose,
  onSave,
}: {
  asset: BrandAsset;
  forCarousels: boolean;
  onClose: () => void;
  onSave: (change: AssetChange) => void;
}) {
  const [value, setValue] = useState(asset.title);
  const [facts, setFacts] = useState({ shows: asset.shows ?? "", madeUp: asset.madeUp ?? false });
  const [inImages, setInImages] = useState(asset.inImages ?? false);
  const asksImages = asset.private && (forCarousels || maybeInImages(asset));
  return (
    <Modal open onClose={onClose} title={forCarousels || asksImages ? SCREENSHOT_WORDS.edit : "Rename asset"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            title: value.trim(),
            ...(forCarousels ? { shows: facts.shows.trim(), madeUp: facts.madeUp } : {}),
            // A brand that may no longer make carousels can only take the tick off.
            ...(asksImages && (forCarousels || !inImages) ? { inImages } : {}),
          });
        }}
        className="space-y-4"
      >
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value.slice(0, 200))}
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          placeholder="Asset name"
          aria-label={SCREENSHOT_WORDS.name}
        />
        {forCarousels ? <ScreenshotFactsFields value={facts} onChange={setFacts} /> : null}
        {asksImages ? <Tick label={SCREENSHOT_WORDS.inImages} hint={SCREENSHOT_WORDS.inImagesHint} checked={inImages} onChange={setInImages} /> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!value.trim()}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
