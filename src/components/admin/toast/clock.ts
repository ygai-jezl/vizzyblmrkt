/**
 * The admin app's toast, as plain rules: what is showing, and the clock that hides it. The repo has
 * no browser test kit, so these are what the tests hold; Toast.tsx only wires them to the screen.
 */

/** How long a toast shows before it goes by itself, unless someone is pointing at it or in it. */
export const TOAST_MS = 5000;

/** What a click on a toast's link carries: enough to leave a Cmd, Ctrl or Shift click to the browser. */
export interface ToastClick {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  button: number;
  preventDefault(): void;
}

/** A link at the end of the message, such as Open it. `onClick` may handle it in place (it then prevents the default). */
export interface ToastLink {
  href: string;
  label: string;
  onClick?: (e: ToastClick) => void;
}

/** One short message, and an optional link. */
export interface ToastInput {
  message: string;
  link?: ToastLink;
}

export interface ShownToast extends ToastInput {
  /** A new one for every toast, so a newer toast starts its own clock and an older clock can't hide it. */
  id: number;
}

export interface ToastState {
  seq: number;
  toast: ShownToast | null;
}

export const NO_TOAST: ToastState = { seq: 0, toast: null };

export type ToastAction = { type: "show"; toast: ToastInput } | { type: "hide"; id: number } | { type: "clear" };

/** One toast at a time: a new one takes the old one's place. Hiding names the toast, so a late clock leaves a newer one alone. */
export function toastReducer(state: ToastState, action: ToastAction): ToastState {
  switch (action.type) {
    case "show": {
      const seq = state.seq + 1;
      return { seq, toast: { ...action.toast, id: seq } };
    }
    case "hide":
      return state.toast?.id === action.id ? { ...state, toast: null } : state;
    case "clear":
      return state.toast ? { ...state, toast: null } : state;
  }
}

/** Why a toast is waiting: a pointer over it, or keyboard focus in it. */
export type ToastHold = "hover" | "focus";

export interface ToastClock {
  /** Wait: someone is pointing at it or is in it. */
  hold(why: ToastHold): void;
  /** Let go; once nothing holds it, it shows a full TOAST_MS more and goes. */
  release(why: ToastHold): void;
  /** The close button, Escape or its link: it goes now. */
  close(): void;
  /** It left the screen another way (a newer toast, the shell going): no hide is called. */
  stop(): void;
}

/** A toast's clock: it calls `onHide` once, after `ms`, or at once on close, and waits while held. */
export function toastClock(onHide: () => void, ms: number = TOAST_MS): ToastClock {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const holds = new Set<ToastHold>();
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const hide = () => {
    if (done) return;
    done = true;
    cancel();
    onHide();
  };
  const start = () => {
    cancel();
    if (!done && holds.size === 0) timer = setTimeout(hide, ms);
  };
  start();
  return {
    hold(why) {
      holds.add(why);
      cancel();
    },
    release(why) {
      if (!holds.delete(why)) return;
      start();
    },
    close: hide,
    stop() {
      done = true;
      cancel();
    },
  };
}

/** A Cmd, Ctrl or Shift click, or a middle click: the browser opens the link in a new tab or window. */
export function opensElsewhere(e: Pick<ToastClick, "metaKey" | "ctrlKey" | "shiftKey" | "button">): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1;
}
