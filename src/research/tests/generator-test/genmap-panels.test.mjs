// The viewer's floating cards (src/generator/viewer/genmap-panels.mjs): the layout state and its storage format, the placement of docked /
// floating cards (no overlap inside or between the edge regions, on-screen at any window size), the snap / drop decisions of a drag, and the DOM
// controller driven through a hand-made DOM (a drag, a snap, a fold, a click on the fold button, a re-render of a card, a reload).
// No browser, no game data — the real thing in Chromium is `npm run e2e:browser`.
import { describe, test, expect } from "vitest";
import {
  PANELS_STORAGE_KEY, EDGES, MARGIN, INSETS, SNAP_DISTANCE, DRAG_SLOP, DEFAULT_PANELS,
  defaultLayout, parseLayout, serializeLayout, storedPanelIds, foldPanel, moveToFloat, moveToDock, dockedIds,
  floatRect, flowDocks, placePanels, snapEdge, dropTarget, dockedRects, createPanels,
} from "../../../generator/viewer/genmap-panels.mjs";

const VP = { w: 1280, h: 800 };
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r, vp) => r.x >= 0 && r.y >= 0 && r.x + r.w <= vp.w && r.y + r.h <= vp.h;
const card = (id, w, h) => ({ id, w, h });

describe("the first-visit layout: the page as it always looked", () => {
  test("WORLD docked left, the info box bottom, the tool cards docked right in the old order, the zones key floating", () => {
    const l = defaultLayout();
    expect(l.panels.ui).toMatchObject({ dock: "left", order: 0, folded: false });
    expect(l.panels.telemetry).toMatchObject({ dock: "bottom" });
    expect(dockedIds(l, "right")).toEqual(["spawnpanel", "fungalpanel", "alchpanel", "perkpanel"]);
    expect(l.panels.legend).toMatchObject({ dock: null, x: 292, y: MARGIN }); // right of WORLD (8 + 276 wide + a gap)
    expect(Object.keys(l.panels)).toEqual(DEFAULT_PANELS.map((d) => d.id));
  });
  test("placed in a normal window: WORLD top-left, the first right card top-right, nothing overlaps, everything is on-screen", () => {
    const vis = [card("ui", 264, 520), card("telemetry", 320, 120), card("spawnpanel", 220, 560), card("fungalpanel", 360, 1500), card("perkpanel", 400, 1100)];
    const p = placePanels(defaultLayout(), vis, VP);
    expect(p.ui).toMatchObject({ x: 8, y: 8, w: 264, h: 520 });
    expect(p.spawnpanel).toMatchObject({ x: VP.w - 8 - 220, y: 8 });
    expect(p.telemetry.y + p.telemetry.h).toBe(VP.h - INSETS.bottom); // just above the status line
    // the 1500 px Fungal card is as tall as the room between the bands, and scrolls inside itself
    expect(p.fungalpanel.h).toBeLessThan(1500);
    expect(p.fungalpanel.h).toBe(p.fungalpanel.maxH);
    const rects = Object.values(p);
    rects.forEach((r) => expect(inside(r, VP)).toBe(true));
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
  });
});

describe("the stored layout", () => {
  test("round trip; floating cards keep x / y, docked ones edge + order, both the fold", () => {
    let l = defaultLayout();
    l = moveToFloat(l, "fungalpanel", 100.4, 55.6);
    l = moveToDock(l, "perkpanel", "top");
    l = foldPanel(l, "ui", true);
    const back = parseLayout(serializeLayout(l));
    expect(back.panels.fungalpanel).toMatchObject({ dock: null, x: 100, y: 56 });
    expect(back.panels.perkpanel).toMatchObject({ dock: "top", order: 0 });
    expect(back.panels.ui.folded).toBe(true);
    expect(back.panels.spawnpanel).toEqual(l.panels.spawnpanel);
  });
  test("nothing / garbage / the wrong shape -> the defaults; a damaged card falls back on its own default", () => {
    for (const t of [null, undefined, "", "{", "[]", "42", '{"panels":5}', '{"panels":null}']) expect(parseLayout(t)).toEqual(defaultLayout());
    const l = parseLayout(JSON.stringify({ v: 1, panels: { ui: { dock: "sideways", order: "x", folded: "yes" }, fungalpanel: { dock: null, x: "1", y: 2 }, spawnpanel: 7, perkpanel: { dock: "top", order: 2, folded: true } } }));
    expect(l.panels.ui).toEqual(defaultLayout().panels.ui); // an invalid dock / order / fold: the defaults
    expect(l.panels.fungalpanel).toMatchObject({ dock: "right" }); // a float without a usable x: stays docked as by default
    expect(l.panels.spawnpanel).toEqual(defaultLayout().panels.spawnpanel);
    expect(l.panels.perkpanel).toMatchObject({ dock: "top", order: 2, folded: true });
  });
  test("a card the module does not know keeps what was stored; __proto__ is not a card", () => {
    const l = parseLayout('{"panels":{"searchbox":{"dock":"top","order":3},"__proto__":{"dock":"top"}}}');
    expect(l.panels.searchbox).toMatchObject({ dock: "top", order: 3 });
    expect(Object.getPrototypeOf(l.panels)).toBe(Object.prototype);
    expect({}.dock).toBeUndefined();
  });
});

describe("docking: order within an edge", () => {
  test("a card goes in front of the one named, or last; the edge's orders are renumbered; the old edge keeps its own", () => {
    let l = defaultLayout();
    l = moveToDock(l, "perkpanel", "right", "fungalpanel");
    expect(dockedIds(l, "right")).toEqual(["spawnpanel", "perkpanel", "fungalpanel", "alchpanel"]);
    l = moveToDock(l, "ui", "right"); // from the left edge, last
    expect(dockedIds(l, "right")).toEqual(["spawnpanel", "perkpanel", "fungalpanel", "alchpanel", "ui"]);
    expect(dockedIds(l, "left")).toEqual([]);
    expect(dockedIds(l, "right").map((id) => l.panels[id].order)).toEqual([0, 1, 2, 3, 4]);
    l = moveToDock(l, "ui", "right", "ui"); // in front of itself = unchanged
    expect(dockedIds(l, "right").at(-1)).toBe("ui");
    l = moveToDock(l, "alchpanel", "right", "gone"); // an unknown anchor = last
    expect(dockedIds(l, "right").at(-1)).toBe("alchpanel");
  });
  test("a docked card has no x / y; a floated one has no dock and no stale order", () => {
    let l = moveToDock(defaultLayout(), "legend", "top");
    expect(l.panels.legend).toMatchObject({ dock: "top", x: null, y: null });
    l = moveToFloat(l, "legend", 30, 40);
    expect(l.panels.legend).toMatchObject({ dock: null, x: 30, y: 40, order: 0 });
  });
});

describe("a floating card stays on-screen", () => {
  test("clamped inside the window at any size; a card taller than the room keeps its y and scrolls (maxH)", () => {
    expect(floatRect({ x: -50, y: -20 }, { w: 300, h: 200 }, VP)).toMatchObject({ x: 0, y: 0, w: 300, h: 200 });
    expect(floatRect({ x: 5000, y: 5000 }, { w: 300, h: 200 }, VP)).toMatchObject({ x: 980, y: 600 }); // a card that fits is wholly inside
    const tall = floatRect({ x: 100, y: 300 }, { w: 300, h: 2000 }, VP);
    expect(tall).toMatchObject({ x: 100, y: 300, maxH: 500, h: 500 });
    // a window narrower than the card: the card is cut to the window, at x = 0
    expect(floatRect({ x: 40, y: 10 }, { w: 400, h: 100 }, { w: 320, h: 600 })).toMatchObject({ x: 0, w: 320 });
    // the header stays reachable: a card dropped at the very bottom keeps a header's worth on-screen
    const low = floatRect({ x: 0, y: 5000 }, { w: 300, h: 2000 }, VP);
    expect(low.y).toBeLessThanOrEqual(VP.h - 120);
  });
  test("a shrinking window pulls a floating card back; growing it again leaves the stored position alone (placement is not state)", () => {
    const l = moveToFloat(defaultLayout(), "fungalpanel", 900, 500);
    const small = placePanels(l, [card("fungalpanel", 360, 300)], { w: 700, h: 400 });
    expect(small.fungalpanel).toMatchObject({ x: 340, y: 100 });
    expect(l.panels.fungalpanel).toMatchObject({ x: 900, y: 500 });
    expect(placePanels(l, [card("fungalpanel", 360, 300)], VP).fungalpanel).toMatchObject({ x: 900, y: 500 });
  });
});

describe("the edge regions", () => {
  const list = (...c) => c.map(([id, w, h]) => card(id, w, h));
  test("a column fills top to bottom, then the next column starts (left: toward the right; right: toward the left)", () => {
    const cards = list(["a", 200, 300], ["b", 260, 300], ["c", 220, 300], ["d", 180, 100]);
    const left = flowDocks({ left: cards }, VP);
    expect(left.a).toMatchObject({ x: 8, y: 8 });
    expect(left.b).toMatchObject({ x: 8, y: 316 }); // 8 + 300 + 8
    expect(left.c).toMatchObject({ x: 8 + 260 + 8, y: 8 }); // 800 - 40 - 8 = 752: a third 300 px card does not fit under a and b (324 + 300 > 752)
    expect(left.d).toMatchObject({ x: 8 + 260 + 8, y: 316 });
    const right = flowDocks({ right: cards }, VP);
    expect(right.a).toMatchObject({ x: VP.w - 8 - 200, y: 8 });
    expect(right.b).toMatchObject({ x: VP.w - 8 - 260, y: 316 });
    expect(right.c).toMatchObject({ x: VP.w - 8 - 260 - 8 - 220, y: 8 }); // the second column sits left of the first column's widest card
  });
  test("a card taller than its column is cut to it (it scrolls) and sits alone in its column", () => {
    const f = flowDocks({ right: list(["small", 200, 100], ["huge", 300, 5000]) }, VP);
    expect(f.huge.h).toBe(f.huge.maxH);
    expect(f.huge.y).toBe(8);
    expect(f.huge.x).toBe(VP.w - 8 - 200 - 8 - 300);
  });
  test("the top row wraps into more rows; the bottom row stacks upward from the status line; the columns run between the bands", () => {
    const f = flowDocks({ top: list(["t1", 500, 100], ["t2", 500, 120], ["t3", 400, 60]), bottom: list(["b1", 320, 110]), left: list(["l1", 264, 400]), right: list(["r1", 220, 900]) }, VP);
    expect(f.t1).toMatchObject({ x: 8, y: 8 });
    expect(f.t2).toMatchObject({ x: 516, y: 8 });
    expect(f.t3).toMatchObject({ x: 8, y: 8 + 120 + 8 }); // 500 + 8 + 500 + 8 + 400 > 1264: the third wraps below the tallest of the first row
    expect(f.b1.y + f.b1.h).toBe(VP.h - 40);
    // the columns start under the top band and end over the bottom band
    expect(f.l1.y).toBe(8 + 120 + 8 + 60 + 8);
    expect(f.r1.y).toBe(f.l1.y);
    expect(f.r1.y + f.r1.h).toBeLessThanOrEqual(f.b1.y - 8);
  });
  test("a bottom row's cards sit flush with its bottom whatever their height", () => {
    const f = flowDocks({ bottom: list(["short", 200, 50], ["tall", 200, 150]) }, VP);
    expect(f.short.y + f.short.h).toBe(f.tall.y + f.tall.h);
  });
  test("an empty region takes no room: the columns use the whole height", () => {
    const f = flowDocks({ left: list(["l", 200, 5000]) }, VP);
    expect(f.l).toMatchObject({ y: 8, maxH: VP.h - 8 - 40 });
  });

  test("on-screen always (a window from phone to wide, 0-4 cards per edge); no overlap at all when the window has the room: 300 random layouts each", () => {
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const lay = (vp, widths) => {
      const lists = {}, all = [];
      for (const e of EDGES) lists[e] = Array.from({ length: rnd(5) }, (_, i) => { const c = card(`${e}${i}`, widths[0] + rnd(widths[1]), 40 + rnd(1400)); all.push(c); return c; });
      return { lists, all, f: flowDocks(lists, vp) };
    };
    for (let t = 0; t < 300; t++) {
      const vp = { w: 360 + rnd(1800), h: 400 + rnd(900) };
      const { all, f } = lay(vp, [120, 300]);
      expect(Object.keys(f).sort()).toEqual(all.map((c) => c.id).sort());
      for (const [id, r] of Object.entries(f)) {
        expect(r.h, id).toBeLessThanOrEqual(r.maxH);
        expect(inside(r, vp), `${vp.w}x${vp.h} ${id} ${JSON.stringify(r)}`).toBe(true);
      }
    }
    for (let t = 0; t < 300; t++) { // 4 cards of up to 220 px a side fit in 1900 px: nothing may overlap, in a region or between regions
      const vp = { w: 1900 + rnd(500), h: 600 + rnd(600) };
      const { f } = lay(vp, [120, 100]);
      const rs = Object.entries(f).map(([id, r]) => ({ id, ...r }));
      rs.forEach((a, i) => rs.slice(i + 1).forEach((b) => expect(overlap(a, b), `${vp.w}x${vp.h} ${a.id} ${JSON.stringify(a)} / ${b.id} ${JSON.stringify(b)}`).toBe(false)));
    }
  });
});

describe("a drag: where the pointer is going", () => {
  test("snapEdge: the nearest edge within the threshold, else none; a corner takes its nearer edge, a tie the first of top / left / right / bottom", () => {
    expect(snapEdge({ x: 640, y: 400 }, VP)).toBeNull();
    expect(snapEdge({ x: 10, y: 400 }, VP)).toBe("left");
    expect(snapEdge({ x: 1275, y: 400 }, VP)).toBe("right");
    expect(snapEdge({ x: 640, y: 3 }, VP)).toBe("top");
    expect(snapEdge({ x: 640, y: 790 }, VP)).toBe("bottom");
    expect(snapEdge({ x: 30, y: 8 }, VP)).toBe("top"); // a corner: 8 from the top, 30 from the left
    expect(snapEdge({ x: 8, y: 30 }, VP)).toBe("left");
    expect(snapEdge({ x: 20, y: 20 }, VP)).toBe("top"); // the tie
    expect(snapEdge({ x: SNAP_DISTANCE, y: 400 }, VP)).toBe("left");
    expect(snapEdge({ x: SNAP_DISTANCE + 1, y: 400 }, VP)).toBeNull();
    expect(snapEdge({ x: 100, y: 400 }, VP, 150)).toBe("left");
  });
  test("dropTarget: the nearest docked card decides; first half = in front of it, second half = behind it (the next one, or last)", () => {
    const col = [{ id: "a", x: 8, y: 8, w: 200, h: 100 }, { id: "b", x: 8, y: 116, w: 200, h: 100 }, { id: "c", x: 8, y: 224, w: 200, h: 100 }];
    expect(dropTarget("left", { x: 100, y: 20 }, col)).toBe("a");
    expect(dropTarget("left", { x: 100, y: 90 }, col)).toBe("b"); // below a's middle: in front of b
    expect(dropTarget("left", { x: 100, y: 140 }, col)).toBe("b");
    expect(dropTarget("left", { x: 100, y: 200 }, col)).toBe("c");
    expect(dropTarget("left", { x: 100, y: 300 }, col)).toBeNull();
    const row = [{ id: "x", x: 8, y: 8, w: 300, h: 100 }, { id: "y", x: 316, y: 8, w: 300, h: 100 }];
    expect(dropTarget("top", { x: 100, y: 20 }, row)).toBe("x");
    expect(dropTarget("top", { x: 200, y: 20 }, row)).toBe("y");
    expect(dropTarget("top", { x: 600, y: 20 }, row)).toBeNull();
    expect(dropTarget("top", { x: 600, y: 20 }, [])).toBeNull();
  });
  test("placePanels with a card in the hand: the others close up around the gap; with a preview it takes its slot (the snap box)", () => {
    const vis = [card("spawnpanel", 220, 300), card("fungalpanel", 360, 300), card("alchpanel", 300, 200)];
    const l = defaultLayout();
    const alone = placePanels(l, vis, VP, { dragId: "fungalpanel" });
    expect(alone.fungalpanel).toBeUndefined();
    expect(alone.alchpanel.y).toBe(alone.spawnpanel.y + 300 + 8); // alch moved up under spawn in the same column
    const prev = placePanels(l, vis, VP, { dragId: "fungalpanel", preview: { edge: "left", beforeId: null } });
    expect(prev.fungalpanel).toMatchObject({ x: 8, y: 8, w: 360, h: 300 }); // its slot at the left edge
    const between = placePanels(l, vis, VP, { dragId: "alchpanel", preview: { edge: "right", beforeId: "fungalpanel" } });
    expect(between.alchpanel).toMatchObject({ x: VP.w - 8 - 300, y: 8 + 300 + 8 }); // in front of Fungal: second in the first column (right-aligned: Wand / Items is the narrower)
    expect(between.fungalpanel.x).toBeLessThan(between.alchpanel.x); // Fungal no longer fits under it: the next column
    expect(dockedRects(l, alone, "right").map((r) => r.id)).toEqual(["spawnpanel", "alchpanel"]);
  });
});

// ------------------------------------------------------------------ the DOM controller, on a hand-made DOM
class El {
  constructor(tag = "div", cls = "", size = {}) {
    this.tag = tag; this.cls = new Set(cls.split(" ").filter(Boolean)); this.children = []; this.parentElement = null; this.style = {}; this.attrs = {}; this.listeners = {}; this.title = "";
    this.offsetWidth = size.w ?? 0; this.scrollHeight = size.h ?? 0; this.offsetHeight = size.h ?? 0; this.clientHeight = size.h ?? 0;
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c), toggle: (c, on) => { (on ?? !this.cls.has(c)) ? this.cls.add(c) : this.cls.delete(c); } };
  }
  set className(v) { this.cls = new Set(v.split(" ").filter(Boolean)); }
  appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
  insertBefore(c, ref) { c.parentElement = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  fire(t, ev) { for (const f of this.listeners[t] ?? []) f({ target: this, pointerId: 1, button: 0, ...ev }); }
  contains(n) { for (let x = n; x; x = x.parentElement) if (x === this) return true; return false; }
  matches(sel) { return sel.split(",").map((s) => s.trim()).some((s) => (s.startsWith(".") ? this.cls.has(s.slice(1)) : this.tag === s)); }
  closest(sel) { for (let x = this; x; x = x.parentElement) if (x.matches(sel)) return x; return null; }
  querySelector(sel) { const s = sel.replace(/^:scope > /, ""); const direct = sel.startsWith(":scope > "); const walk = (n) => { for (const c of n.children) { if (c.matches(s)) return c; if (!direct) { const r = walk(c); if (r) return r; } } return null; }; return walk(this); }
  getBoundingClientRect() { const left = parseFloat(this.style.left), top = parseFloat(this.style.top); return { left, top, width: this.offsetWidth, height: this.offsetHeight }; }
  setPointerCapture() { this.captured = true; }
}
function world({ w = 1280, h = 800, stored = null } = {}) {
  const store = new Map(stored ? [[PANELS_STORAGE_KEY, stored]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const frames = [], observers = [], winL = {};
  const body = new El("body");
  const win = {
    innerWidth: w, innerHeight: h,
    getComputedStyle: (el) => ({ display: el.style.display ?? "block" }),
    requestAnimationFrame: (f) => frames.push(f),
    addEventListener: (t, f) => (winL[t] ??= []).push(f),
    MutationObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} },
  };
  const doc = { createElement: (tag) => new El(tag), body };
  const panels = createPanels({ window: win, document: doc, storage });
  const flush = () => { for (let i = 0; i < 5 && frames.length; i++) frames.splice(0).forEach((f) => f()); };
  const mk = (id, size, { head = true, hidden = false, ...opts } = {}) => {
    const el = new El("div", "", size);
    el.style.display = hidden ? "none" : "block";
    let h2 = null;
    if (head) { h2 = el.appendChild(new El("div", "head")); h2.appendChild(new El("h3")); h2.appendChild(new El("button", "x")); }
    el.appendChild(new El("div", "body"));
    body.appendChild(el);
    panels.register(id, el, head ? opts : { handle: null, ...opts });
    flush();
    return { el, head: h2 };
  };
  return { panels, store, win, flush, mk, winL, observers, body };
}
const stored = (w) => JSON.parse(w.store.get(PANELS_STORAGE_KEY));
const at = (el) => [parseFloat(el.style.left), parseFloat(el.style.top)];

describe("createPanels: the default layout on screen", () => {
  test("WORLD top-left, the first right card top-right; a hidden card takes no room until it is shown (the page's own style.display)", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 });
    const spawn = w.mk("spawnpanel", { w: 220, h: 400 });
    const fungal = w.mk("fungalpanel", { w: 360, h: 1200 }, { hidden: true });
    expect(at(ui.el)).toEqual([8, 8]);
    expect(at(spawn.el)).toEqual([1280 - 8 - 220, 8]);
    expect(ui.el.style.right).toBe("auto");
    expect(fungal.el.style.left).toBeUndefined(); // never placed while hidden
    fungal.el.style.display = "block";
    w.observers[2].cb([{ type: "attributes" }]); // the page showed it: the observer sees the style change
    w.flush();
    expect(at(fungal.el)).toEqual([1280 - 8 - 220 - 8 - 360, 8]); // a 1200 px card does not fit under Wand / Items: a second column, left of it
    expect(parseFloat(fungal.el.style.maxHeight)).toBe(800 - 8 - 40);
  });
  test("every card gets a fold button in its header (before the close button); a header re-rendered by the page gets one again; no header, no button", () => {
    const w = world();
    const a = w.mk("spawnpanel", { w: 220, h: 300 });
    expect(a.head.children.map((c) => c.tag + "." + [...c.cls].join("."))).toEqual(["h3.", "button.pbtn.pfold", "button.x"]);
    expect(a.head.title).toMatch(/drag to move/);
    a.el.children.splice(0, 1); // innerHTML = new header
    const fresh = new El("div", "head"); fresh.appendChild(new El("h3")); a.el.insertBefore(fresh, a.el.children[0]);
    w.observers[0].cb([{ type: "childList" }]);
    expect(fresh.children.map((c) => [...c.cls].join("."))).toEqual(["", "pbtn.pfold"]);
    const legend = w.mk("legend", { w: 200, h: 100 }, { head: false });
    expect(legend.el.cls.has("grab")).toBe(true);
    expect(legend.el.children.some((c) => c.cls.has("pfold"))).toBe(false);
  });
});

describe("createPanels: dragging", () => {
  const press = (c, x, y, target = c.head) => c.el.fire("pointerdown", { clientX: x, clientY: y, target });
  const mv = (c, x, y) => c.el.fire("pointermove", { clientX: x, clientY: y, target: c.el });
  const rel = (c, x, y) => c.el.fire("pointerup", { clientX: x, clientY: y, target: c.el });

  test("a drag past the slop floats the card where it is dropped (grab offset kept), saves it, and the others close up", () => {
    const w = world();
    const spawn = w.mk("spawnpanel", { w: 220, h: 300 });
    const fungal = w.mk("fungalpanel", { w: 360, h: 300 });
    expect(at(fungal.el)).toEqual([1280 - 8 - 360, 8 + 300 + 8]); // stacked under Wand / Items in the same column (right-aligned: it is the wider)
    press(spawn, 1100, 20); // the header of the first right card (x 1052..1272, y 8..)
    mv(spawn, 1100 + DRAG_SLOP - 2, 20);
    expect(spawn.el.cls.has("dragging")).toBe(false); // under the slop: not a drag yet
    mv(spawn, 700, 400);
    expect(spawn.el.cls.has("dragging")).toBe(true);
    expect(spawn.el.captured).toBe(true);
    expect(at(spawn.el)).toEqual([700 - (1100 - 1052), 400 - 12]); // the pointer keeps its place on the card
    expect(at(fungal.el)).toEqual([1280 - 8 - 360, 8]); // Fungal closed up to the top while Wand / Items is in the hand
    rel(spawn, 700, 400);
    expect(spawn.el.cls.has("dragging")).toBe(false);
    expect(stored(w).panels.spawnpanel).toEqual({ dock: null, x: 652, y: 388, folded: false });
    expect(at(fungal.el)).toEqual([1280 - 8 - 360, 8]);
    expect(at(spawn.el)).toEqual([652, 388]);
  });

  test("released near an edge it docks there: the snap box shows the slot while dragging, hides after; the order follows the pointer", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 });
    const spawn = w.mk("spawnpanel", { w: 220, h: 300 });
    const snap = () => w.body.children.find((c) => c.id === "panel-snap");
    press(ui, 100, 20);
    mv(ui, 400, 300);
    expect(snap()?.style.display ?? "none").toBe("none"); // not near an edge
    mv(ui, 1275, 300); // the right edge, behind Wand / Items (below its middle)
    expect(snap().style.display).toBe("block");
    expect(snap().style).toMatchObject({ width: "264px", height: "500px" });
    expect(snap().style).toMatchObject({ left: `${1280 - 8 - 220 - 8 - 264}px`, top: "8px" }); // 500 px do not fit under Wand / Items: the slot is a second column to its left
    rel(ui, 1275, 700);
    expect(snap().style.display).toBe("none");
    expect(stored(w).panels.ui).toEqual({ dock: "right", order: 4, folded: false }); // behind the three closed right cards too
    expect(at(ui.el)).toEqual([1280 - 8 - 220 - 8 - 264, 8]);
    // dragged again to the top edge, in front of nothing: a row
    press(ui, 1200, 20);
    mv(ui, 600, 20);
    mv(ui, 600, 5);
    rel(ui, 600, 5);
    expect(stored(w).panels.ui).toMatchObject({ dock: "top", order: 0 });
    expect(at(ui.el)).toEqual([8, 8]);
  });

  test("the fold button never starts a drag, a plain click on a header folds / unfolds (saved), Escape cancels a drag", () => {
    const w = world();
    const a = w.mk("fungalpanel", { w: 360, h: 400 });
    const fold = a.head.children.find((c) => c.cls.has("pfold"));
    press(a, 1000, 20, fold);
    mv(a, 600, 400);
    expect(a.el.cls.has("dragging")).toBe(false);
    rel(a, 600, 400);
    fold.fire("click", {}); // the click that follows
    expect(a.el.cls.has("folded")).toBe(true);
    expect(stored(w).panels.fungalpanel.folded).toBe(true);
    expect(fold.attrs["aria-expanded"]).toBe("false");
    press(a, 1000, 20); rel(a, 1000, 20); // a click on the header itself
    expect(a.el.cls.has("folded")).toBe(false);
    expect(w.panels.isFolded("fungalpanel")).toBe(false);
    press(a, 1000, 20); mv(a, 500, 300);
    expect(a.el.cls.has("dragging")).toBe(true);
    w.winL.keydown.forEach((f) => f({ key: "Escape" }));
    expect(a.el.cls.has("dragging")).toBe(false);
    expect(stored(w).panels.fungalpanel.dock).toBe("right"); // nothing saved: it is back where it was
    expect(at(a.el)).toEqual([1280 - 8 - 360, 8]);
  });

  test("a press on a field or button of the card, or outside the header, is not a drag; foldOnClick:false leaves the click to the page; a header-less card drags by its body", () => {
    const w = world();
    const a = w.mk("spawnpanel", { w: 220, h: 300 });
    const body = a.el.children.find((c) => c.cls.has("body"));
    press(a, 1100, 100, body); mv(a, 400, 400);
    expect(a.el.cls.has("dragging")).toBe(false);
    rel(a, 400, 400);
    const x = a.head.children.find((c) => c.cls.has("x"));
    press(a, 1100, 20, x); mv(a, 400, 400);
    expect(a.el.cls.has("dragging")).toBe(false);
    rel(a, 400, 400);
    const keep = w.mk("telemetry", { w: 320, h: 100 }, { foldOnClick: false });
    press(keep, 100, 760); rel(keep, 100, 760);
    expect(keep.el.cls.has("folded")).toBe(false);
    const legend = w.mk("legend", { w: 200, h: 100 }, { head: false });
    press(legend, 300, 30, legend.el); mv(legend, 500, 300); rel(legend, 500, 300);
    expect(stored(w).panels.legend).toMatchObject({ dock: null, x: 500 - (300 - 292), y: 300 - 22 });
  });
});

describe("createPanels: it remembers", () => {
  test("a reload puts every card back (floating spot, dock + order, fold); a window shrunk since keeps a floating card on-screen; reset restores the first-visit layout", () => {
    const w1 = world();
    const ui = w1.mk("ui", { w: 264, h: 500 });
    w1.mk("spawnpanel", { w: 220, h: 300 });
    ui.el.fire("pointerdown", { clientX: 100, clientY: 20, target: ui.head });
    ui.el.fire("pointermove", { clientX: 900, clientY: 600, target: ui.el });
    ui.el.fire("pointerup", { clientX: 900, clientY: 600, target: ui.el });
    w1.panels.setFolded("spawnpanel", true);
    const saved = w1.store.get(PANELS_STORAGE_KEY);
    const w2 = world({ stored: saved, w: 800, h: 500 }); // a smaller window now
    const ui2 = w2.mk("ui", { w: 264, h: 500 });
    const spawn2 = w2.mk("spawnpanel", { w: 220, h: 40 });
    expect(spawn2.el.cls.has("folded")).toBe(true);
    expect(at(ui2.el)).toEqual([800 - 264, 0]); // pulled back inside...
    expect(w2.panels.layout().panels.ui).toMatchObject({ dock: null, x: 808, y: 300 }); // ...without rewriting the remembered spot
    w2.panels.reset();
    w2.flush();
    expect(w2.panels.layout()).toEqual(defaultLayout());
    expect(spawn2.el.cls.has("folded")).toBe(false);
    expect(stored(w2).panels.ui).toEqual({ dock: "left", order: 0, folded: false });
  });
  test("a card's first-visit fold is the page's to set (register `folded`): a stored choice wins, reset returns to the page's default", () => {
    const w1 = world();
    const box = w1.mk("telemetry", { w: 320, h: 120 }, { folded: true }); // e.g. the server build: its box starts on its header
    expect(box.el.cls.has("folded")).toBe(true);
    expect(w1.store.has(PANELS_STORAGE_KEY)).toBe(false); // a default is not a choice: nothing saved yet
    w1.panels.setFolded("telemetry", false); // the visitor opens it
    const saved = w1.store.get(PANELS_STORAGE_KEY);
    expect(storedPanelIds(saved)).toContain("telemetry");
    const w2 = world({ stored: saved });
    const again = w2.mk("telemetry", { w: 320, h: 120 }, { folded: true });
    expect(again.el.cls.has("folded")).toBe(false); // the stored (unfolded) choice beats the page's default
    w2.panels.setFolded("telemetry", true); w2.panels.reset();
    expect(again.el.cls.has("folded")).toBe(true); // reset = the first visit: the page's default fold
    expect(w2.panels.layout().panels.telemetry).toMatchObject({ dock: "bottom", folded: true });
    expect(w2.panels.layout().panels.ui.folded).toBe(false);
  });
  test("a card the module does not know (the search box) is registered with its own first-visit spot, floating; it is dragged like the others and reset puts it back where the page registered it", () => {
    const w = world();
    const box = w.mk("searchbox", { w: 360, h: 40 }, { head: false, dock: null, x: 460, y: 8 });
    expect(at(box.el)).toEqual([460, 8]);
    box.el.fire("pointerdown", { clientX: 470, clientY: 20, target: box.el });
    box.el.fire("pointermove", { clientX: 700, clientY: 300, target: box.el });
    box.el.fire("pointerup", { clientX: 700, clientY: 300, target: box.el });
    expect(stored(w).panels.searchbox).toMatchObject({ dock: null, x: 690, y: 288 });
    w.panels.reset();
    w.flush();
    expect(w.panels.layout().panels.searchbox).toMatchObject({ dock: null, x: 460, y: 8 }); // not lost, not sent to the right-hand column
    expect(at(box.el)).toEqual([460, 8]);
  });
  test("storedPanelIds: the cards a stored layout names (nothing for missing / corrupt storage)", () => {
    expect(storedPanelIds(null)).toEqual([]);
    expect(storedPanelIds("{")).toEqual([]);
    expect(storedPanelIds('{"panels":[1]}').length).toBe(1); // an array is an object: its keys — harmless, parseLayout ignores non-card shapes
    expect(storedPanelIds(serializeLayout(defaultLayout()))).toEqual(DEFAULT_PANELS.map((d) => d.id));
  });
  test("storage that throws (private mode) never breaks the page", () => {
    const store = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
    const frames = [];
    const win = { innerWidth: 1000, innerHeight: 700, getComputedStyle: () => ({ display: "block" }), requestAnimationFrame: (f) => frames.push(f), addEventListener() {}, MutationObserver: class { observe() {} } };
    const p = createPanels({ window: win, document: { createElement: (t) => new El(t), body: new El("body") }, storage: store });
    const el = new El("div", "", { w: 200, h: 100 });
    el.appendChild(new El("div", "head"));
    p.register("ui", el);
    expect(() => { p.setFolded("ui", true); p.reset(); frames.splice(0).forEach((f) => f()); }).not.toThrow();
    expect(p.layout()).toEqual(defaultLayout());
  });
});
