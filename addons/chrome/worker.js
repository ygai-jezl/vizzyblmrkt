import { hand, listen, newestPanel } from "./panels.js";
import { take } from "./take.js";
import { WORDS as W } from "./words.js";

// The add-on's own page does the work, and not the little panel, which closes as soon as somebody
// clicks anywhere else.
listen();

const DOES = {
  /** What the panel shows when it opens. */
  async look() {
    const panel = await newestPanel();
    return panel ? { brand: panel.brand, tabId: panel.port.sender.tab.id } : {};
  },
  async take({ tabId }) {
    const panel = await newestPanel();
    if (!panel) return { say: W.noPanel, open: true };
    const out = await take(tabId);
    if (!out.picture) return out;
    // Its line may have been opened again meanwhile.
    const got = await hand(((await newestPanel()) ?? panel).port, out.picture);
    return got ? { taken: true, notes: out.picture.notes } : { say: W.lost, open: true };
  },
};

// Only the add-on's own pages can send these: a web page has no way to (onMessage, not onMessageExternal).
chrome.runtime.onMessage.addListener((message, _sender, answer) => {
  if (!Object.hasOwn(DOES, message?.do)) return false;
  DOES[message.do](message).then(answer, () => answer({ say: W.failed }));
  return true;
});
