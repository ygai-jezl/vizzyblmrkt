import { addedLine } from "@/lib/work/screenWords";
import { opensElsewhere, type ToastClick, type ToastInput } from "@/components/admin/toast/clock";
import type { ToastApi } from "@/components/admin/toast/Toast";
import type { QuickGuard } from "./quickGuard";

/**
 * What happens once a task is added, with WORK_ADD_TOAST_ENABLED: a toast says so, with Open it.
 * The add page goes straight back to where the person came from, and quick add keeps its box open
 * with focus in it. Plain rules, so the tests can hold them without a browser.
 */

export interface AddedTask {
  ref: number;
  title: string;
  /** The server's note about it, such as why the suggestion is kept beside it. */
  notice?: string | null;
}

/** "Added #81 Register for VAT." and the server's notice, if any, with Open it to the task's page. */
export function addedToast(task: AddedTask, onOpen?: (e: ToastClick) => void): ToastInput {
  const line = addedLine(task.ref, task.title);
  return {
    message: task.notice ? `${line} ${task.notice}` : line,
    link: { href: `/admin/work/${task.ref}`, label: "Open it", ...(onOpen ? { onClick: onOpen } : {}) },
  };
}

/**
 * The add page, once a task is added: raise the toast and go back to `backTo` (the list, or Review
 * for Edit then add). False with the switch off, or outside the admin shell's toast: the page then
 * shows its Added panel, as before.
 */
export function leaveAfterAdd(task: AddedTask, o: { addToast: boolean; toast: ToastApi | null; push: (href: string) => void; backTo: string }): boolean {
  if (!o.addToast || !o.toast) return false;
  o.toast.show(addedToast(task));
  o.push(o.backTo);
  return true;
}

/**
 * Quick add on the list, once a task is added: raise the toast and put focus back in the title box.
 * With quick edit on (a guard), Open it opens the row in place while the list is still showing;
 * after the person has left the list, or with a Cmd or Ctrl click, it is a plain link. False with
 * the switch off, or outside the admin shell's toast: quick add then shows its Added line, as before.
 */
export function quickAddDone(
  task: AddedTask,
  o: { addToast: boolean; toast: ToastApi | null; guard: QuickGuard | null; onList: () => boolean; focus: () => void },
): boolean {
  if (!o.addToast || !o.toast) return false;
  const { guard } = o;
  const openInPlace = guard
    ? (e: ToastClick) => {
        if (opensElsewhere(e) || !o.onList()) return;
        e.preventDefault();
        guard.open(task.ref);
      }
    : undefined;
  o.toast.show(addedToast(task, openInPlace));
  o.focus();
  return true;
}
