// A made-up yoga studio's app, for run.mjs. Everything private on it is magenta and everything else that
// matters is green, so the picture itself shows whether the first was covered and the second wasn't.
const page = (title, body, { head = "", html = "" } = {}) => `<!doctype html>
<html lang="en" ${html}><head><meta charset="utf-8"><title>${title}</title><style>
  :root { color: #00a000; font: 15px/1.5 system-ui, sans-serif; background: #fff; }
  body { margin: 0; padding: 20px; } table { border-collapse: collapse; } td, th { padding: 6px 12px; border-bottom: 1px solid #eee; text-align: left; }
  i { font-style: normal; color: #ff00ff; } .row { display: flex; gap: 24px; align-items: flex-start; }
  input, select, textarea { font: inherit; color: #ff00ff; border: 1px solid #ccc; border-radius: 6px; padding: 6px 10px; }
</style>${head}</head><body>${body}</body></html>`;

const MEMBERS = [
  ["Maya Lopez", "maya.lopez@example.com", "+44 7700 900123"],
  ["Sam Okafor", "sam@example.com", "07700 900456"],
  ["Jo Lindqvist", "jo+yoga@example.com", "(555) 010-0199"],
  ["Ana Petrova", "ana@example.com", "555-010-0142"],
];
const table = `<table><tr><th>Name</th><th>Email</th><th>Phone</th><th>Joined</th><th>Spent</th></tr>${MEMBERS.map(([name, email, phone], i) => `<tr><td>${name}</td><td><i>${email}</i></td><td><i>${phone}</i></td><td>2026-12-${10 + i}</td><td>£1,23${i}.00</td></tr>`).join("")}</table>`;

/** The hard ones, all on one page. */
const members = page(
  "maya.lopez@example.com | Stillpoint",
  `<h1>Members</h1>${table}
  <div class="row">
    <div>
      <p>Split up: <i>maya<wbr>.lopez</i><i><b>@</b>exam</i><i>ple.com</i></p>
      <p>A link: <a href="mailto:sam@example.com"><i>sam@example.com</i></a>, <a href="tel:4512"><i>x4512</i></a></p>
      <p style="width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><i>a.very.long.name.indeed@example.com</i></p>
      <p style="transform:rotate(3deg) scale(1.2);transform-origin:left">Turned: <i>sam@example.com</i></p>
      <p style="text-transform:uppercase;letter-spacing:3px">Wide: <i>sam@example.com</i></p>
      <p class="added">Added by style: </p>
      <p dir="rtl">الهاتف: <i>٠٧٧٠٠ ٩٠٠١٢٣</i></p>
      <p style="line-height:.8">Two lines <i style="overflow-wrap:anywhere;display:inline-block;width:110px">someone.with.a.long.address@example.com</i></p>
    </div>
    <div>
      <p><input type="email" value="maya.lopez@example.com"> <input type="tel" value="4512"></p>
      <p><input value="Ask sam@example.com"> <select><option>Nobody</option><option selected>jo+yoga@example.com</option></select></p>
      <p><textarea rows="2">Call 07700 900456</textarea></p>
      <p><svg width="220" height="30"><text x="4" y="20" fill="#ff00ff">ana@example.com</text></svg></p>
      <open-card></open-card><closed-card><i>slotted@example.com</i></closed-card>
    </div>
    <div>
      <iframe src="/frame" width="260" height="90" style="border:4px solid #ccc;padding:6px"></iframe>
      <iframe srcdoc="<body style='color:#f0f;font:15px system-ui'>inner@example.com</body>" width="260" height="50"></iframe>
      <iframe src="http://127.0.0.1:PORT/frame" width="260" height="60"></iframe>
      <div style="height:60px;overflow:auto;width:260px;border:1px solid #ccc" id="scrolls">${MEMBERS.map(([, email]) => `<p><i>${email}</i></p>`).join("")}</div>
    </div>
  </div>
  <p>Classes this week: 1 2 3 4 5 6 7 8 9 10. Opens 18:30 to 19:45 on 15/12/2026.</p>
  <script>
    for (const [name, mode] of [["open-card", "open"], ["closed-card", "closed"]]) customElements.define(name, class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode }).innerHTML = '<p style="color:#f0f">${"shadow"}@example.com <slot></slot></p>'; }
    });
    document.getElementById("scrolls").scrollTop = 40;
  </script>`,
  { head: '<style>.added::after { content: "style@example.com"; color: #ff00ff; }</style>' },
);

/**
 * Dialogs over the members. Their own words are blue, and lose none of it. Behind them the page shows
 * through a shade, so what isn't right under a dialog is covered as ever. One is the browser's own kind
 * and one is built by hand, as most apps' are, with the page behind it out of reach.
 */
const says = `<h2>Your week is planned</h2><p>Twelve classes, and three teachers.</p><p style="margin-top:170px">See you on Monday</p>`;
const BOX = "position:fixed;left:60px;top:60px;width:420px;height:330px;margin:0;padding:20px;border:0;background:#fff;color:#0000ff";
const dialog = page("Stillpoint", `<div class="row">${table}${table}</div>${table}<dialog style="${BOX}">${says}</dialog><script>document.querySelector("dialog").showModal()</script>`, { head: "<style>::backdrop{background:rgba(0,0,0,.2)}</style>" });
const portal = page("Stillpoint", `<main style="position:relative;z-index:10"><div class="row">${table}${table}</div>${table}</main><div style="position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.2)"></div><div role="dialog" style="${BOX};z-index:50;pointer-events:auto">${says}</div>`, { head: "<style>body{pointer-events:none}</style>" });
/** A note that looks like it's over the members and isn't: they're drawn on top of it. */
const beneath = page("Stillpoint", `<div style="${BOX};z-index:5;pointer-events:auto;color:#00a000">${says}</div><main style="position:relative;z-index:10;pointer-events:none"><div class="row">${table}${table}</div>${table}</main>`);

/** Something that never stops moving. */
const moving = page("Stillpoint", `<p id="it" style="position:absolute;left:0"><i>sam@example.com</i></p><script>let x = 0; (function go() { x = (x + 9) % 700; it.style.left = x + "px"; requestAnimationFrame(go); })()</script>`);

/** One more that arrives just as the covers go on, and one that puts itself on top of them. */
const late = page("Stillpoint", `<p>Members</p><script>new MutationObserver((_, me) => { me.disconnect(); setTimeout(() => document.body.insertAdjacentHTML("beforeend", "<p><i>late@example.com</i></p>"), 30); }).observe(document.documentElement, { childList: true })</script>`);
const onTop = page("Stillpoint", `<p><i>sam@example.com</i></p><div id="top" popover="manual" style="position:fixed;inset:0;margin:0;border:0;width:600px;height:200px;background:#fff"><p><i>sam@example.com</i></p></div><script>new MutationObserver(() => { if (!top_.matches(":popover-open")) return top_.showPopover(); top_.hidePopover(); top_.showPopover(); }).observe(document.documentElement, { childList: true }); const top_ = document.getElementById("top")</script>`);

const drawing = page("Stillpoint", `<canvas width="1200" height="700"></canvas><script>const c = document.querySelector("canvas").getContext("2d"); c.fillStyle = "#00a000"; c.font = "20px sans-serif"; c.fillText("Drawn", 40, 40)</script>`);

export const PAGES = {
  "/members": members,
  "/zoomed": members.replace("<html ", '<html style="zoom:1.3" '),
  "/small": members.replace("<html ", '<html style="zoom:0.75" '),
  "/dark": members.replace("background: #fff", "background: #101014").replaceAll("#ff00ff", "#ff80ff"),
  "/dialog": dialog,
  "/portal": portal,
  "/beneath": beneath,
  "/moving": moving,
  "/late": late,
  "/on-top": onTop,
  "/drawing": drawing,
  "/frame": page("Frame", `<p>In a frame <i>frame@example.com</i></p>`),
  "/app": page("This week's classes", `<h1>This week's classes</h1><p>Morning flow, Yin and Breathwork.</p>`),
};
