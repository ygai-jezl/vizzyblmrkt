/**
 * Covers the emails and phone numbers a page shows, for as long as one picture takes. Chrome puts it in
 * the page after find.js, when somebody presses Take this page (take.js), and nowhere else.
 *
 * It changes nothing of the page's own. The covers are drawn on one layer on top of everything, and the
 * layer is taken away again. By itself too, after a few seconds, if nobody comes back for it.
 *
 * Where it can't tell, it covers.
 */
(() => {
  globalThis.yougrowCover?.uncover();
  const { findPrivate, withoutPrivate } = globalThis.yougrowFind;

  /** The layer goes by itself after this long, whatever became of the picture. */
  const GONE_AFTER_MS = 5_000;
  /** In greys, as a screen's own colour settings change those least, and take.js looks for them in the picture. */
  const ON_LIGHT = 200;
  const ON_DARK = 92;
  const NOT_SHOWN = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link", "datalist", "audio"]);
  /** Inputs that show something other than what was typed. */
  const NOT_TYPED = new Set(["hidden", "password", "checkbox", "radio", "range", "color", "file", "image"]);

  let layer = null;
  let covers = [];
  let timer = 0;

  // ---- Rectangles, all in the top window's own measure ----

  const box = (left, top, right, bottom) => ({ left, top, right, bottom });
  const both = (a, b) => box(Math.max(a.left, b.left), Math.max(a.top, b.top), Math.min(a.right, b.right), Math.min(a.bottom, b.bottom));
  const shows = (r) => r.right - r.left >= 2 && r.bottom - r.top >= 2;
  const inside = (r, cover) => r.left >= cover.left - 1 && r.top >= cover.top - 1 && r.right <= cover.right + 1 && r.bottom <= cover.bottom + 1;
  const EVERYWHERE = box(-Infinity, -Infinity, Infinity, Infinity);

  // ---- The page ----

  const styleOf = (el) => (el.ownerDocument.defaultView ?? window).getComputedStyle(el);
  const shadowOf = (el) => {
    try {
      return chrome.dom.openOrClosedShadowRoot(el);
    } catch {
      return el.shadowRoot;
    }
  };
  /** What an element sits in as it's drawn: the slot it was put in, or the element its shadow belongs to. */
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host ?? null;
  const isSeen = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true });

  /** How much of what's in an element its scrolling boxes let show. One it can't be sure of lets everything. */
  const clips = new Map();
  function clipOf(el) {
    if (!el) return EVERYWHERE;
    const known = clips.get(el);
    if (known) return known;
    const style = styleOf(el);
    const own = [style.overflowX, style.overflowY].every((o) => o === "visible") ? EVERYWHERE : innerBox(el);
    let outer = EVERYWHERE;
    // What's placed freely can hang outside the boxes it sits in, so only the one it's placed by counts.
    if (style.position === "absolute") outer = clipOf(placedBy(el));
    else if (style.position !== "fixed") outer = clipOf(parentOf(el));
    const clip = both(own, outer);
    clips.set(el, clip);
    return clip;
  }
  function placedBy(el) {
    let at = parentOf(el);
    while (at) {
      const style = styleOf(at);
      if (style.position !== "static" || style.transform !== "none" || style.filter !== "none" || style.perspective !== "none" || style.contain !== "none" || style.willChange !== "auto" || style.containerType !== "normal") return at;
      at = parentOf(at);
    }
    return null;
  }
  function innerBox(el) {
    // The page itself scrolls in the window, whatever its first elements say.
    if (el === el.ownerDocument.documentElement || el === el.ownerDocument.body) return EVERYWHERE;
    const r = el.getBoundingClientRect();
    return box(r.left, r.top, r.right, r.bottom);
  }

  /** Whether something solid is on top of all of it, such as an open dialog. Only when that's certain. */
  function isUnder(el, r, place) {
    const roots = [...new Set([el.getRootNode(), el.ownerDocument])].filter((root) => typeof root.elementsFromPoint === "function");
    const across = Math.min(20, Math.max(3, Math.ceil((r.right - r.left) / 16)));
    for (let i = 0; i < across; i++) {
      const x = r.left + ((r.right - r.left) * (i + 0.5)) / across;
      for (const part of [0.2, 0.5, 0.8]) {
        const y = r.top + (r.bottom - r.top) * part;
        const covered = roots.some((root) => {
          const stack = root.elementsFromPoint(x, y);
          const mine = stack.indexOf(el);
          // What an open dialog leaves behind can't be pressed, and isn't in the stack at all.
          const over = mine < 0 ? stack.filter((one) => isAbove(one, el)) : stack.slice(0, mine);
          return over.some((one) => !one.contains(el) && !el.contains(one) && isAt(one, x, y) && isSolid(one));
        });
        // A frame can be under something too.
        if (!covered && !(place.frame && isUnder(place.frame, place.inFrame(box(x - 1, y - 1, x + 1, y + 1)), place.outer))) return false;
      }
    }
    return true;
  }
  /** A dialog answers for the shade it puts over the rest of the page, which can be seen through. */
  const isAt = (el, x, y) => [...el.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  function isSolid(el) {
    const colour = styleOf(el).backgroundColor;
    if (!/^rgb\(/.test(colour)) return false;
    for (let at = el; at; at = parentOf(at)) {
      const style = styleOf(at);
      if (style.opacity !== "1" || style.mixBlendMode !== "normal" || style.filter !== "none" || style.maskImage !== "none" || style.clipPath !== "none") return false;
    }
    return true;
  }
  /** Whether one is drawn over another wherever they meet: it's in the browser's own top layer, or in a higher one of the page's. */
  function isAbove(one, other) {
    const [first, second] = [levelOf(one), levelOf(other)];
    return first > second && first > 0;
  }
  /** The outermost layer an element is part of. */
  function levelOf(el) {
    let level = 0;
    for (let at = el; at && at !== at.ownerDocument.documentElement; at = parentOf(at)) {
      if (at.matches(":modal, :popover-open, :fullscreen")) return Infinity;
      const s = styleOf(at);
      if (s.zIndex !== "auto") level = Number(s.zIndex);
      else if (/^(fixed|sticky)$/.test(s.position) || s.opacity !== "1" || s.isolation === "isolate" || s.mixBlendMode !== "normal" || s.willChange !== "auto" || s.contain !== "none" || s.containerType !== "normal" || [s.transform, s.translate, s.scale, s.rotate, s.filter, s.backdropFilter, s.perspective, s.clipPath, s.maskImage, s.offsetPath, s.viewTransitionName].some((v) => v && v !== "none")) level = 0;
    }
    return level;
  }

  /** Everything on show that has to be covered, and what somebody should know about the rest. */
  function look() {
    clips.clear();
    const found = [];
    const notes = new Set();
    const view = box(0, 0, innerWidth, innerHeight);

    /** One document: the page's own, or one in a frame of the same site, and where its window starts. */
    function read(doc, place) {
      let words = "";
      let at = [];
      const flush = () => {
        for (const [start, end] of findPrivate(words)) markWords(at.slice(start, end));
        words = "";
        at = [];
      };
      const say = (char, node, offset) => {
        const space = /\s/.test(char);
        if (space && (!words || words.endsWith(" "))) return;
        words += space ? " " : char;
        at.push(node && { node, offset });
      };

      function mark(el, r, grow = 2) {
        if (!isSeen(el)) return;
        const clipped = both(r, clipOf(el));
        if (!shows(clipped) || isUnder(el, clipped, place)) return;
        const seen = both(place.toTop(clipped), view);
        if (!shows(seen)) return;
        const [red, green, blue] = (styleOf(el).color.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
        found.push({ ...seen, grow, light: 0.299 * red + 0.587 * green + 0.114 * blue < 140 });
      }
      function markWords(chars) {
        const parts = [];
        for (const char of chars.filter(Boolean)) {
          const last = parts.at(-1);
          if (last?.node === char.node) last.end = char.offset + 1;
          else parts.push({ node: char.node, start: char.offset, end: char.offset + 1 });
        }
        for (const { node, start, end } of parts) {
          const range = doc.createRange();
          range.setStart(node, start);
          range.setEnd(node, end);
          for (const r of range.getClientRects()) mark(parentOf(node), r);
        }
      }

      function visit(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          for (let i = 0; i < node.data.length; i++) say(node.data[i], node, i);
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || node === layer || NOT_SHOWN.has(node.localName)) return;
        const style = styleOf(node);
        if (style.display === "none") return;
        const inLine = /^(inline|contents|ruby)/.test(style.display);
        if (!inLine || node.localName === "br") flush();
        else if (/^inline-/.test(style.display)) say(" ");

        if (/^(input|textarea|select)$/.test(node.localName)) field(node);
        else if (/^(iframe|frame|object|embed)$/.test(node.localName)) frame(node);
        else {
          if (node.localName === "canvas") drawn(node);
          written(node);
          const shadow = shadowOf(node);
          const assigned = node.localName === "slot" ? node.assignedNodes() : [];
          for (const child of shadow ? shadow.childNodes : assigned.length ? assigned : node.childNodes) visit(child);
          if (node.localName === "a" && /^tel:/i.test(node.getAttribute("href") ?? "") && /\p{Nd}/u.test(node.textContent)) for (const r of node.getClientRects()) mark(node, r);
        }

        if (!inLine) flush();
        else if (/^inline-/.test(style.display)) say(" ");
      }

      /** Words a style sheet adds, which aren't in the page's own. */
      function written(el) {
        for (const which of ["::before", "::after"]) {
          const content = (el.ownerDocument.defaultView ?? window).getComputedStyle(el, which).content;
          if (content.length > 8 && findPrivate(content.replace(/^"|"$/g, "")).length) for (const r of el.getClientRects()) mark(el, r);
        }
      }
      function field(el) {
        if (el.localName === "input" && NOT_TYPED.has(el.type)) return;
        const typed = el.localName === "select" ? [...(el.multiple || el.size > 1 ? el.options : el.selectedOptions)].map((o) => o.text).join("\n") : el.value;
        if (!typed.trim()) return;
        const meant = /^(email|tel)$/.test(el.type) || /\b(email|tel)/.test(el.getAttribute("autocomplete") ?? "");
        if (meant || findPrivate(typed).length) mark(el, el.getBoundingClientRect(), 0);
      }
      /** One of the same site is read like the page. Nobody can look inside another's, so all of it is covered. */
      function frame(el) {
        let inner = null;
        try {
          inner = el.contentDocument;
        } catch {}
        const r = el.getBoundingClientRect();
        if (!inner?.documentElement) {
          const before = found.length;
          mark(el, r, 0);
          if (found.length > before) notes.add("frame");
          return;
        }
        if (!isSeen(el)) return;
        const style = styleOf(el);
        const px = (...names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
        const [across, down] = [el.offsetWidth ? r.width / el.offsetWidth : 1, el.offsetHeight ? r.height / el.offsetHeight : 1];
        const [left, top] = [r.left + px("borderLeftWidth", "paddingLeft") * across, r.top + px("borderTopWidth", "paddingTop") * down];
        const inFrame = (b) => box(left + b.left * across, top + b.top * down, left + b.right * across, top + b.bottom * down);
        read(inner, { frame: el, outer: place, inFrame, toTop: (b) => place.toTop(both(inFrame(b), both(box(r.left, r.top, r.right, r.bottom), clipOf(el)))) });
      }
      /** Words in a drawing can't be read, and some apps are one big drawing. */
      function drawn(el) {
        const seen = both(place.toTop(el.getBoundingClientRect()), view);
        if (shows(seen) && isSeen(el) && (seen.right - seen.left) * (seen.bottom - seen.top) > (view.right * view.bottom) / 8) notes.add("drawing");
      }

      visit(doc.documentElement);
      flush();
    }

    read(document, { toTop: (b) => b });
    return { found, notes: [...notes] };
  }

  // ---- The layer ----

  /** Nothing in the page's own styles can reach these. */
  const dress = (el, styles) => {
    for (const [name, value] of Object.entries({ all: "initial", ...styles })) el.style.setProperty(name, value, "important");
    return el;
  };

  function draw(found) {
    layer = dress(document.createElement("div"), { display: "block", position: "fixed", inset: "0", width: "100vw", height: "100vh", "max-width": "none", "max-height": "none", margin: "0", border: "0", padding: "0", overflow: "visible", background: "transparent", "pointer-events": "none", "z-index": "2147483647" });
    layer.popover = "manual";
    layer.setAttribute("aria-hidden", "true");
    const on = layer.attachShadow({ mode: "closed" });
    // A page that puts a shade behind its dialogs would put one behind this too.
    const noShade = new CSSStyleSheet();
    noShade.replaceSync(":host::backdrop { display: none !important; }");
    on.adoptedStyleSheets = [noShade];
    document.documentElement.append(layer);
    layer.showPopover();
    // A page can be zoomed, or sit in something that moves it, so the layer is measured and not assumed.
    const ruler = dress(document.createElement("div"), { position: "absolute", left: "0", top: "0", width: "100px", height: "100px" });
    on.append(ruler);
    const zero = ruler.getBoundingClientRect();
    ruler.remove();
    const scale = zero.width / 100 || 1;
    covers = found.map(({ left, top, right, bottom, grow, light }) => {
      const shade = light ? ON_LIGHT : ON_DARK;
      const el = dress(document.createElement("div"), {
        position: "absolute",
        left: `${(left - grow - zero.left) / scale}px`,
        top: `${(top - grow / 2 - zero.top) / scale}px`,
        width: `${(right - left + 2 * grow) / scale}px`,
        height: `${(bottom - top + grow) / scale}px`,
        background: `rgb(${shade}, ${shade}, ${shade})`,
        "border-radius": `${3 / scale}px`,
        "forced-color-adjust": "none",
      });
      on.append(el);
      return { el, shade };
    });
  }
  const whereCovers = () =>
    covers.map(({ el, shade }) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, shade };
    });

  /** Once the covers are on the screen, or never: a tab nobody is looking at draws nothing. */
  const drawnOnScreen = () =>
    new Promise((done) => {
      const late = setTimeout(() => done(false), 1_500);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            clearTimeout(late);
            done(true);
          }, 80),
        ),
      );
    });

  function uncover() {
    clearTimeout(timer);
    layer?.remove();
    layer = null;
    covers = [];
  }

  /** Covers everything there is, and answers once it's on the screen. */
  async function cover() {
    uncover();
    const { found, notes } = look();
    timer = setTimeout(uncover, GONE_AFTER_MS);
    draw(found);
    const ready = await drawnOnScreen();
    return { ready, notes, covers: whereCovers(), title: withoutPrivate(document.title).slice(0, 200), width: innerWidth / (visualViewport?.scale ?? 1), height: innerHeight / (visualViewport?.scale ?? 1) };
  }

  /** After the picture: whether everything there is to cover was under a cover all along. */
  function held() {
    if (!layer?.matches(":popover-open")) return false;
    const now = whereCovers();
    return look().found.every((r) => now.some((c) => inside(r, c)));
  }

  globalThis.yougrowCover = { cover, held, uncover };
})();
