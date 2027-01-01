import { APP, WHERE } from "./app.js";
import { WORDS as W } from "./words.js";

const $ = (id) => document.getElementById(id);
const [say, what, hint, go, other] = ["say", "what", "hint", "go", "other"].map($);
document.title = W.name;

/** One thing said, with at most two buttons. */
function show({ brand, words = "", under = "", button, onButton, second, onSecond, tone = "" }) {
  what.textContent = brand ? W.for(brand) : "";
  say.textContent = words;
  say.className = tone;
  hint.textContent = under;
  for (const [el, label, onClick] of [[go, button, onButton], [other, second, onSecond]]) {
    el.hidden = !label;
    el.textContent = label ?? "";
    el.disabled = !onClick;
    el.onclick = onClick ?? null;
  }
}

const openYouGrow = async () => {
  await chrome.tabs.create({ url: APP + WHERE });
  window.close();
};
const goTo = async (tabId) => {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
  if (!tab) return openYouGrow();
  await chrome.windows.update(tab.windowId, { focused: true });
  window.close();
};

// Opening this is the press Chrome asks for: it lets the add-on into this one tab, until it goes elsewhere.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const { to } = await chrome.runtime.sendMessage({ do: "look" });
const brand = to?.brand;

function ready(before = {}) {
  show({ brand, ...before, under: W.takes, button: before.words ? W.again : W.take, onButton: run });
}
async function run() {
  show({ brand, under: W.takes, button: W.taking });
  const out = await chrome.runtime.sendMessage({ do: "take", tabId: tab.id, to });
  if (out?.taken) show({ brand, words: W.taken, tone: "ok", under: (out.notes ?? []).join(" "), button: W.see, onButton: () => goTo(to.tabId), second: W.again, onSecond: run });
  else if (out?.open) show({ words: out.say, button: W.openYouGrow, onButton: openYouGrow });
  else ready({ words: out?.say ?? W.failed });
}

if (!to) show({ words: W.noPanel, button: W.openYouGrow, onButton: openYouGrow });
else if (tab.id === to.tabId) show({ brand, words: W.thisTab });
else ready();
