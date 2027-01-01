"use client";

import { useCallback, useEffect, useRef, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { Sparkles, X } from "lucide-react";
import { isLifecycleUiEnabled } from "@/lib/lifecycle/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { activeNavKey, buildNav } from "@/lib/nav/model";
import { vizzySuggestions } from "@/lib/nav/vizzy";
import { personInView } from "@/lib/audience/paths";
import { ChatPill } from "../chat/ChatPill";
import { MessageThread } from "../chat/MessageThread";
import { followsLink, PHONE_COVER, useCloseOnLeave, useCover, usePhoneShell } from "./PhoneShell";
import { useShell } from "./ShellProvider";
import { clampWidth, panelCanShow, type VizzyMode, type VizzySize } from "./vizzyPanelSize";
import { PanelEdge, SizeButtons, usePanelRoom } from "./VizzyPanelSizes";

const ITEMS = buildNav({
  lifecycle: isLifecycleUiEnabled(),
  review: true,
  phase3: isNavV2Phase3Enabled(),
  // Work's key resolves whatever WORK_ENABLED says: the page itself answers not found while it is off.
  work: true,
}).flatMap((s) => s.items);

/** Today's panel, and the panel while its sizes are off. */
const TODAY = "sticky top-0 flex h-screen w-[380px] shrink-0 flex-col border-l border-shell-line bg-shell-side text-shell-ink";
/** With VIZZY_PANEL_SIZES_ENABLED: the side panel at its width, or half (split screen) or all (full screen) of the space beside the sidebar. */
const SIZED: Record<VizzyMode, string> = {
  side: "sticky top-0 flex h-screen w-[var(--yg-vizzy-w)] shrink-0 flex-col border-l border-shell-line bg-shell-side text-shell-ink",
  split: "sticky top-0 flex h-screen min-w-0 flex-1 flex-col border-l border-shell-line bg-shell-side text-shell-ink",
  full: "sticky top-0 flex h-screen min-w-0 flex-1 flex-col bg-shell-side text-shell-ink",
};
const CLOSE = "grid h-7 w-7 shrink-0 place-items-center rounded-md text-shell-muted hover:bg-shell-hover hover:text-shell-ink";

/**
 * Ask Vizzy beside any page (⌘J). It carries the same conversation as Home and
 * tells Vizzy which page is open. Full-screen editors (eBook studio, email
 * layout, node inspectors) sit above it, as they sit above the rest of the shell.
 *
 * With VIZZY_PANEL_SIZES_ENABLED it can be made wider: drag its edge, Split screen, then Full
 * screen (Work task 38). Off, it is today's 380px panel.
 *
 * On a phone (PHONE_LAYOUT_ENABLED) there is no beside: it opens over the page, with no sizes, and
 * following a link closes it so the page is in view. The conversation is still there next time, and
 * so are the words you hadn't sent, since closing it is how you see the page.
 */
export function VizzyPanel() {
  const shell = useShell();
  const pathname = usePathname() ?? "/admin";
  const panelRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  // Not on Home, nor under the welcome's full screen pages, where ⌘J would open it out of sight.
  const open = !!shell?.vizzyOpen && panelCanShow(pathname);
  const exchange = shell?.chat.exchange;
  const phone = usePhoneShell();
  const narrow = !!phone?.narrow;
  const sizes = !!shell?.vizzySizes;
  const size = shell?.vizzySize;
  const mode: VizzyMode = sizes && size && !narrow ? size.mode : "side";
  const room = usePanelRoom(open && sizes && !narrow && mode !== "full");

  // A size button swaps itself for the next ones, and the edge goes in full screen: when the
  // change came from inside the panel and took the focus with it, the focus goes to the size
  // button now shown, so the keyboard isn't left on the page.
  const setVizzySize = shell?.setVizzySize;
  const sizedFromPanel = useRef(false);
  const onSize = useCallback(
    (next: VizzySize) => {
      sizedFromPanel.current = !!panelRef.current?.contains(document.activeElement);
      setVizzySize?.(next);
    },
    [setVizzySize],
  );
  useEffect(() => {
    if (!sizedFromPanel.current) return;
    sizedFromPanel.current = false;
    const panel = panelRef.current;
    if (!panel || panel.contains(document.activeElement)) return;
    panel.querySelector<HTMLElement>("[data-yg-vizzy-size]")?.focus();
  }, [mode]);

  const setVizzyOpen = shell?.setVizzyOpen;
  const closeVizzy = useCallback(() => setVizzyOpen?.(false), [setVizzyOpen]);
  useCover(open);
  // Also when it is open but not shown (gone back to Home): it would come up over the next page and go again.
  useCloseOnLeave(!!shell?.vizzyOpen, closeVizzy);
  const unsent = useRef("");

  // On a phone the chat box would bring the keyboard up over half of Vizzy: the focus goes to Close.
  const focusOn = useRef("");
  focusOn.current = narrow ? "[data-yg-vizzy-close]" : "[data-vizzy-input]";
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>(focusOn.current)?.focus();
  }, [open]);

  useEffect(() => {
    // Its own box only: scrollIntoView would move the page behind it too, a little more with each piece of an answer.
    const box = bottomRef.current?.parentElement;
    if (open && exchange?.length && box) box.scrollTop = box.scrollHeight;
  }, [open, exchange, shell?.chat.toolStatus]);

  if (!shell || !open) return null;
  const { chat } = shell;
  // On a person's page: their situation's starters while the brief is on, else only what Vizzy can do with their fields.
  const onPerson = shell.personInContext && personInView(pathname) !== null;
  const suggestions = vizzySuggestions(activeNavKey(pathname, ITEMS), {
    person: onPerson && shell.personBrief,
    personFields: onPerson && !shell.personBrief,
    ideas: shell.ideaWords,
    workVizzy: shell.workVizzy,
    carousels: shell.vizzyCarousels,
  });
  // Split screen and full screen read like Home: a centred column, not lines across the screen.
  const wide = mode !== "side";
  const footer = (
    <>
      <ChatPill onSubmit={chat.sendMessage} isLoading={chat.isLoading} mode={chat.mode} onModeChange={chat.setMode} unsent={phone ? unsent : undefined} />
      <p className="mt-2 text-center text-[11px] text-shell-faint">Vizzy saves drafts. Publishing stays with you.</p>
    </>
  );
  const close = (
    <button
      type="button"
      onClick={() => shell.setVizzyOpen(false)}
      aria-label="Close Vizzy"
      title="Close (⌘J)"
      data-yg-vizzy-close={phone ? "" : undefined}
      className={`${sizes ? CLOSE : `ml-auto ${CLOSE}`}${phone ? " max-md:h-10 max-md:w-10" : ""}`}
    >
      <X size={16} />
    </button>
  );

  return (
    <aside
      ref={panelRef}
      aria-label="Ask Vizzy"
      className={`${sizes ? SIZED[mode] : TODAY}${phone ? ` ${PHONE_COVER}` : ""}`}
      style={sizes && size && mode === "side" ? ({ "--yg-vizzy-w": `${clampWidth(size.width, room)}px` } as CSSProperties) : undefined}
      data-yg-vizzy-mode={sizes ? mode : undefined}
    >
      {sizes && size && !narrow && mode !== "full" ? <PanelEdge panelRef={panelRef} size={size} room={room} onSize={onSize} /> : null}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-shell-line px-4">
        <Sparkles size={16} aria-hidden className="shrink-0 text-shell-accent" />
        <span className="text-sm font-semibold">Vizzy</span>
        <span
          className="min-w-0 truncate rounded-full bg-shell-active px-2 py-0.5 text-xs text-shell-muted"
          title={`Vizzy can see you're on: ${shell.page}`}
        >
          {shell.page}
        </span>
        {sizes && size ? (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {narrow ? null : <SizeButtons size={size} onSize={onSize} />}
            {close}
          </div>
        ) : (
          close
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4" onClick={narrow ? (e) => followsLink(e) && closeVizzy() : undefined}>
        {chat.exchange.length ? (
          <MessageThread
            exchange={chat.exchange}
            isThinking={chat.isThinking}
            currentThought={chat.currentThought}
            toolStatus={chat.toolStatus}
            compact={!wide}
          />
        ) : (
          <div className={wide ? "mx-auto max-w-3xl space-y-3 py-6" : "space-y-3 py-6"}>
            <p className="text-sm text-shell-muted">Ask about this page, or anything else. Try:</p>
            <div className="flex flex-col items-start gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => shell.ask(s)}
                  className="rounded-full border border-shell-line bg-shell-card px-3 py-1.5 text-left text-sm text-shell-ink hover:bg-shell-hover"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="shrink-0 border-t border-shell-line p-3">
        {/* One wrapper in every size, only its class changing: a different element here would
            mount the chat box again and lose what was typed. Off, today's markup. */}
        {sizes ? <div className={wide ? "mx-auto w-full max-w-3xl" : undefined}>{footer}</div> : footer}
      </div>
    </aside>
  );
}
