"use client";

import { createContext, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { NO_TOAST, opensElsewhere, toastClock, toastReducer, type ShownToast, type ToastClock, type ToastInput } from "./clock";

export type { ToastInput, ToastLink } from "./clock";

/** Raise a toast from any admin screen. One shows at a time; a new one takes the old one's place. */
export interface ToastApi {
  show(toast: ToastInput): void;
  /** Take away whatever is showing. */
  dismiss(): void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * The admin shell's toast (src/app/admin/layout.tsx): one short message at the bottom of the
 * screen, with an optional link, that goes by itself after about 5 seconds. It lives in the layout,
 * so a toast raised just before `router.push` still shows on the next page.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(toastReducer, NO_TOAST);
  const api = useMemo<ToastApi>(
    () => ({
      show: (toast) => dispatch({ type: "show", toast }),
      dismiss: () => dispatch({ type: "clear" }),
    }),
    [],
  );
  const hide = useMemo(() => (id: number) => dispatch({ type: "hide", id }), []);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toast={state.toast} onHide={hide} />
    </ToastContext.Provider>
  );
}

/** The shell's toast, or null outside the admin shell (callers then do what they did before). */
export function useToast(): ToastApi | null {
  return useContext(ToastContext);
}

/**
 * Where a toast shows: fixed at the bottom, centred, clear of a phone's home bar. The live region
 * is always there, empty until a toast shows, so screen readers announce each one politely.
 */
export function ToastViewport({ toast, onHide }: { toast: ShownToast | null; onHide: (id: number) => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      {toast ? <ToastCard key={toast.id} toast={toast} onHide={onHide} /> : null}
    </div>
  );
}

function ToastCard({ toast, onHide }: { toast: ShownToast; onHide: (id: number) => void }) {
  const clock = useRef<ToastClock | null>(null);
  const { id, message, link } = toast;
  useEffect(() => {
    const c = toastClock(() => onHide(id));
    clock.current = c;
    return () => {
      c.stop();
      if (clock.current === c) clock.current = null;
    };
  }, [id, onHide]);
  return (
    <div
      data-toast={id}
      onMouseEnter={() => clock.current?.hold("hover")}
      onMouseLeave={() => clock.current?.release("hover")}
      onFocus={() => clock.current?.hold("focus")}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clock.current?.release("focus");
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") clock.current?.close();
      }}
      className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-lg bg-neutral-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-neutral-800 dark:text-neutral-100 dark:ring-1 dark:ring-neutral-700"
    >
      <p className="min-w-0 flex-1 break-words">
        {message}
        {link ? (
          <>
            {" "}
            <Link
              href={link.href}
              prefetch={false}
              onClick={(e) => {
                link.onClick?.(e);
                if (!opensElsewhere(e)) clock.current?.close();
              }}
              className="font-medium underline underline-offset-4"
            >
              {link.label}
            </Link>
          </>
        ) : null}
      </p>
      <button
        type="button"
        aria-label="Close"
        onClick={() => clock.current?.close()}
        className="-my-0.5 shrink-0 rounded p-0.5 text-neutral-400 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white dark:hover:text-white"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
