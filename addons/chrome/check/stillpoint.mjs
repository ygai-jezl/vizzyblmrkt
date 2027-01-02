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

/** Ways an email or a phone number can be on a page that are easy to miss. */
const odd = page(
  "Stillpoint",
  `<h1>Members</h1><a id="yougrowCover"></a><a id="yougrowFind"></a>
  <div class="row">
    <div>
      <name-chip><i>slotted@example.com</i></name-chip> <name-chip style="color:#f0f">07700 900123</name-chip>
      <p><i style="display:contents">contents@example.com</i> <a href="tel:4512" style="display:contents"><i>x4512</i></a></p>
      <p><span>Maya Lopez</span><i style="margin-left:12px">07700900123</i></p>
      <p><span>£45</span><i style="margin-left:12px">07700900123</i><span style="margin-left:12px">12</span></p>
      <p><svg width="260" height="30"><text x="4" y="20" fill="#00a000"><tspan>Mobile no</tspan><tspan dx="10" fill="#ff00ff">07700900123</tspan></text></svg></p>
      <p>手机<i>13812345678</i> 電話番号：<i>０９０－１２３４－５６７８</i></p>
      <p>Tel. <i>079.123.45.67</i>, <i>20.31.42.58</i>, <i>91234567</i>, <i>maya＠example.com</i></p>
      <p><i>maya.lopez@<br>example.com</i></p>
      <div style="display:flex"><i>maya.lopez</i><i>@example.com</i></div>
      <p>${[..."sam@example.com"].map((c) => `<i style="display:inline-block">${c}</i>`).join("")}</p>
      <p style="color:transparent;text-shadow:0 30px #f0f;margin-bottom:50px">shadow@example.com</p>
    </div>
    <div>
      <p><input placeholder="Such as maya@example.com" size="30"></p>
      <p><textarea placeholder="Reply to sam@example.com"></textarea></p>
      <p><input name="workPhone" value="4512 88"> <input inputmode="tel" value="91234567"></p>
      <p><select><option label="ana@example.com">1</option></select></p>
      <p><select size="3"><optgroup label="jo@example.com"><option>x</option></optgroup></select></p>
      <p><img width="300" height="40" alt="photo@example.com" src="/none.png" style="color:#f0f"></p>
      <p class="site" data-site="example.com"><i>maya</i></p>
      <ul><li class="mark">Maya</li></ul>
      <p style="height:40px"><span class="tip" data-tip="tip@example.com">Hover</span></p>
      <p style="height:40px"><span class="tip moved" data-tip="moved@example.com">Hover</span></p>
      <p style="height:30px"><span class="tip hidden" data-tip="nobody@example.com">Nothing to hide here</span></p>
    </div>
    <iframe src="/frame" width="260" height="90" style="transform:rotate(8deg);margin-top:40px"></iframe>
  </div>
  <p>Visits: 12,345,678. Sessions 10.0.0.1, v2.14.0, 2026-12-15 to 15/12/2026, 98.6%, 1 2 3 4 5 6 7.</p>
  <script>customElements.define("name-chip", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<b><slot></slot></b>"; } })</script>`,
  {
    head: `<style>
  ::placeholder { color: #f0f; } .site::after { content: "@" attr(data-site); color: #f0f; }
  .mark { margin-left: 180px; } .mark::marker { content: "mark@example.com "; color: #f0f; }
  .tip { position: relative; } .tip::after { content: attr(data-tip); position: absolute; top: 22px; left: 0; white-space: nowrap; color: #f0f; pointer-events: none; }
  .moved::after { left: 50%; transform: translate(40%, 4px); } .hidden::after { opacity: 0; }
</style>`,
  },
);

/** The same, where it's a question of what is on top of what, and what is cut off. */
const oddLayers = page(
  "Stillpoint",
  `<h1>Members</h1><p>Morning flow, Yin and Breathwork. Twelve classes this week, and three teachers.</p>
  <div style="overflow-x:clip;height:30px"><p style="height:30px;margin:0">Cut off at the sides only</p><p><i>below@example.com</i></p></div>
  <div style="position:relative;overflow:hidden;height:30px;margin-top:60px">Account<div id="menu" popover="manual" style="position:absolute;inset:auto;top:120px;left:500px;border:0"><i>menu@example.com</i></div></div>
  <p><span style="position:relative;overflow:hidden">Maya<i style="position:absolute;top:30px;left:0">inline@example.com</i></span></p>
  <div style="container-type:inline-size;overflow:hidden;height:24px;margin-top:40px">Sam<i style="position:absolute;top:360px;left:500px">contained@example.com</i></div>
  <div style="will-change:scroll-position;overflow:auto;height:24px">Jo<i style="position:absolute;top:400px;left:500px">changing@example.com</i></div>
  <main style="z-index:50;background:#fff;height:160px">This week<div style="z-index:20;background:#fff;height:40px;border:1px solid #ccc"></div></main>
  <div style="position:fixed;bottom:80px;left:60px;z-index:10;pointer-events:none"><i>toast@example.com</i></div>
  <div style="position:absolute;left:800px;top:120px;width:220px"><textarea style="display:block;width:100%;height:60px;box-sizing:border-box">Ask maya@example.com</textarea><div style="margin-top:-52px;height:30px;background:#eee"></div></div>
  <div style="position:absolute;left:800px;top:220px;width:220px"><div class="tile" style="position:relative;height:60px;background:#eee"></div><i style="position:absolute;top:20px;left:10px;pointer-events:none">tile@example.com</i></div>
  <div style="position:absolute;left:800px;top:320px;width:220px"><div style="height:24px;overflow:hidden"><i>clipped@example.com</i><div style="height:60px"></div></div><div style="margin-top:-22px;height:20px;background:#eee"></div></div>
  <div dir="rtl" style="position:absolute;left:800px;top:380px;width:220px"><a class="card" data-e="card@example.com" style="position:relative"><div style="height:40px;background:#eee"></div></a></div>
  <p style="position:absolute;left:800px;top:470px;width:220px;margin:0">Booked for this class by <a class="card" data-e="wraps@example.com" style="position:relative">Maya Lopez of the studio</a></p>
  <svg style="position:fixed;bottom:40px;left:0;pointer-events:auto;z-index:20" width="400" height="36"><rect width="400" height="36" style="background:#fff;fill:none"></rect></svg>
  <div style="position:fixed;bottom:44px;left:60px;z-index:10;pointer-events:none"><i>drawn.over@example.com</i></div>
  <div style="position:fixed;bottom:10px;left:500px;width:300px;height:80px;border-radius:40px;background:#eee;z-index:30"></div>
  <div style="position:fixed;bottom:12px;left:500px;z-index:10;pointer-events:none;font-size:11px"><i>corner@example.com</i></div>
  <script>document.getElementById("menu").showPopover()</script>`,
  { head: '<style>.tile::after { content: ""; position: absolute; inset: 0; z-index: 1; } .card::after { content: attr(data-e); position: absolute; left: 0; top: 100%; white-space: nowrap; color: #f0f; }</style>' },
);

/** The same again, in what a form shows, a menu that outlives the button it came from, and words a style puts somewhere. */
const oddPlaces = page(
  "Stillpoint",
  `<h1>Members</h1><p>Morning flow, Yin and Breathwork. Twelve classes this week, and three teachers.</p>
  <div class="row">
    <div>
      <p><input value="maya.lopez" size="10"> @ <select><option>example.com</option></select></p>
      <div style="display:flex;gap:4px"><input value="sam" size="6"><span>@</span><input value="example.com" size="12"></div>
      <p><input id="typed" type="number"></p>
      <p><input type="password" placeholder="Not maya@example.com"></p>
      <p><label>Telefonnummer <input value="20314258"></label></p>
      <p><b style="color:#a0a">maya.lopez</b><i style="color:#f9f">@example.com</i></p>
      <p><a href="tel:+447700900123" style="color:#a0a">Call <i style="color:#f9f">+44 7700 900123</i></a></p>
      <p><i>+7 (4812) 12-34-56</i> <i>+44.7700900123</i> <i>(024) 3825.1234</i></p>
      <p>12/15 – 12/21, 1500 / 10000, 1.234.567, 09.00-17.00</p>
      <p style="overflow:hidden;width:90px;height:30px"><input value="free@example.com" style="position:absolute;width:160px"></p>
    </div>
    <div>
      <div style="opacity:0">Row<div id="menu" popover="manual" style="inset:auto;left:620px;top:20px;border:0"><i>menu@example.com</i></div></div>
      <p class="added" style="translate:30px 0" data-e="moved@example.com">Maya</p>
      <div id="scrolls" style="position:relative;height:70px;overflow:auto"><div style="height:600px;padding-top:150px"><p class="added" data-e="scrolled@example.com">Sam</p></div></div>
      <div style="transform:translate(20px,0);height:50px"><p class="added fixed" data-e="fixed@example.com">Jo</p></div>
      <p class="instead" data-e="instead@example.com" style="visibility:hidden">Ana</p>
      <svg width="300" height="60"><defs><text id="again" x="4" y="20" fill="#f0f">again@example.com</text></defs><use href="#again" x="20" y="20"></use></svg>
      <shut-panel style="display:block;position:relative;height:30px;overflow:hidden"><i>slotted@example.com</i></shut-panel>
    </div>
  </div>
  <section style="animation:come .1s both"><div style="position:fixed;left:700px;top:560px;width:400px;height:60px;z-index:50;background:#fff;border:1px solid #ccc">This week</div></section>
  <div style="position:fixed;left:720px;top:580px;z-index:20;pointer-events:none"><i>toast@example.com</i></div>
  <script>
    customElements.define("shut-panel", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "closed" }).innerHTML = '<div style="position:fixed;left:760px;top:500px"><slot></slot></div>'; } });
    document.getElementById("menu").showPopover();
    document.getElementById("scrolls").scrollTop = 120;
  </script>`,
  { head: `<style>.added::after { content: attr(data-e); color: #f0f; position: absolute; left: 90px; white-space: nowrap; } .fixed::after { position: fixed; top: 20px; } .instead::after { content: attr(data-e); color: #f0f; visibility: visible; } ::placeholder { color: #f0f; } @keyframes come { from { opacity: 0; } to { opacity: 1; } }</style>` },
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
/** The same in the colours many apps are written in now, over another site's part of the page. */
const modern = portal.replaceAll("background:#fff", "background:oklch(1 0 0)").replace("</main>", `<iframe src="http://127.0.0.1:PORT/frame" style="position:absolute;left:300px;top:200px;width:500px;height:300px;border:0"></iframe></main>`);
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
  "/odd": odd,
  "/odd-layers": oddLayers,
  "/odd-places": oddPlaces,
  "/dialog": dialog,
  "/portal": portal,
  "/modern": modern,
  "/beneath": beneath,
  "/moving": moving,
  "/late": late,
  "/on-top": onTop,
  "/drawing": drawing,
  "/frame": page("Frame", `<p>In a frame <i>frame@example.com</i></p>`),
  "/app": page("This week's classes", `<h1>This week's classes</h1><p>Morning flow, Yin and Breathwork.</p>`),
};
