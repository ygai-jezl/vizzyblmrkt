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
  /** Inputs that show no words. */
  const NO_WORDS = new Set(["hidden", "checkbox", "radio", "range", "color"]);
  /** A smaller drawing than this is a line in a table, or a loading sign, and has no words in it. */
  const DRAWING_MIN = 120 * 60;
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
  /** What is left of one once another is cut out of it. */
  const without = (r, cut) => {
    const hole = both(r, cut);
    if (hole.right <= hole.left || hole.bottom <= hole.top) return [r];
    return [box(r.left, r.top, r.right, hole.top), box(r.left, hole.bottom, r.right, r.bottom), box(r.left, hole.top, hole.left, hole.bottom), box(hole.right, hole.top, r.right, hole.bottom)].filter((part) => part.right > part.left && part.bottom > part.top);
  };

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
  /** The slot each element was put in, as an element in a closed shadow's slot doesn't say. */
  const slots = new WeakMap();
  /** What an element sits in as it's drawn: the slot it was put in, or the element its shadow belongs to. */
  const parentOf = (node) => node.assignedSlot ?? slots.get(node) ?? node.parentElement ?? node.getRootNode().host ?? null;
  const isWithin = (el, other) => {
    for (let at = el; at; at = parentOf(at)) if (at === other) return true;
    return false;
  };
  /** Some elements are only what's in them, such as a slot. This is the nearest one that is drawn itself. */
  const boxOf = (el) => {
    while (el && styleOf(el).display === "contents") el = parentOf(el);
    return el;
  };
  /** In the browser's own layer over the page, where nothing of the page's can hide it, turn it or cut it off. */
  const isOnTop = (el) => el.matches(":modal, :popover-open, :fullscreen");
  /** An element, and everything around it that changes how it's drawn. */
  function* around(el) {
    for (let at = el; at; at = isOnTop(at) ? null : parentOf(at)) yield at;
  }
  /** `style` is for words a style sheet adds, which can be seen when what they're added to can't. */
  const isSeen = (el, style = styleOf(el)) => {
    if (style.visibility !== "visible" || boxOf(el)?.checkVisibility() === false) return false;
    for (const at of around(el)) {
      const s = styleOf(at);
      if (s.opacity === "0" && s.display !== "contents") return false;
    }
    return true;
  };
  /** How much larger than its own measure an element is drawn. */
  const scaleOf = (el) => (el?.offsetWidth && el.getBoundingClientRect().width / el.offsetWidth) || 1;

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

  /**
   * The parts of a stretch of the page that can be seen, in the top window's own measure: all of it, less
   * what's under something solid, such as an open dialog.
   */
  function seenOf(el, r, place) {
    const mine = boxOf(el);
    const solids = mine ? solidsOver(mine, r) : [];
    let parts = [r];
    for (const solid of solids) parts = parts.flatMap((part) => without(part, solid));
    parts = parts.length > 60 ? [r] : parts.filter(shows);
    // A frame can be under something too.
    return place.frame ? parts.flatMap((part) => seenOf(place.frame, place.inFrame(part), place.outer)) : parts;
  }
  function solidsOver(mine, r) {
    const roots = [...new Set([mine.getRootNode(), mine.ownerDocument])].filter((root) => typeof root.elementsFromPoint === "function");
    const across = Math.min(80, Math.max(3, Math.ceil((r.right - r.left) / 6)));
    const down = Math.min(40, Math.max(3, Math.ceil((r.bottom - r.top) / 6)));
    const points = [];
    /** What lies over it somewhere, and what is at a place where it can't be pressed itself, as an open dialog leaves the page. */
    const [over, perhaps] = [new Set(), new Set()];
    for (let i = 0; i < across; i++) {
      const x = r.left + ((r.right - r.left) * (i + 0.5)) / across;
      for (let j = 0; j < down; j++) {
        const y = r.top + ((r.bottom - r.top) * (j + 0.5)) / down;
        const stacks = roots.map((root) => root.elementsFromPoint(x, y));
        for (const stack of stacks) {
          const at = stack.indexOf(mine);
          for (const one of at < 0 ? stack : stack.slice(0, at)) (at < 0 ? perhaps : over).add(one);
        }
        points.push({ x, y, stacks });
      }
    }
    for (const one of perhaps) if (!over.has(one) && isAbove(one, mine)) over.add(one);
    /** Something can be over its edge and under its words, such as a button pulled up behind a field. Once under is enough to leave it out. */
    const isOver = (one, { stacks }) => stacks.some((stack) => stack.includes(one)) && !stacks.some((stack) => stack.includes(mine) && stack.lastIndexOf(one) > stack.indexOf(mine));
    const isIn = ({ x, y }, part) => x > part.left && x < part.right && y > part.top && y < part.bottom;
    /**
     * Chrome's answer leaves out the words in a field, or in a box that cuts off what's in it, and those
     * show over a plain box behind them. So only something in a layer of its own hides them.
     */
    const hides = (one) => {
      let isCut = /^(input|textarea|select|iframe|frame|embed|object|img)$/.test(mine.localName);
      for (let at = mine; !isCut && at && !isWithin(one, at); at = parentOf(at)) isCut = ownClip(at, styleOf(at)) !== EVERYWHERE;
      if (!isCut) return true;
      for (const at of around(one)) {
        if (isWithin(mine, at)) return false;
        if (isOnTop(at) || isLayer(at, mine)) return true;
      }
      return false;
    };
    return [...over]
      .filter((one) => !isWithin(mine, one) && !isWithin(one, mine) && isSolid(one) && hides(one))
      .flatMap((one) => solidParts(one).filter((part) => points.every((point) => !isIn(point, part) || isOver(one, point))));
  }
  /** Whether an element is drawn whole, and after the words of a plain one it lies over. */
  function isLayer(at, mine) {
    const s = styleOf(at);
    if (s.position !== "static") return true;
    const holder = boxOf(parentOf(at));
    if (holder && /flex|grid/.test(styleOf(holder).display)) {
      if (s.zIndex !== "auto") return true;
      // Two steps in one place: the later one is on top, unless they were given another order.
      const where = mine.compareDocumentPosition(at);
      if (where & Node.DOCUMENT_POSITION_FOLLOWING && !(where & Node.DOCUMENT_POSITION_DISCONNECTED) && [...holder.children].every((one) => styleOf(one).order === "0")) return true;
    }
    return ONE_BOX.test(s.display) && ([s.transform, s.translate, s.scale].some((v) => v && v !== "none") || s.isolation === "isolate" || /transform|opacity/.test(s.willChange) || /paint|layout|strict|content/.test(s.contain));
  }
  /** Where something solid is solid: its boxes, without their round corners, or those of a box that cuts it off. */
  function solidParts(el) {
    const clip = clipOf(el);
    const corners = [...around(el)].filter((at) => at === el || ownClip(at, styleOf(at)) !== EVERYWHERE);
    const round = Math.max(...corners.map((at) => roundOf(at) * Math.max(1, scaleOf(at))));
    return [...el.getClientRects()].flatMap((r) => {
      const all = both(r, clip);
      return [box(all.left + round, all.top, all.right - round, all.bottom), box(all.left, all.top + round, all.right, all.bottom - round)].filter((part) => part.right > part.left && part.bottom > part.top);
    });
  }
  function roundOf(el) {
    const style = styleOf(el);
    const { offsetWidth: wide = 0, offsetHeight: high = 0 } = el;
    return Math.max(...["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"].flatMap((name) => style[name].split(" ").map((part) => (part.endsWith("%") ? (Math.max(wide, high) * parseFloat(part)) / 100 : Math.min(parseFloat(part), wide, high)))));
  }
  /** Chrome says a colour the way it was written, rgb(…) or oklch(…), and after a "/" how much shows through. */
  const showsThrough = (color) => /^rgba|\/|transparent/.test(color);
  function isSolid(el) {
    const own = styleOf(el);
    // A drawing's shapes can be given a background, and never show it. A fieldset's stops short of its top.
    if (el.localName === "fieldset" || showsThrough(own.backgroundColor) || own.backgroundClip !== "border-box" || !ONE_BOX.test(own.display) || el.namespaceURI !== document.documentElement.namespaceURI || isTurned(el)) return false;
    for (const at of around(el)) {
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
      else if (s.zIndex !== "auto" || s.opacity !== "1" || s.isolation === "isolate" || s.mixBlendMode !== "normal" || s.willChange !== "auto" || s.contain !== "none" || s.contentVisibility !== "visible" || s.containerType !== "normal" || s.transformStyle !== "flat" || at.getAnimations().length || [s.transform, s.translate, s.scale, s.rotate, s.filter, s.backdropFilter, s.perspective, s.clipPath, s.maskImage, s.offsetPath, s.viewTransitionName].some((v) => v && v !== "none")) [least, most] = [Math.min(least, level, 0), Math.max(most, level, 0)];
    }
    return [least, most];
  }

  /** Turned, flipped or seen at an angle, so what's in it isn't where a plain sum says. */
  function isTurned(el) {
    for (const at of around(el)) {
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
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  /** Whether words in this colour are the dark kind, on a light page. */
  function isDark(color) {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [red, green, blue] = pen.getImageData(0, 0, 1, 1).data;
    return 0.299 * red + 0.587 * green + 0.114 * blue < 140;
  }
  /** About how wide words are drawn, and never less than that. */
  function lengthOf(text, style) {
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return pen.measureText(text).width * 1.15 + text.length * Math.max(0, px(style, "letterSpacing")) + px(style, "fontSize");
  }
  /** Where a style moves something this size to, from where it would be. */
  function movedBy(style, wide, high) {
    const size = [wide, high];
    const moves = style.translate === "none" ? [] : style.translate.split(/ (?![^(]*\))/).slice(0, 2);
    const [x, y] = [0, 1].map((i) => (moves[i]?.endsWith("%") ? (size[i] * parseFloat(moves[i])) / 100 : parseFloat(moves[i]) || 0));
    const [midX, midY] = style.transformOrigin.split(" ").map(parseFloat);
    const turned = new DOMMatrixReadOnly(style.transform);
    const corners = [[0, 0], [wide, 0], [0, high], [wide, high]].map(([cx, cy]) => turned.transformPoint({ x: cx - midX, y: cy - midY }));
    const [xs, ys] = [corners.map((c) => c.x / c.w + midX + x), corners.map((c) => c.y / c.w + midY + y)];
    const room = style.scale !== "none" || style.rotate !== "none" || style.translate.includes("calc") ? Math.max(wide, high) : 0;
    return box(Math.min(...xs) - room, Math.min(...ys) - room, Math.max(...xs) + room, Math.max(...ys) + room);
  }
  /** What something placed freely is placed by, when it isn't told to be by its position: any of these styles does it. */
  const holds = (el) => {
    const s = styleOf(el);
    if (s.display === "inline") return s.filter !== "none" || s.backdropFilter !== "none" || s.willChange.includes("filter");
    return s.display !== "contents" && ([s.transform, s.translate, s.scale, s.rotate, s.filter, s.backdropFilter, s.perspective].some((v) => v && v !== "none") || s.transformStyle !== "flat" || /transform|translate|scale|rotate|filter|perspective|contain/.test(s.willChange) || /paint|layout|strict|content/.test(s.contain));
  };
  function holderOf(el, position) {
    let at = el;
    while (at && !holds(at) && !(position === "absolute" && places(at))) at = parentOf(at);
    return at;
  }
  /** Where those words are. The page can't be asked, so it's worked out, and with room to spare. */
  function areaOf(el, style, text) {
    const long = lengthOf(text, style);
    const line = 1.5 * px(style, "fontSize");
    if (!/^(absolute|fixed)$/.test(style.position)) {
      const own = boxOf(el);
      const scale = scaleOf(own);
      const [x, y] = style.position === "relative" ? [px(style, "left"), px(style, "top")] : [0, 0];
      const moved = movedBy(style, long, line);
      const [left, top, right, bottom] = [Math.min(0, moved.left + x), Math.min(0, moved.top + y), Math.max(0, moved.right - long + x), Math.max(0, moved.bottom - line + y)].map((n) => n * scale);
      return [...(own?.getClientRects() ?? [])].map((r) => box(Math.min(r.left, r.right - long * scale) + left, r.top + top, Math.max(r.right, r.left + long * scale) + right, Math.max(r.bottom, r.top + line * scale) + bottom));
    }
    const holder = holderOf(el, style.position);
    const inWindow = el.ownerDocument.defaultView;
    const all = holder?.getBoundingClientRect() ?? (style.position === "fixed" ? { left: 0, top: 0 } : { left: -inWindow.scrollX, top: -inWindow.scrollY });
    // A link that runs over two lines, or holds a whole card, has several boxes. Which one counts depends on the way its words run, so each place it could be is covered.
    const inLine = holder && styleOf(holder).display === "inline" ? styleOf(holder) : null;
    const boxes = inLine ? [...holder.getClientRects()] : [];
    // Hebrew and Arabic can start anywhere along it.
    const along = boxes.length > 1 && inLine.direction === "rtl" ? all.width : 0;
    const spots = [all, ...(boxes.length > 1 ? [boxes[0], boxes.at(-1)].map(({ left }) => ({ left, top: boxes[0].top })) : [])];
    const scale = scaleOf(holder);
    // What it's placed by can have been scrolled. When that's the page itself, its own place says so.
    const [across, down] = holder && holder !== el.ownerDocument.scrollingElement ? [holder.scrollLeft, holder.scrollTop] : [0, 0];
    const wide = Math.max(px(style, "width") + px(style, "paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"), px(style, "width") ? 0 : long);
    const high = Math.max(line, px(style, "height") + px(style, "paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"));
    const edge = inLine ? [px(inLine, "borderLeftWidth"), px(inLine, "borderTopWidth")] : [holder?.clientLeft ?? 0, holder?.clientTop ?? 0];
    const [left, top] = [px(style, "left", "marginLeft") + edge[0] - across, px(style, "top", "marginTop") + edge[1] - down];
    const moved = movedBy(style, wide, high);
    return spots
      .filter((spot, i) => spots.findIndex((other) => Math.abs(other.left - spot.left) < 1 && Math.abs(other.top - spot.top) < 1) === i)
      .map((r) => box(r.left + (left + moved.left) * scale, r.top + (top + moved.top) * scale, r.left + along + (left + moved.right) * scale, r.top + (top + moved.bottom) * scale));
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
          const scale = scaleOf(boxOf(el));
          const shadows = [...styleOf(el).textShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map(([, x, y]) => [x * scale, y * scale]);
          for (const r of range.getClientRects()) {
            mark(el, r);
            // A shadow a few dots away is under the cover. One further off can be read by itself.
            for (const [x, y] of shadows) if (Math.hypot(x, y) > 2) mark(el, box(r.left + x, r.top + y, r.right + x, r.bottom + y), { placed: true });
          }
        }
      }

      function mark(el, r, { grow = 2, clip = clipOf(el), placed = false, style = styleOf(el) } = {}) {
        if (!isSeen(el, style)) return;
        const clipped = both(r, clip);
        if (!shows(clipped)) return;
        const seen = both(place.toTop(clipped), view);
        if (!shows(seen)) return;
        // Hit testing knows what's in the window, and nothing of words a style sheet put somewhere.
        for (const part of placed ? [seen] : seenOf(el, place.fromTop(seen), place)) found.push({ ...part, grow, color: style.webkitTextFillColor });
      }

      function visit(node) {
        if (node.nodeType === Node.TEXT_NODE) return say(node.data, node);
        if (node.nodeType !== Node.ELEMENT_NODE || node === layer || NOT_SHOWN.has(node.localName)) return;
        const style = styleOf(node);
        if (style.display === "none") return;
        const isField = /^(input|textarea|select)$/.test(node.localName);
        const apart = isField || !IN_LINE.test(style.display) || node.localName === "br";
        edge(apart);
        if (isField) field(node, style);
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
          for (const child of assigned) slots.set(child, node);
          if (node.localName === "use") copied(node);
          for (const child of shadow ? shadow.childNodes : assigned.length ? assigned : node.childNodes) visit(child);
          added(node, "::after");
          if (node.localName === "a" && /^tel:/i.test(node.getAttribute("href") ?? "") && /\p{Nd}/u.test(node.textContent)) checks.push(() => dialled(node));
        }
        edge(apart);
      }
      /** A drawing can show the words of another part of it again. */
      function copied(use) {
        const text = use.href.baseVal.startsWith("#") && use.getRootNode().getElementById(use.href.baseVal.slice(1))?.textContent;
        if (text) say(text, () => mark(use, use.getBoundingClientRect()));
      }
      function dialled(link) {
        const range = doc.createRange();
        range.selectNodeContents(link);
        for (const r of [...link.getClientRects(), ...range.getClientRects()]) mark(link, r);
      }

      function added(el, which) {
        const style = styleOf(el, which);
        const text = wordsIn(style.content, el);
        if (!text.trim() || style.display === "none" || style.opacity === "0") return;
        const apart = !IN_LINE.test(style.display);
        edge(apart);
        say(text, () => {
          const placed = /^(absolute|fixed)$/.test(style.position);
          const clip = !placed ? clipOf(el) : style.position === "fixed" ? EVERYWHERE : clipOf(places(el) ? el : placedBy(el));
          for (const r of areaOf(el, style, text)) mark(el, r, { clip, placed, style });
        });
        edge(apart);
      }
      /** The mark before an item in a list can be words too, and it's drawn beside the item. */
      function bullet(el, style) {
        const text = wordsIn(styleOf(el, "::marker").content, el) || wordsIn(style.listStyleType, el);
        if (!text.trim()) return;
        say(text, () => {
          const [r, scale] = [el.getBoundingClientRect(), scaleOf(el)];
          const long = lengthOf(text, style) * scale;
          const first = { top: r.top, bottom: Math.min(r.bottom, r.top + 3 * px(style, "fontSize") * scale) };
          const within = style.listStylePosition === "inside";
          const atRight = style.direction === "rtl";
          mark(el, { ...first, left: atRight ? r.right - (within ? long : 0) : r.left - (within ? 0 : long), right: atRight ? r.right + (within ? 0 : long) : r.left + (within ? long : 0) }, { clip: clipOf(parentOf(el)) });
        });
        edge(true);
      }

      function field(el, style) {
        const kind = el.localName === "input" ? el.type : "";
        if (/^(checkbox|radio)$/.test(kind)) for (const which of ["::before", "::after"]) added(el, which);
        if (NO_WORDS.has(kind)) return;
        const cover = () => mark(el, el.getBoundingClientRect(), { grow: 0 });
        // It shows what was typed, and doesn't say what: 555-010-0199 in a field for a number.
        if (el.validity?.badInput) return void checks.push(cover);
        const listed = el.localName === "select" && (el.multiple || el.size > 1);
        const typed = typedIn(el, kind, listed);
        const shown = typed.trim() || (kind === "password" && el.value) ? typed : (el.placeholder ?? "");
        if (!shown.trim()) return;
        // An email can be in two fields, with its @ between them: [maya] @ [example.com]
        if (!listed && el.localName !== "textarea") say(shown, cover);
        // What it's for: <input name="workPhone">, or a label that says so.
        const names = [el.name, el.id, el.getAttribute("aria-label") ?? "", el.placeholder ?? "", ...[...(el.labels ?? [])].map((label) => label.textContent)].map((name) => name.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").replace(/[_\d-]/g, " "));
        const dials = el.inputMode === "tel" || names.some(saysPhone);
        const meant = typed.trim() && (/^(email|tel)$/.test(el.type) || /\b(email|tel)/.test(el.getAttribute("autocomplete") ?? "") || (dials && (typed.match(/\p{Nd}/gu)?.length ?? 0) >= 3));
        checks.push(() => {
          if (meant || findPrivate(shown, { phones: phones || dials }).length) cover();
        });
        // A list the page drew itself, while it's open.
        if (el.localName === "select" && style.appearance === "base-select") for (const child of el.childNodes) visit(child);
      }
      function typedIn(el, kind, listed) {
        if (kind === "password") return "";
        if (kind === "file") return [...el.files].map((file) => file.name).join("\n");
        if (kind === "image") return el.alt;
        if (el.localName !== "select") return el.value;
        return [...(listed ? el.querySelectorAll("optgroup, option") : el.selectedOptions)].map((o) => o.label).join("\n");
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
        if (shows(seen) && isSeen(el) && (seen.right - seen.left) * (seen.bottom - seen.top) > DRAWING_MIN) notes.add("drawing");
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
    // All in one shade, as covers can touch, and take.js looks for each in the picture.
    const areas = { true: 0, false: 0 };
    for (const { left, top, right, bottom, color } of found) areas[isDark(color)] += (right - left) * (bottom - top);
    const shade = areas.true >= areas.false ? ON_LIGHT : ON_DARK;
    covers = found.map(({ left, top, right, bottom, grow }) => {
      const el = dress(document.createElement("div"), {
        position: "absolute",
        left: `${(left - grow - zero.left) / scale}px`,
        top: `${(top - grow / 2 - zero.top) / scale}px`,
        width: `${(right - left + 2 * grow) / scale}px`,
        height: `${(bottom - top + grow) / scale}px`,
        background: `rgb(${shade}, ${shade}, ${shade})`,
        "border-radius": `${Math.min(right - left, bottom - top) < 12 ? 0 : 3 / scale}px`,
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
  /** The same as the picture shows them: of a page somebody pinched larger, and without what its scrollbars hide. */
  function inThePicture() {
    const { offsetLeft: x = 0, offsetTop: y = 0 } = visualViewport ?? {};
    const { clientWidth: wide, clientHeight: high } = document.scrollingElement ?? {};
    return whereCovers().map(({ left, top, right, bottom, shade }) => ({ left: left - x, top: top - y, right: Math.min(right, wide || Infinity) - x, bottom: Math.min(bottom, high || Infinity) - y, shade }));
  }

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
    return { ready, notes, covers: inThePicture(), title: withoutPrivate(document.title).slice(0, 200), width: innerWidth / (visualViewport?.scale ?? 1), height: innerHeight / (visualViewport?.scale ?? 1) };
  }

  /** After the picture: whether everything there is to cover was under a cover all along. */
  function held() {
    if (!layer?.matches(":popover-open")) return false;
    const now = whereCovers();
    return look().found.every((r) => now.some((c) => inside(r, c)));
  }

  globalThis.yougrowCover = { cover, held, uncover };
})();
