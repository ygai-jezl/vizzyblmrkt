import { APP } from "./app.js";

/**
 * The YouGrow tabs with Show Vizzy your product open. Each opens a line to the add-on, which can't look
 * for them itself: it has no right to read the addresses of tabs. Chrome lets only YouGrow's own address
 * open one (externally_connectable in the manifest).
 *
 * Chrome puts the add-on to sleep when it has nothing to do, and the lines go with it. The tabs open
 * theirs again at once, which wakes it, so after a sleep it waits a moment for them.
 */
const panels = new Map();
const WAKES_WITHIN_MS = 1_500;
/** The tabs open their lines again one after the other, so it waits for the rest of them too. */
const SETTLES_MS = 250;
const ANSWERS_WITHIN_MS = 20_000;
const answers = new Map();
let sent = 0;

export function listen() {
  chrome.runtime.onConnectExternal.addListener((port) => {
    if (port.sender?.origin !== new URL(APP).origin || !port.sender.tab) return port.disconnect();
    port.onMessage.addListener((message) => {
      if (message?.open) {
        const { brand, since } = message.open;
        panels.set(port, { brand: String(brand ?? "").slice(0, 100), since: Number(since) || 0 });
        port.postMessage({ ready: true });
      }
      answers.get(message?.got)?.(true);
    });
    port.onDisconnect.addListener(() => panels.delete(port));
  });
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function arrival(there) {
  for (const end = Date.now() + WAKES_WITHIN_MS; !there() && Date.now() < end; ) await wait(50);
  return there();
}

/** The one somebody opened last, as `{ tabId, brand }`, or null. */
export async function newestPanel() {
  if (!panels.size && (await arrival(() => panels.size))) await wait(SETTLES_MS);
  const [newest] = [...panels].sort(([, a], [, b]) => b.since - a.since);
  return newest ? { tabId: newest[0].sender.tab.id, brand: newest[1].brand } : null;
}

/** The line to one tab, as long as it's still open for the brand somebody was told. */
export const lineTo = ({ tabId, brand }) => arrival(() => [...panels].find(([port, panel]) => port.sender.tab.id === tabId && panel.brand === brand)?.[0]);

/** Hands a picture to a tab, and answers whether it has it. */
export function hand(port, picture) {
  const id = `p${Date.now()}-${++sent}`;
  return new Promise((done) => {
    const finish = (got) => (answers.delete(id), clearTimeout(late), done(got));
    const late = setTimeout(() => finish(false), ANSWERS_WITHIN_MS);
    answers.set(id, finish);
    port.onDisconnect.addListener(() => finish(false));
    try {
      port.postMessage({ picture: { ...picture, id } });
    } catch {
      finish(false);
    }
  });
}
