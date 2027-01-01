import { WORDS as W } from "./words.js";

/** Chrome takes at most two pictures a second. */
const BETWEEN_TRIES_MS = 600;
const TRIES = 3;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const ask = async (tabId, func) => (await chrome.scripting.executeScript({ target: { tabId }, func }))[0]?.result;

/**
 * One picture of the tab somebody pressed the button on, with its emails and phone numbers covered, or
 * why there is none. It never answers with a picture it isn't sure of.
 */
export async function take(tabId) {
  for (let i = 0; i < TRIES; i++) {
    if (i) await wait(BETWEEN_TRIES_MS);
    const out = await takeOnce(tabId);
    if (out) return out;
  }
  return { say: W.keepsMoving };
}

/** Null when something moved meanwhile, which is worth another try. */
async function takeOnce(tabId) {
  const before = await chrome.tabs.get(tabId).catch(() => null);
  if (!before?.active) return { say: W.moved };
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["find.js", "cover.js"] });
  } catch {
    return { say: W.notAllowed };
  }
  try {
    const page = await ask(tabId, () => globalThis.yougrowCover.cover());
    if (!page?.ready) return null;
    const src = await chrome.tabs.captureVisibleTab(before.windowId, { format: "png" });
    const after = await chrome.tabs.get(tabId).catch(() => null);
    if (!after?.active || after.windowId !== before.windowId || after.url !== before.url) return { say: W.moved };
    if (!(await ask(tabId, () => globalThis.yougrowCover.held()))) return null;
    const picture = await createImageBitmap(await (await fetch(src)).blob());
    const density = picture.width / page.width;
    if (!allCovered(picture, page.covers, density)) return null;
    return { picture: { src, title: page.title, density: Math.round(density * 100) / 100, notes: page.notes.map((note) => W.notes[note]) } };
  } catch {
    return { say: W.failed };
  } finally {
    await ask(tabId, () => globalThis.yougrowCover.uncover()).catch(() => {});
  }
}

/** Looks at the picture itself: each cover has to be there, one plain grey from side to side. */
export function allCovered(picture, covers, density) {
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const on = canvas.getContext("2d", { willReadFrequently: true });
  on.drawImage(picture, 0, 0);
  return covers.every(({ left, top, right, bottom, shade }) => {
    const [x1, x2] = [Math.max(0, left), Math.min(picture.width / density, right)].map((x) => x * density);
    const [y1, y2] = [Math.max(0, top), Math.min(picture.height / density, bottom)].map((y) => y * density);
    if (x2 - x1 < 1 || y2 - y1 < 1) return true;
    let [least, most] = [255, 0];
    for (let i = 1; i < 24; i++) {
      for (const part of [0.3, 0.5, 0.7]) {
        const [red, green, blue] = on.getImageData(Math.floor(x1 + ((x2 - x1) * i) / 24), Math.floor(y1 + (y2 - y1) * part), 1, 1).data;
        least = Math.min(least, red, green, blue);
        most = Math.max(most, red, green, blue);
      }
    }
    return most - least <= 10 && Math.abs((most + least) / 2 - shade) <= 28;
  });
}
