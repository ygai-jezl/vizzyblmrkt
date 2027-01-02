#!/usr/bin/env node
// node addons/chrome/check/run.mjs
//
// The add-on in a real Chrome of its own, on a made-up app (stillpoint.mjs): it takes pictures the way a
// person does, and this looks at the pictures. Anything private there is magenta, so one magenta dot in a
// picture is a failure. It needs Chrome for Testing once: npx playwright install chromium, in
// workers/knowledge-scraper after its npm ci. CHROME=<path> uses another Chrome that takes an add-on.
// Pictures go in .local/chrome-addon-check/.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import sharp from "sharp";
import { makeAddon } from "../../../scripts/lib/addon-pack.mjs";
import { PAGES } from "./stillpoint.mjs";

const PORT = 4600;
const began = Date.now();
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = createRequire(join(root, "workers/knowledge-scraper/package.json"))("playwright");
const pictures = join(root, ".local", "chrome-addon-check");
rmSync(pictures, { recursive: true, force: true });
mkdirSync(pictures, { recursive: true });
// In a folder of its own, so the one somebody has loaded, or is about to send to the store, stays as it is.
const made = await makeAddon({ root, app: `http://localhost:${PORT}`, into: join(pictures, "add-on") });

// YouGrow's side of the line is the app's own code (src/lib/productScreens/addon.ts).
const line = await build({ entryPoints: [join(root, "src/lib/productScreens/addon.ts")], bundle: true, write: false, format: "iife", globalName: "addon" });
const youGrow = `<!doctype html><title>YouGrow</title><h1>Show Vizzy your product</h1><script>${line.outputFiles[0].text}
  window.got = []; window.ready = [];
  window.open_ = () => (window.close_ = addon.openLine({ id: "${made.id}", brand: document.location.search.slice(1) || "Stillpoint", onReady: (r) => ready.push(r), onPicture: async ({ file, ...rest }) => got.push({ ...rest, type: file.type, src: await new Promise((d) => { const r = new FileReader(); r.onload = () => d(r.result); r.readAsDataURL(file); }) }) }));
  open_();
</script>`;
const server = http.createServer((req, res) => {
  const path = req.url.split("?")[0];
  const body = path === "/admin/brand-kit/screenshots" ? youGrow : PAGES[path]?.replaceAll("PORT", PORT);
  res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8", "content-security-policy": path === "/members" ? "style-src 'unsafe-inline'; script-src 'unsafe-inline'" : "" });
  res.end(body ?? "");
});
await new Promise((done) => server.listen(PORT, done));

let failed = 0;
const check = (what, ok, more = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !more ? "" : `: ${typeof more === "string" ? more : JSON.stringify(more)}`}`);
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, ms = 8_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const out = await what();
    if (out) return out;
  }
  return null;
}

const context = await chromium.launchPersistentContext("", {
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chromium" }),
  headless: true,
  viewport: null,
  args: ["--window-size=1280,900", "--force-device-scale-factor=2", `--disable-extensions-except=${made.out}`, `--load-extension=${made.out}`, "--enable-unsafe-extension-debugging"],
});
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 15_000 }));
  check("the id it was given is the one Chrome gives it", new URL(worker.url()).host === made.id, worker.url());
  const cdp = await context.browser().newBrowserCDPSession();

  /** Presses the add-on's button on a tab, and works the panel that opens, which Playwright can't see. */
  async function press(page) {
    await page.bringToFront();
    const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
    const tab = targetInfos.find(({ url }) => url === page.url());
    await cdp.send("Extensions.triggerAction", { id: made.id, targetId: tab.targetId });
    const panelUrl = `chrome-extension://${made.id}/panel.html`;
    const panel = await until(async () => (await cdp.send("Target.getTargets")).targetInfos.find(({ url }) => url === panelUrl));
    if (!panel) throw new Error("The panel didn't open.");
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: panel.targetId, flatten: false });
    let n = 0;
    const run = (expression) =>
      new Promise((done) => {
        const id = ++n;
        const hear = (event) => {
          const message = event.sessionId === sessionId && JSON.parse(event.message);
          if (!message || message.id !== id) return;
          cdp.off("Target.receivedMessageFromTarget", hear);
          done(message.result?.result?.value);
        };
        cdp.on("Target.receivedMessageFromTarget", hear);
        cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }) }).catch(() => done(undefined));
      });
    const text = () => run("document.body.innerText");
    const still = () => until(async () => ((await run("!go.hidden && !go.disabled || !!say.textContent")) ? text() : null), 15_000);
    return {
      opened: await still(),
      click: async (which = "go") => {
        await run(`${which}.click()`);
        await wait(50);
        return still();
      },
      close: () => cdp.send("Target.closeTarget", { targetId: panel.targetId }).catch(() => {}),
    };
  }

  /** How many dots of a picture are magenta, green, and a cover's grey. */
  async function colours(src, name) {
    const { data, info } = await sharp(Buffer.from(src.split(",")[1], "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    writeFileSync(join(pictures, `${name}.png`), Buffer.from(src.split(",")[1], "base64"));
    const many = { magenta: 0, green: 0, blue: 0, grey: 0, white: 0, width: info.width };
    for (let i = 0; i < data.length; i += 3) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r - g > 40 && b - g > 40) many.magenta += 1;
      else if (g - r > 60 && g - b > 60) many.green += 1;
      else if (b - r > 60 && b - g > 60) many.blue += 1;
      else if (r === g && g === b && (Math.abs(r - 200) < 4 || Math.abs(r - 92) < 4)) many.grey += 1;
      else if (r + g + b === 765) many.white += 1;
    }
    return many;
  }

  const app = await context.newPage();
  const open = (path) => app.goto(`http://localhost:${PORT}${path}`).then(() => wait(250));

  // Nobody has pressed anything: the add-on can't read or picture the page.
  await open("/members");
  await app.bringToFront();
  const uninvited = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tried = (what) => what().then(() => "worked", () => "refused");
    return { url: tab.url ?? null, read: await tried(() => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.title })), picture: await tried(() => chrome.tabs.captureVisibleTab({ format: "png" })) };
  });
  check("without a press it can't see, read or picture a page", uninvited.url === null && uninvited.read === "refused" && uninvited.picture === "refused", uninvited);

  // With no YouGrow tab it asks for one, and takes nothing.
  let panel = await press(app);
  check("with YouGrow closed it asks to open it", /Open Show Vizzy your product/.test(panel.opened), panel.opened);
  await panel.close();

  const home = context.pages()[0];
  await home.goto(`http://localhost:${PORT}/admin/brand-kit/screenshots`);
  check("YouGrow sees the add-on", await until(() => home.evaluate(() => window.ready.at(-1))));
  panel = await press(home);
  check("it won't picture the tab its pictures go to", /Your pictures go to this tab/.test(panel.opened), panel.opened);
  await panel.close();

  const got = () => home.evaluate(() => window.got);
  for (const path of ["/members", "/zoomed", "/small", "/dark", "/odd", "/odd-layers", "/odd-places", "/beneath", "/late"]) {
    await open(path);
    // A field for a number shows this, and says it holds nothing.
    if (path === "/odd-places") await app.locator("#typed").pressSequentially("555-010-0199");
    const [before, had] = [await app.evaluate(() => document.documentElement.outerHTML), (await got()).length];
    panel = await press(app);
    if (path === "/members") check("the panel names the brand", /For Stillpoint/.test(panel.opened) && /Take this page/.test(panel.opened), panel.opened);
    const said = await panel.click();
    await panel.close();
    const all = await got();
    const picture = all.at(-1);
    if (all.length !== had + 1) {
      check(`${path}: a picture arrives`, false, said);
      continue;
    }
    const seen = await colours(picture.src, path.slice(1));
    check(`${path}: nothing private is in the picture, and the rest is`, seen.magenta === 0 && seen.green > 800 && seen.grey > 2_000, seen);
    check(`${path}: it's as sharp as the screen`, picture.density === 2 && seen.width >= 2400, { density: picture.density, width: seen.width });
    const after = await app.evaluate(() => document.documentElement.outerHTML);
    check(`${path}: the page is put back as it was`, path === "/late" ? !/popover/.test(after) : after === before);
    if (path === "/members") {
      check("the title has no email in it", picture.title === "… | Stillpoint", picture.title);
      check("it says another site's part is covered", /another site/.test(picture.note ?? ""), picture.note);
    }
  }

  for (const path of ["/dialog", "/portal", "/modern"]) {
    await open(path);
    const plain = await colours(`data:image/png;base64,${(await app.screenshot()).toString("base64")}`, `${path.slice(1)}-before`);
    panel = await press(app);
    await panel.click();
    await panel.close();
    const seen = await colours((await got()).at(-1).src, path.slice(1));
    check(`${path}: nothing is drawn over the dialog, and what shows beside it is covered`, seen.magenta === 0 && plain.magenta > 500 && plain.blue > 1_000 && Math.abs(seen.blue - plain.blue) < plain.blue / 50 && Math.abs(seen.white - plain.white) < plain.white / 50 && seen.grey > 2_000, { seen, plain });
  }

  // Pinched larger on a trackpad, and moved away from its corner.
  await open("/members");
  panel = await press(app);
  const pinch = await context.newCDPSession(app);
  await pinch.send("Input.synthesizePinchGesture", { x: 500, y: 300, scaleFactor: 1.4, gestureSourceType: "mouse" });
  await panel.click();
  await panel.close();
  const closer = await colours((await got()).at(-1).src, "pinched");
  check("a page pinched larger: nothing private is in the picture", closer.magenta === 0 && closer.grey > 2_000 && (await app.evaluate(() => visualViewport.scale > 1.2 && visualViewport.offsetLeft > 20)), closer);

  await open("/drawing");
  panel = await press(app);
  await panel.click();
  await panel.close();
  check("/drawing: it says it can't read a drawing", /inside a drawing/.test((await got()).at(-1).note ?? ""), (await got()).at(-1).note);

  for (const path of ["/moving", "/on-top"]) {
    await open(path);
    const had = (await got()).length;
    panel = await press(app);
    const said = await panel.click();
    await panel.close();
    check(`${path}: no picture, and it says why`, (await got()).length === had && /No picture was taken/.test(said ?? ""), said);
    check(`${path}: nothing is left on the page`, await app.evaluate(() => !document.querySelector("html > [popover]")));
  }

  // Chrome puts an add-on with nothing to do to sleep. YouGrow's tab wakes it.
  await open("/app");
  const sleeping = (await cdp.send("Target.getTargets")).targetInfos.find(({ type, url }) => type === "service_worker" && url.includes(made.id));
  await cdp.send("Target.closeTarget", { targetId: sleeping.targetId });
  await wait(500);
  const other = await context.newPage();
  await other.goto(`http://localhost:${PORT}/admin/brand-kit/screenshots?Rosewood`);
  await until(() => other.evaluate(() => window.ready.at(-1)));
  panel = await press(app);
  check("after a sleep it still works, for the brand opened last", /For Rosewood/.test(panel.opened), panel.opened);
  // Another brand's tab is opened meanwhile. The picture goes where the panel says it does.
  const before = (await got()).length;
  await home.evaluate(() => (window.close_(), window.open_()));
  await wait(300);
  const said = await panel.click();
  check("nothing goes to a tab the panel didn't name", (await got()).length === before);
  const last = (await other.evaluate(() => window.got)).at(-1);
  check("and the picture goes there", last?.title === "This week's classes" && !last.note && /Got it/.test(said), { said, title: last?.title });
  await panel.close();
  await other.evaluate(() => (window.close_(), window.open_()));
  await wait(300);
  panel = await press(app);
  await other.close();
  check("once that tab is closed it asks for one, and takes nothing for another brand", /Open Show Vizzy your product/.test(await panel.click()) && (await got()).length === before);
  await panel.close();
  await home.evaluate(() => window.close_());
  panel = await press(app);
  check("with both closed it asks to open YouGrow again", /Open Show Vizzy your product/.test(panel.opened), panel.opened);
  await panel.close();

  // No other site can open a line to it.
  await app.goto(`http://127.0.0.1:${PORT}/app`);
  check("another address has no line to it", await app.evaluate(() => globalThis.chrome?.runtime === undefined));
} catch (err) {
  check("the check ran to its end", false, err instanceof Error ? err.message : String(err));
} finally {
  await context.close();
  server.close();
}
console.log(`\n${failed ? `${failed} failed` : "All passed"}, in ${Math.round((Date.now() - began) / 1000)} s. Pictures: ${pictures}`);
process.exit(failed ? 1 : 0);
