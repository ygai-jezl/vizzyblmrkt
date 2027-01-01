/**
 * Covers the emails and phone numbers a page shows, for as long as one picture takes. Chrome puts it in
 * the page after find.js, when somebody presses Take this page (take.js), and nowhere else.
 *
 * It changes nothing of the page's own. The covers are drawn on one layer on top of everything, and the
 * layer is taken away again. By itself too, after a few seconds, if nobody comes back for it.
 *
 * Where it can't tell, it covers. So each reason here not to cover something (it's hidden, it's scrolled
 * out of its box, something is on top of it) counts only when there's no other way to read the page.
 */
(() => {
  // A page can have something of its own by this name, such as an element with this id.
  if (Object.hasOwn(globalThis, "yougrowCover")) globalThis.yougrowCover.uncover();
  const { findPrivate, withoutPrivate, saysPhone, GLUE } = globalThis.yougrowFind;

  /** The layer goes by itself after this long, whatever became of the picture. */
  const GONE_AFTER_MS = 5_000;
  /** In greys, as a screen's own colour settings change those least, and take.js looks for them in the picture. */
  const ON_LIGHT = 200;
  const ON_DARK = 92;
  const NOT_SHOWN = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link", "datalist", "audio"]);
  /** Inputs that show something other than what was typed. */
  const NOT_TYPED = new Set(["hidden", "password", "checkbox", "radio", "range", "color", "file", "image"]);
  const IN_LINE = /^(?:inline|contents|ruby)/;
  /** What's drawn as one plain box. Overflow and turning do nothing to the rest, such as a word in a line. */
  const ONE_BOX = /^(?:block|inline-block|flow-root|flex|inline-flex|grid|inline-grid|list-item|table-cell|-webkit-box|-webkit-inline-box)$/;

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

  const styleOf = (el, added) => (el.ownerDocument.defaultView ?? window).getComputedStyle(el, added);
  const px = (style, ...names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
  const shadowOf = (el) => {
    try {
      return chrome.dom.openOrClosedShadowRoot(el);
    } catch {
      return el.shadowRoot;
    }
  };
  /** What an element sits in as it's drawn: the slot it was put in, or the element its shadow belongs to. */
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host ?? null;
  const isWithin = (el, other) => {
    for (let at = el; at; at = parentOf(at)) if (at === other) return true;
    return false;
  };
  /** Some elements are only what's in them, such as a slot. This is the nearest one that is drawn itself. */
  const boxOf = (el) => {
    while (el && styleOf(el).display === "contents") el = parentOf(el);
    return el;
  };
  const isSeen = (el) => styleOf(el).visibility === "visible" && boxOf(el)?.checkVisibility({ opacityProperty: true }) !== false;
  /** In the browser's own layer over the page, where nothing of the page's can hide it or cut it off. */
  const isOnTop = (el) => el.matches(":modal, :popover-open, :fullscreen");

  /** How much of what's in an element its scrolling boxes let show. */
  const clips = new Map();
  function clipOf(el) {
    if (!el) return EVERYWHERE;
    const known = clips.get(el);
    if (known) return known;
    const style = styleOf(el);
    let outer = EVERYWHERE;
    // What's placed freely can hang outside the boxes it sits in, so only the one it's placed by counts.
    if (style.position === "absolute" && style.display !== "contents") outer = isOnTop(el) ? EVERYWHERE : clipOf(placedBy(el));
    else if (style.position !== "fixed") outer = clipOf(parentOf(el));
    const clip = both(ownClip(el, style), outer);
    clips.set(el, clip);
    return clip;
  }
  function ownClip(el, style) {
    // The page itself scrolls in the window, whatever its first elements say.
    if (!ONE_BOX.test(style.display) || el === el.ownerDocument.documentElement || el === el.ownerDocument.body) return EVERYWHERE;
    const cuts = (overflow) => overflow !== "visible" && (overflow !== "clip" || style.overflowClipMargin === "0px");
    const [across, down] = [cuts(style.overflowX), cuts(style.overflowY)];
    if (!across && !down) return EVERYWHERE;
    const r = el.getBoundingClientRect();
    return box(across ? r.left : -Infinity, down ? r.top : -Infinity, across ? r.right : Infinity, down ? r.bottom : Infinity);
  }
  /** Other styles can make an element place what's in it. One of those is passed over, which only covers more. */
  const places = (el) => {
    const style = styleOf(el);
    return style.display !== "contents" && (style.position !== "static" || (style.transform !== "none" && ONE_BOX.test(style.display)));
  };
  function placedBy(el) {
    let at = parentOf(el);
    while (at && !places(at)) at = parentOf(at);
    return at;
  }

  /** Whether something solid is on top of all of it, such as an open dialog. */
  function isUnder(el, r, place) {
    const mine = boxOf(el);
    if (!mine) return false;
    const roots = [...new Set([mine.getRootNode(), mine.ownerDocument])].filter((root) => typeof root.elementsFromPoint === "function");
    const across = Math.min(160, Math.max(3, Math.ceil((r.right - r.left) / 6)));
    const down = Math.min(40, Math.max(3, Math.ceil((r.bottom - r.top) / 6)));
    for (let i = 0; i < across; i++) {
      const x = r.left + ((r.right - r.left) * (i + 0.5)) / across;
      for (let j = 0; j < down; j++) {
        const y = r.top + ((r.bottom - r.top) * (j + 0.5)) / down;
        const covered = roots.some((root) => {
          const stack = root.elementsFromPoint(x, y);
          const at = stack.indexOf(mine);
          // What an open dialog leaves behind can't be pressed, and isn't in the stack at all.
          const over = at < 0 ? stack.filter((one) => isAbove(one, mine)) : stack.slice(0, at);
          return over.some((one) => !isWithin(mine, one) && !isWithin(one, mine) && isSolid(one) && isAt(one, x, y));
        });
        // A frame can be under something too.
        if (!covered && !(place.frame && isUnder(place.frame, place.inFrame(box(x - 1, y - 1, x + 1, y + 1)), place.outer))) return false;
      }
    }
    return true;
  }
  /** A dialog answers for the shade it puts over the rest of the page, which can be seen through, and for its round corners. */
  function isAt(el, x, y) {
    const style = styleOf(el);
    return [...el.getClientRects()].some((r) => {
      const round = Math.max(...["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"].flatMap((name) => style[name].split(" ").map((part) => (part.endsWith("%") ? Math.max(r.width, r.height) / 100 : 1) * parseFloat(part))));
      const [across, down] = [Math.min(x - r.left, r.right - x), Math.min(y - r.top, r.bottom - y)];
      return across >= 0 && down >= 0 && (across >= round || down >= round);
    });
  }
  function isSolid(el) {
    const own = styleOf(el);
    // A drawing's shapes can be given a background, and never show it.
    if (!/^rgb\(/.test(own.backgroundColor) || own.backgroundClip !== "border-box" || !ONE_BOX.test(own.display) || el.namespaceURI !== document.documentElement.namespaceURI) return false;
    for (let at = el; at; at = parentOf(at)) {
      const style = styleOf(at);
      if (style.opacity !== "1" || style.mixBlendMode !== "normal" || style.filter !== "none" || style.maskImage !== "none" || style.clipPath !== "none") return false;
    }
    return true;
  }
  /** Whether one is drawn over another wherever they meet: it's in the browser's own layer on top, or in a higher one of the page's. */
  function isAbove(one, other) {
    const [least] = levelOf(one);
    return least > 0 && least > levelOf(other)[1];
  }
  /** The outermost layer an element is part of, as the least and the most that can be. */
  function levelOf(el) {
    let [least, most] = [0, 0];
    for (let at = el; at && at !== at.ownerDocument.documentElement; at = parentOf(at)) {
      if (isOnTop(at)) return [Infinity, Infinity];
      const s = styleOf(at);
      if (s.display === "contents") continue;
      const level = s.zIndex === "auto" ? 0 : Number(s.zIndex);
      if (s.position !== "static" && s.zIndex !== "auto") [least, most] = [level, level];
      else if (/^(fixed|sticky)$/.test(s.position)) [least, most] = [0, 0];
      // The rest starts a layer of its own only on some elements: a z-index needs a flex or a grid around it.
      else if (s.zIndex !== "auto" || s.opacity !== "1" || s.isolation === "isolate" || s.mixBlendMode !== "normal" || s.willChange !== "auto" || s.contain !== "none" || s.containerType !== "normal" || [s.transform, s.translate, s.scale, s.rotate, s.filter, s.backdropFilter, s.perspective, s.clipPath, s.maskImage, s.offsetPath, s.viewTransitionName].some((v) => v && v !== "none")) [least, most] = [Math.min(least, level, 0), Math.max(most, level, 0)];
    }
    return [least, most];
  }

  /** Turned, flipped or seen at an angle, so what's in it isn't where a plain sum says. */
  function isTurned(el) {
    for (let at = el; at; at = parentOf(at)) {
      const s = styleOf(at);
      const { is2D, a, b, c, d } = new DOMMatrixReadOnly(s.transform);
      if (!is2D || Math.abs(b) + Math.abs(c) > 1e-6 || a < 0 || d < 0 || s.scale.includes("-") || [s.rotate, s.offsetPath, s.perspective].some((v) => v !== "none")) return true;
    }
    return false;
  }

  // ---- Words a style sheet adds ----

  /** What `content` says: "@" attr(data-site), without a picture's address or the words for a screen reader. */
  function wordsIn(content, el) {
    if (!/["(]/.test(content)) return "";
    let out = "";
    for (const [part, quoted, name] of content.replace(/url\((?:"(?:[^"\\]|\\.)*"|[^)]*)\)/g, "").matchAll(/"((?:[^"\\]|\\.)*)"|attr\(\s*([\w-]+)[^)]*\)|\//gs)) {
      if (part === "/") break;
      out += quoted === undefined ? (el.getAttribute(name) ?? "") : quoted.replace(/\\(.)/gs, "$1");
    }
    return out;
  }
  const pen = document.createElement("canvas").getContext("2d");
  /** About how wide words are drawn, and never less than that. */
  function lengthOf(text, style) {
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return pen.measureText(text).width * 1.15 + text.length * Math.max(0, px(style, "letterSpacing")) + px(style, "fontSize");
  }
  /** Where those words are. The page can't be asked, so it's worked out, and with room to spare. */
  function areaOf(el, style, text) {
    const long = lengthOf(text, style);
    const line = 1.5 * px(style, "fontSize");
    if (!/^(absolute|fixed)$/.test(style.position)) {
      const [x, y] = style.position === "relative" ? [px(style, "left"), px(style, "top")] : [0, 0];
      const own = boxOf(el)?.getClientRects() ?? [];
      return [...own].map((r) => box(Math.min(r.left, r.right - long) + Math.min(0, x), r.top + Math.min(0, y), Math.max(r.right, r.left + long) + Math.max(0, x), Math.max(r.bottom, r.top + line) + Math.max(0, y)));
    }
    const holder = style.position === "fixed" ? null : places(el) ? el : placedBy(el);
    const r = holder?.getBoundingClientRect() ?? { left: style.position === "fixed" ? 0 : -scrollX, top: style.position === "fixed" ? 0 : -scrollY, width: 0 };
    const scale = (holder?.offsetWidth && r.width / holder.offsetWidth) || 1;
    const wide = Math.max(px(style, "width") + px(style, "paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"), px(style, "width") ? 0 : long);
    const high = Math.max(line, px(style, "height") + px(style, "paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"));
    const [left, top] = [px(style, "left", "marginLeft") + (holder?.clientLeft ?? 0), px(style, "top", "marginTop") + (holder?.clientTop ?? 0)];
    const [midX, midY] = style.transformOrigin.split(" ").map(parseFloat);
    const turned = new DOMMatrixReadOnly(style.transform);
    const corners = [[0, 0], [wide, 0], [0, high], [wide, high]].map(([x, y]) => turned.transformPoint({ x: x - midX, y: y - midY }));
    const room = [style.translate, style.scale, style.rotate].some((v) => v !== "none") ? Math.max(wide, high) : 0;
    const [xs, ys] = [corners.map(({ x, w }) => x / w + midX), corners.map(({ y, w }) => y / w + midY)];
    return [box(r.left + (left + Math.min(...xs) - room) * scale, r.top + (top + Math.min(...ys) - room) * scale, r.left + (left + Math.max(...xs) + room) * scale, r.top + (top + Math.max(...ys) + room) * scale)];
  }

  /** Everything on show that has to be covered, and what somebody should know about the rest. */
  function look() {
    clips.clear();
    const found = [];
    const notes = new Set();
    const view = box(0, 0, innerWidth, innerHeight);
    /** What to look through once the whole page is read, and it's known whether it shows phone numbers. */
    const checks = [];
    let phones = false;

    /** One document: the page's own, or one in a frame of the same site, and where its window starts. */
    function read(doc, place) {
      // All it says, one element after the other, and where each stretch of it is.
      const said = [];
      const stretches = [];
      let length = 0;
      let last = "\n";
      const add = (text) => {
        said.push(text);
        length += text.length;
        last = text.at(-1);
      };
      /** Where one element ends and another begins: find.js says what the two signs mean. */
      const edge = (apart) => {
        if (apart ? last !== "\n" : !/\s/.test(last) && last !== GLUE) add(apart ? "\n" : GLUE);
      };
      /** `where` is the text the words are in, or a way to cover them. */
      function say(text, where) {
        for (const { 0: part, index } of text.matchAll(/\s+|\S+/g)) {
          const space = /\s/.test(part[0]);
          if (space && /\s/.test(last)) continue;
          let now = stretches.at(-1);
          if (now?.where !== where || now.to !== length || now.offset + now.to - now.from !== index) stretches.push((now = { from: length, to: length, where, offset: index }));
          add(space ? " " : part);
          now.to = length;
        }
      }
      function markWords(start, end) {
        let [i, high] = [0, stretches.length];
        while (i < high) {
          const middle = (i + high) >> 1;
          if (stretches[middle].to <= start) i = middle + 1;
          else high = middle;
        }
        for (; i < stretches.length && stretches[i].from < end; i++) {
          const { from, to, where, offset } = stretches[i];
          if (typeof where === "function") {
            where();
            continue;
          }
          const range = doc.createRange();
          range.setStart(where, offset + Math.max(0, start - from));
          range.setEnd(where, offset + Math.min(to, end) - from);
          const el = parentOf(where);
          const shadows = [...styleOf(el).textShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map(([, x, y]) => [Number(x), Number(y)]);
          for (const r of range.getClientRects()) {
            mark(el, r);
            // A shadow a few dots away is under the cover. One further off can be read by itself.
            for (const [x, y] of shadows) if (Math.hypot(x, y) > 2) mark(el, box(r.left + x, r.top + y, r.right + x, r.bottom + y), { placed: true });
          }
        }
      }

      function mark(el, r, { grow = 2, clip = clipOf(el), placed = false } = {}) {
        if (!isSeen(el)) return;
        const clipped = both(r, clip);
        if (!shows(clipped)) return;
        const seen = both(place.toTop(clipped), view);
        // Hit testing knows what's in the window, and nothing of words a style sheet put somewhere.
        if (!shows(seen) || (!placed && isUnder(el, place.fromTop(seen), place))) return;
        const [red, green, blue] = (styleOf(el).color.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
        found.push({ ...seen, grow, light: 0.299 * red + 0.587 * green + 0.114 * blue < 140 });
      }

      function visit(node) {
        if (node.nodeType === Node.TEXT_NODE) return say(node.data, node);
        if (node.nodeType !== Node.ELEMENT_NODE || node === layer || NOT_SHOWN.has(node.localName)) return;
        const style = styleOf(node);
        if (style.display === "none") return;
        const apart = !IN_LINE.test(style.display) || node.localName === "br";
        edge(apart);
        if (/^(input|textarea|select)$/.test(node.localName)) field(node);
        else if (/^(iframe|frame|embed)$/.test(node.localName) || (node.localName === "object" && !node.childNodes.length)) frame(node);
        else {
          if (node.localName === "canvas") drawn(node);
          if (node.localName === "object") frame(node);
          // A picture that didn't load shows its words.
          if (node.localName === "img" && !node.naturalWidth) say(node.alt, () => mark(node, node.getBoundingClientRect(), { grow: 0 }));
          if (style.display === "list-item") bullet(node, style);
          added(node, "::before");
          const shadow = shadowOf(node);
          const assigned = node.localName === "slot" ? node.assignedNodes() : [];
          for (const child of shadow ? shadow.childNodes : assigned.length ? assigned : node.childNodes) visit(child);
          added(node, "::after");
          if (node.localName === "a" && /^tel:/i.test(node.getAttribute("href") ?? "") && /\p{Nd}/u.test(node.textContent)) checks.push(() => dialled(node));
        }
        edge(apart);
      }
      function dialled(link) {
        const range = doc.createRange();
        range.selectNodeContents(link);
        for (const r of [...link.getClientRects(), ...range.getClientRects()]) mark(link, r);
      }

      function added(el, which) {
        const style = styleOf(el, which);
        const text = wordsIn(style.content, el);
        if (!text.trim() || style.display === "none" || style.visibility !== "visible" || style.opacity === "0") return;
        const apart = !IN_LINE.test(style.display);
        edge(apart);
        say(text, () => {
          const placed = /^(absolute|fixed)$/.test(style.position);
          const clip = !placed ? clipOf(el) : style.position === "fixed" ? EVERYWHERE : clipOf(places(el) ? el : placedBy(el));
          for (const r of areaOf(el, style, text)) mark(el, r, { clip, placed });
        });
        edge(apart);
      }
      /** The mark before an item in a list can be words too, and it's drawn beside the item. */
      function bullet(el, style) {
        const text = wordsIn(styleOf(el, "::marker").content, el) || wordsIn(style.listStyleType, el);
        if (!text.trim()) return;
        say(text, () => {
          const [r, long] = [el.getBoundingClientRect(), lengthOf(text, style)];
          const first = { top: r.top, bottom: Math.min(r.bottom, r.top + 3 * px(style, "fontSize")) };
          const within = style.listStylePosition === "inside";
          const atRight = style.direction === "rtl";
          mark(el, { ...first, left: atRight ? r.right - (within ? long : 0) : r.left - (within ? 0 : long), right: atRight ? r.right + (within ? 0 : long) : r.left + (within ? long : 0) }, { clip: clipOf(parentOf(el)) });
        });
        edge(true);
      }

      function field(el) {
        if (el.localName === "input" && NOT_TYPED.has(el.type)) return;
        const listed = el.localName === "select" && (el.multiple || el.size > 1);
        const typed = el.localName !== "select" ? el.value : listed ? [...el.querySelectorAll("optgroup, option")].map((o) => o.label).join("\n") : [...el.selectedOptions].map((o) => o.label).join("\n");
        const shown = typed.trim() ? typed : (el.placeholder ?? "");
        if (!shown.trim()) return;
        // What it's for: <input name="workPhone">, or a label that says so.
        const names = [el.name, el.id, el.getAttribute("aria-label") ?? "", el.placeholder ?? "", ...[...(el.labels ?? [])].map((label) => label.textContent)].map((name) => name.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").replace(/[_\d-]/g, " "));
        const dials = el.inputMode === "tel" || names.some(saysPhone);
        const meant = typed.trim() && (/^(email|tel)$/.test(el.type) || /\b(email|tel)/.test(el.getAttribute("autocomplete") ?? "") || (dials && (typed.match(/\p{Nd}/gu)?.length ?? 0) >= 4));
        checks.push(() => {
          if (meant || findPrivate(shown, { phones: phones || dials }).length) mark(el, el.getBoundingClientRect(), { grow: 0, clip: clipOf(parentOf(el)) });
        });
      }
      /** One of the same site is read like the page. Nobody can look inside another's, so all of it is covered. */
      function frame(el) {
        let inner = null;
        try {
          inner = el.contentDocument;
        } catch {}
        // What's in an object is shown only when what it's for isn't.
        if (!inner && el.localName === "object" && el.textContent.trim() && !el.data) return;
        const r = el.getBoundingClientRect();
        const turned = inner?.documentElement && isTurned(el);
        if (!inner?.documentElement || turned) {
          const before = found.length;
          mark(el, r, { grow: 0 });
          if (found.length > before) notes.add(turned ? "turned" : "frame");
          return;
        }
        if (!isSeen(el)) return;
        const style = styleOf(el);
        const [across, down] = [el.offsetWidth ? r.width / el.offsetWidth : 1, el.offsetHeight ? r.height / el.offsetHeight : 1];
        const [left, top] = [r.left + px(style, "borderLeftWidth", "paddingLeft") * across, r.top + px(style, "borderTopWidth", "paddingTop") * down];
        const inFrame = (b) => box(left + b.left * across, top + b.top * down, left + b.right * across, top + b.bottom * down);
        read(inner, {
          frame: el,
          outer: place,
          inFrame,
          toTop: (b) => place.toTop(both(inFrame(b), both(box(r.left, r.top, r.right, r.bottom), clipOf(el)))),
          fromTop: (b) => {
            const at = place.fromTop(b);
            return box((at.left - left) / across, (at.top - top) / down, (at.right - left) / across, (at.bottom - top) / down);
          },
        });
      }
      /** Words in a drawing can't be read, and some apps are one big drawing. */
      function drawn(el) {
        const seen = both(place.toTop(el.getBoundingClientRect()), view);
        if (shows(seen) && isSeen(el) && (seen.right - seen.left) * (seen.bottom - seen.top) > (view.right * view.bottom) / 8) notes.add("drawing");
      }

      visit(doc.documentElement);
      const words = said.join("");
      phones ||= saysPhone(words);
      checks.push(() => {
        for (const [start, end] of findPrivate(words, { phones })) markWords(start, end);
      });
    }

    const same = (b) => b;
    read(document, { toTop: same, fromTop: same });
    for (const check of checks) check();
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
