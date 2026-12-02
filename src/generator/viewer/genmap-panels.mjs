// genmap-panels — the floating cards of the viewer page (WORLD, Wand / Items, Fungal shifts, Alchemy, Perks, the info box): drag one by its
// header, dock it to a window edge like a browser's side panel, stack the docked ones without overlap, fold it onto its header, remember it all.
// Two layers, tested in src/research/tests/generator-test/genmap-panels.test.mjs:
//   * PURE: the layout state (what each card is: floating at x/y, or docked to an edge at a position), its storage format, the placement of the
//     visible cards in a window (`placePanels`: floating ones clamped on-screen, docked ones flowed in their edge region), the snap / drop
//     decisions of a drag (`snapEdge`, `dropTarget`);
//   * `createPanels`: the DOM controller — pointer events on the cards' headers, the snap preview, size / visibility watching, localStorage.
// It touches nothing but the elements it is given (`window`, `document` and the storage are injected), and imports nothing.
//
// Regions. Four edge regions, like a browser window's docks: a card docked to `top` / `bottom` joins a ROW (left to right, wrapping into
// further rows), one docked to `left` / `right` joins a COLUMN (top to bottom, wrapping into further columns toward the middle). The top and
// bottom rows span the window; the left and right columns run between them, so the four regions never overlap. Within a region the cards keep
// their `order`; a card taller than its region scrolls inside itself (the placement hands it a `maxH`). Closed (hidden) cards take no room.

export const PANELS_STORAGE_KEY = "noita-livemap:panels";
export const EDGES = ["top", "left", "right", "bottom"];
export const MARGIN = 8; // the gap between a card and the window edge / its neighbours
export const SNAP_DISTANCE = 40; // a drag whose pointer is this close (px) to a window edge previews that dock
export const DRAG_SLOP = 4; // pointer travel (px) below which a press on a header is a click, not a drag
export const INSETS = { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 40 }; // the bottom stays clear of the status line
const MIN_H = 120; // the least height a region hands a card
const BAND_SHARE = 0.45, BAND_SHARE_BOTH = 0.3; // a top / bottom row is at most this share of the window height (30 % when both are in use, so the columns keep room); a taller card scrolls

// ------------------------------------------------------------------ the layout state
// layout = { panels: { [id]: { dock: "top"|"left"|"right"|"bottom"|null, order, x, y, folded } } }; dock null = floating at (x, y).

/** The first-visit layout: as the page always looked — WORLD top-left, the tool cards from the right, the info box bottom-left. */
export const DEFAULT_PANELS = [
  { id: "ui", dock: "left", order: 0 },
  { id: "telemetry", dock: "bottom", order: 0 },
  { id: "spawnpanel", dock: "right", order: 0 },
  { id: "fungalpanel", dock: "right", order: 1 },
  { id: "alchpanel", dock: "right", order: 2 },
  { id: "perkpanel", dock: "right", order: 3 },
  { id: "legend", dock: null, x: 292, y: MARGIN },
];

const cardState = (d) => ({ dock: d.dock ?? null, order: d.order ?? 0, x: d.dock ? null : d.x ?? MARGIN, y: d.dock ? null : d.y ?? MARGIN, folded: !!d.folded });
export const defaultLayout = () => ({ panels: Object.fromEntries(DEFAULT_PANELS.map((d) => [d.id, cardState(d)])) });

const num = (v) => typeof v === "number" && Number.isFinite(v);

/** The stored layout, read defensively (hand-edited / older / corrupt storage never breaks the page): every default card is there, with the
 *  stored fields that are valid; cards the page registers later keep whatever was stored for them. */
export function parseLayout(text) {
  const layout = defaultLayout();
  let raw = null;
  try { raw = JSON.parse(text ?? "null"); } catch { /* corrupt: the defaults */ }
  const stored = raw && typeof raw === "object" && raw.panels && typeof raw.panels === "object" ? raw.panels : {};
  for (const [id, s] of Object.entries(stored)) {
    if (!s || typeof s !== "object" || id === "__proto__") continue;
    const base = layout.panels[id] ?? cardState({ dock: null });
    const dock = EDGES.includes(s.dock) ? s.dock : s.dock === null && (num(s.x) && num(s.y)) ? null : base.dock;
    layout.panels[id] = {
      dock,
      order: num(s.order) ? s.order : base.order,
      x: dock ? null : num(s.x) ? s.x : base.x ?? MARGIN,
      y: dock ? null : num(s.y) ? s.y : base.y ?? MARGIN,
      folded: typeof s.folded === "boolean" ? s.folded : base.folded,
    };
  }
  return layout;
}

/** The ids a stored layout names. A card not among them was never touched by this visitor: its first-visit state is the page's to refine
 *  (`register(…, { folded })`), a stored choice always wins. */
export function storedPanelIds(text) {
  try {
    const raw = JSON.parse(text ?? "null");
    return raw && typeof raw === "object" && raw.panels && typeof raw.panels === "object" ? Object.keys(raw.panels) : [];
  } catch { return []; }
}

export function serializeLayout(layout) {
  const panels = {};
  for (const [id, s] of Object.entries(layout.panels)) panels[id] = s.dock ? { dock: s.dock, order: s.order, folded: s.folded } : { dock: null, x: Math.round(s.x), y: Math.round(s.y), folded: s.folded };
  return JSON.stringify({ v: 1, panels });
}

const withCard = (layout, id, patch) => ({ ...layout, panels: { ...layout.panels, [id]: { ...(layout.panels[id] ?? cardState({ dock: null })), ...patch } } });

export const foldPanel = (layout, id, folded) => withCard(layout, id, { folded: !!folded });
/** A card set down at (x, y) with no dock. */
export const moveToFloat = (layout, id, x, y) => withCard(layout, id, { dock: null, x, y, order: 0 });
/** The ids docked to `edge`, in their order (ties: the order of the ids in the layout). */
export const dockedIds = (layout, edge) => Object.entries(layout.panels).map(([id, s], i) => ({ id, s, i })).filter(({ s }) => s.dock === edge).sort((a, b) => a.s.order - b.s.order || a.i - b.i).map(({ id }) => id);
/** A card docked to `edge`, in front of the card `beforeId` (null / not docked there = at the end); the edge's orders are renumbered 0..n-1. */
export function moveToDock(layout, id, edge, beforeId = null) {
  const ids = dockedIds(layout, edge).filter((x) => x !== id);
  const at = beforeId ? ids.indexOf(beforeId) : -1;
  ids.splice(at < 0 ? ids.length : at, 0, id);
  let next = withCard(layout, id, { dock: edge, x: null, y: null });
  ids.forEach((x, order) => { next = withCard(next, x, { order }); });
  return next;
}

// ------------------------------------------------------------------ placement
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** A floating card of natural size {w, h} wanted at (x, y), put on-screen: fully inside the window when it fits. A card taller than the window
 *  cannot, so it keeps its y (down to a header's worth above the bottom) and scrolls inside itself (maxH). */
export function floatRect({ x, y }, { w, h }, viewport) {
  const cw = Math.min(w, viewport.w);
  const top = clamp(y ?? MARGIN, 0, viewport.h - (h <= viewport.h ? h : MIN_H));
  const left = clamp(x ?? MARGIN, 0, viewport.w - cw);
  const maxH = Math.max(MIN_H, viewport.h - top);
  return { x: Math.round(left), y: Math.round(top), w: cw, h: Math.min(h, maxH), maxH };
}

/** Flow the docked cards of the four edges: lists[edge] = [{ id, w, h }] in dock order -> { [id]: { x, y, w, h, maxH } }. A window too small for
 *  all its rows / columns does not lose a card off its edge: the last ones overlap inside the window (they stay reachable). */
export function flowDocks(lists, viewport, insets = INSETS) {
  const out = {};
  const availW = Math.max(160, viewport.w - insets.left - insets.right);
  const bandCap = Math.max(160, Math.floor((viewport.h - insets.top - insets.bottom) * (lists.top?.length && lists.bottom?.length ? BAND_SHARE_BOTH : BAND_SHARE)));
  const rows = (list) => { // top / bottom: cards side by side, a new row when the next does not fit
    const rs = [];
    let cur = null;
    for (const p of list) {
      const w = Math.min(p.w, availW), h = Math.min(p.h, bandCap);
      if (!cur || cur.w + MARGIN + w > availW) { cur = { items: [], w: -MARGIN, h: 0 }; rs.push(cur); }
      cur.w += MARGIN + w;
      cur.h = Math.max(cur.h, h);
      cur.items.push({ id: p.id, w, h });
    }
    return rs;
  };
  const bandH = (rs) => rs.reduce((a, r) => a + r.h, 0) + MARGIN * Math.max(0, rs.length - 1);
  const topRows = rows(lists.top ?? []), bottomRows = rows(lists.bottom ?? []);
  let y = insets.top;
  for (const r of topRows) {
    let x = insets.left;
    for (const it of r.items) { out[it.id] = { x, y, w: it.w, h: it.h, maxH: bandCap }; x += it.w + MARGIN; }
    y += r.h + MARGIN;
  }
  y = viewport.h - insets.bottom;
  for (const r of bottomRows) {
    y -= r.h;
    let x = insets.left;
    for (const it of r.items) { out[it.id] = { x, y: y + r.h - it.h, w: it.w, h: it.h, maxH: bandCap }; x += it.w + MARGIN; } // flush with the row's bottom
    y -= MARGIN;
  }
  // left / right: columns between the two bands, filled top to bottom; a card that does not fit the rest of its column starts the next one
  const y0 = insets.top + (topRows.length ? bandH(topRows) + MARGIN : 0);
  const y1 = viewport.h - insets.bottom - (bottomRows.length ? bandH(bottomRows) + MARGIN : 0);
  const availH = Math.max(MIN_H, y1 - y0);
  const columns = (list) => {
    const cols = [];
    let cur = null, cy = y0;
    for (const p of list) {
      const w = Math.min(p.w, availW), h = Math.min(p.h, availH);
      if (!cur || (cur.items.length && cy + h > y1)) { cur = { items: [], w: 0 }; cols.push(cur); cy = y0; }
      cur.items.push({ id: p.id, w, h, y: cy });
      cur.w = Math.max(cur.w, w);
      cy += h + MARGIN;
    }
    return cols;
  };
  let x = insets.left;
  for (const c of columns(lists.left ?? [])) { for (const it of c.items) out[it.id] = { x, y: it.y, w: it.w, h: it.h, maxH: availH }; x += c.w + MARGIN; }
  x = viewport.w - insets.right; // the right edge of the column; further columns go toward the middle
  for (const c of columns(lists.right ?? [])) { for (const it of c.items) out[it.id] = { x: x - it.w, y: it.y, w: it.w, h: it.h, maxH: availH }; x -= c.w + MARGIN; }
  for (const r of Object.values(out)) { r.x = Math.round(clamp(r.x, 0, viewport.w - r.w)); r.y = Math.round(clamp(r.y, 0, viewport.h - r.h)); }
  return out;
}

/**
 * Where every VISIBLE card goes. `visible` = [{ id, w, h }] with the card's natural size (h = its whole content height). `dragId` = a card in the
 * hand of the pointer: it is left out (the others close up around the gap) — unless `preview` = { edge, beforeId } says it would dock there on
 * release, then it is flowed in as if docked and its slot is the snap preview. -> { [id]: { x, y, w, h, maxH } }
 */
export function placePanels(layout, visible, viewport, { insets = INSETS, dragId = null, preview = null } = {}) {
  const out = {};
  const lists = { top: [], left: [], right: [], bottom: [] };
  const docked = [];
  visible.forEach((p, rank) => {
    if (p.id === dragId) return;
    const st = layout.panels[p.id];
    if (st?.dock) docked.push({ ...p, edge: st.dock, order: st.order ?? 0, rank });
    else out[p.id] = floatRect({ x: st?.x, y: st?.y }, p, viewport);
  });
  docked.sort((a, b) => a.order - b.order || a.rank - b.rank);
  for (const p of docked) lists[p.edge].push({ id: p.id, w: p.w, h: p.h });
  const me = preview && dragId ? visible.find((p) => p.id === dragId) : null;
  if (me && lists[preview.edge]) {
    const list = lists[preview.edge];
    const at = preview.beforeId ? list.findIndex((p) => p.id === preview.beforeId) : -1;
    list.splice(at < 0 ? list.length : at, 0, { id: me.id, w: me.w, h: me.h });
  }
  return Object.assign(out, flowDocks(lists, viewport, insets));
}

// ------------------------------------------------------------------ the drag's decisions
/** The edge a pointer at {x, y} is docking to: the nearest window edge within `threshold`; a corner picks its nearer edge (a tie: top, left, right, bottom). */
export function snapEdge({ x, y }, viewport, threshold = SNAP_DISTANCE) {
  const dist = { top: y, left: x, right: viewport.w - x, bottom: viewport.h - y };
  let best = null;
  for (const e of EDGES) if (dist[e] <= threshold && (best === null || dist[e] < dist[best])) best = e;
  return best;
}

/** Where, within `edge`'s docked cards (`rects` = [{ id, x, y, w, h }] in dock order), a card released at `pointer` goes: the id it goes in
 *  front of, null = last. The nearest docked card decides: the pointer on its first half (left of the middle in a row, above it in a column) = before it. */
export function dropTarget(edge, pointer, rects) {
  if (!rects.length) return null;
  let best = 0, bd = Infinity;
  rects.forEach((r, i) => { const d = Math.hypot(pointer.x - (r.x + r.w / 2), pointer.y - (r.y + r.h / 2)); if (d < bd) { bd = d; best = i; } });
  const r = rects[best];
  const early = edge === "top" || edge === "bottom" ? pointer.x < r.x + r.w / 2 : pointer.y < r.y + r.h / 2;
  return early ? r.id : rects[best + 1]?.id ?? null;
}

/** The placed rects (placePanels' output) of the cards docked to `edge`, in dock order. */
export const dockedRects = (layout, placed, edge) => dockedIds(layout, edge).filter((id) => placed[id]).map((id) => ({ id, ...placed[id] }));

// ------------------------------------------------------------------ the DOM controller
const INTERACTIVE = "button, a, input, select, textarea, label, summary";

/**
 * Drive the cards of one page. `env` = { window, document, storage } (the page's own; a test passes fakes).
 *   panels.register(id, el, { handle = ".head", foldOnClick = true, folded, dock, order, x, y }) — a card: `handle` is the header selector (a direct
 *     child of `el`; null = the whole card drags, no fold); the page's own show / hide (`el.style.display`) and re-render (`el.innerHTML = …`) are
 *     watched; `folded` is the page's first-visit state of the card (a stored choice wins; reset() returns to it); dock / order / x / y are the
 *     layout of a card the module does not know yet.
 *   panels.reflow(), .reset(), .setFolded(id, on), .isFolded(id), .layout()
 */
export function createPanels({ window: win, document: doc, storage = null, key = PANELS_STORAGE_KEY } = {}) {
  let layout = defaultLayout();
  let touched = new Set(); // the cards the stored layout names
  try { const text = storage?.getItem(key); layout = parseLayout(text); touched = new Set(storedPanelIds(text)); } catch { /* storage off: this visit only */ }
  const entries = new Map();
  const stack = []; // ids, the front-most last
  let raf = 0, drag = null, press = null, snapEl = null;
  const save = () => { try { storage?.setItem(key, serializeLayout(layout)); } catch { /* storage off */ } };
  const viewport = () => ({ w: win.innerWidth, h: win.innerHeight });
  const visible = (e) => win.getComputedStyle(e.el).display !== "none";
  const measure = (el) => ({ w: el.offsetWidth, h: el.scrollHeight + (el.offsetHeight - el.clientHeight) });
  const schedule = () => { if (!raf) raf = win.requestAnimationFrame(() => { raf = 0; reflow(); }); };

  function put(e, r) { // write a placement; only what changed
    const key2 = `${r.x}|${r.y}|${r.maxH}`;
    if (e.placed === key2) return;
    e.placed = key2;
    Object.assign(e.el.style, { left: `${r.x}px`, top: `${r.y}px`, right: "auto", bottom: "auto", maxHeight: `${Math.round(r.maxH)}px` });
  }
  function raise(e) {
    const i = stack.indexOf(e.id);
    if (i >= 0) stack.splice(i, 1);
    stack.push(e.id);
    stack.forEach((id, n) => { entries.get(id).el.style.zIndex = String(10 + n); });
  }
  function snapBox(r) {
    if (!snapEl) { snapEl = doc.createElement("div"); snapEl.id = "panel-snap"; doc.body.appendChild(snapEl); }
    if (!r) { snapEl.style.display = "none"; return; }
    Object.assign(snapEl.style, { display: "block", left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  }

  function reflow() {
    const vis = [...entries.values()].filter((e) => { const v = visible(e); e.wasVisible = v; return v; });
    const sizes = vis.map((e) => ({ id: e.id, ...measure(e.el) }));
    const dragId = drag?.id ?? null;
    const placed = placePanels(layout, sizes, viewport(), { dragId, preview: drag?.preview ?? null });
    for (const e of vis) {
      if (e.id === dragId) continue; // in the hand: it follows the pointer; its slot (placed[dragId], when it would dock) is the snap preview
      put(e, placed[e.id]);
      if (!e.settled) { e.settled = true; win.requestAnimationFrame(() => e.el.classList.add("settle")); } // animate moves from now on, not the first placement
    }
    if (drag) snapBox(drag.preview ? placed[dragId] : null);
  }

  // ---- folding
  function setFolded(id, on) {
    const e = entries.get(id);
    layout = foldPanel(layout, id, on);
    if (e) { e.el.classList.toggle("folded", !!on); e.fold?.setAttribute("aria-expanded", String(!on)); }
    save();
    schedule();
  }
  const isFolded = (id) => !!layout.panels[id]?.folded;

  // ---- a card's header: the fold button; redone whenever the page re-renders the card
  function decorate(e) {
    e.el.classList.add("panel");
    const head = e.handle ? e.el.querySelector(`:scope > ${e.handle}`) : null;
    if (!e.handle) e.el.classList.add("grab");
    if (!head) return;
    if (!head.title) head.title = "drag to move · drag to a window edge to dock · click to fold / unfold";
    if (head.querySelector(".pfold")) return;
    const b = doc.createElement("button");
    b.className = "pbtn pfold";
    b.type = "button";
    b.title = "fold / unfold";
    b.setAttribute("aria-label", `fold / unfold ${e.id}`);
    b.setAttribute("aria-expanded", String(!isFolded(e.id)));
    b.addEventListener("click", () => setFolded(e.id, !isFolded(e.id)));
    head.insertBefore(b, head.querySelector(".x"));
    e.fold = b;
  }

  // ---- dragging
  function begin(e, ev) {
    const rect = e.el.getBoundingClientRect();
    drag = { id: e.id, grab: { x: press.x - rect.left, y: press.y - rect.top }, size: { ...measure(e.el), w: rect.width }, preview: null, pos: { x: rect.left, y: rect.top } };
    e.el.classList.add("dragging");
    e.el.setPointerCapture?.(ev.pointerId); // from here on every pointer event (and the click that ends it) goes to the card, not to the map under it
    raise(e);
  }
  function move(e, ev) {
    const vp = viewport();
    const pointer = { x: ev.clientX, y: ev.clientY };
    const r = floatRect({ x: pointer.x - drag.grab.x, y: pointer.y - drag.grab.y }, drag.size, vp);
    drag.pos = { x: r.x, y: r.y };
    Object.assign(e.el.style, { left: `${r.x}px`, top: `${r.y}px`, right: "auto", bottom: "auto", maxHeight: `${Math.round(r.maxH)}px` });
    e.placed = null;
    const edge = snapEdge(pointer, vp);
    drag.preview = null;
    if (edge) {
      const vis = [...entries.values()].filter(visible).map((x) => ({ id: x.id, ...measure(x.el) }));
      const others = placePanels(layout, vis, vp, { dragId: drag.id }); // where the others stand without it: stable, so the target does not flicker
      drag.preview = { edge, beforeId: dropTarget(edge, pointer, dockedRects(layout, others, edge)) };
    }
    reflow();
  }
  function end(e, commit) {
    const d = drag;
    drag = null;
    e.el.classList.remove("dragging");
    if (commit) layout = d.preview ? moveToDock(layout, d.id, d.preview.edge, d.preview.beforeId) : moveToFloat(layout, d.id, d.pos.x, d.pos.y);
    e.placed = null;
    snapBox(null);
    if (commit) save();
    reflow();
  }
  function onDown(e, ev) {
    raise(e);
    if (ev.button !== 0 || press) return;
    const t = ev.target;
    if (t.closest?.(INTERACTIVE)) return; // a button / field of the card: not a drag handle (the fold button folds, it does not drag)
    const head = e.handle ? t.closest?.(e.handle) : e.el;
    if (!head || !e.el.contains(head) || (e.handle && head.parentElement !== e.el)) return;
    press = { id: e.id, pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
  }
  function onMove(e, ev) {
    if (!press || press.id !== e.id || ev.pointerId !== press.pointerId) return;
    if (!drag) {
      if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_SLOP) return;
      begin(e, ev);
    }
    move(e, ev);
  }
  function onUp(e, ev, cancelled = false) {
    if (!press || press.id !== e.id || (ev.pointerId != null && ev.pointerId !== press.pointerId)) return;
    const wasDrag = !!drag;
    press = null;
    if (wasDrag) end(e, !cancelled);
    else if (!cancelled && e.foldOnClick && e.handle) setFolded(e.id, !isFolded(e.id)); // a plain click on the header
  }

  // the first-visit state of a card the module does not know (`register`'s dock / order / x / y; none = the end of the right-hand column)
  const unknownCard = (dflt) => cardState(dflt.dock !== undefined || dflt.x !== undefined ? dflt : { dock: "right", order: 99 });
  function register(id, el, { handle = ".head", foldOnClick = true, folded, ...dflt } = {}) {
    if (!layout.panels[id]) layout = { ...layout, panels: { ...layout.panels, [id]: unknownCard(dflt) } };
    if (folded !== undefined && !touched.has(id)) layout = foldPanel(layout, id, folded);
    const e = { id, el, handle, foldOnClick, foldedDefault: folded, dflt, placed: null, settled: false, wasVisible: false, fold: null };
    entries.set(id, e);
    stack.push(id);
    decorate(e);
    el.classList.toggle("folded", isFolded(id));
    el.addEventListener("pointerdown", (ev) => onDown(e, ev));
    el.addEventListener("pointermove", (ev) => onMove(e, ev));
    el.addEventListener("pointerup", (ev) => onUp(e, ev));
    el.addEventListener("pointercancel", (ev) => onUp(e, ev, true));
    el.addEventListener("lostpointercapture", (ev) => onUp(e, ev, true));
    new win.MutationObserver((records) => { // the page re-rendered the card (a new header) / showed or hid it
      let changed = false;
      for (const r of records) if (r.type === "childList") { decorate(e); changed = true; }
      if (changed || visible(e) !== e.wasVisible) schedule();
    }).observe(el, { childList: true, attributes: true, attributeFilter: ["style"] });
    if (win.ResizeObserver) new win.ResizeObserver(schedule).observe(el); // its content grew / shrank: the stack closes up around it
    raise(e);
    schedule();
  }
  win.addEventListener("resize", schedule);
  win.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && drag) { const e = entries.get(drag.id); press = null; end(e, false); } });

  return {
    register,
    reflow,
    layout: () => layout,
    isFolded,
    setFolded,
    reset() {
      layout = defaultLayout();
      for (const e of entries.values()) {
        if (!layout.panels[e.id]) layout = { ...layout, panels: { ...layout.panels, [e.id]: unknownCard(e.dflt) } }; // a card of the page's own (e.g. the search box): back where it was registered
        if (e.foldedDefault !== undefined) layout = foldPanel(layout, e.id, e.foldedDefault);
        e.el.classList.toggle("folded", isFolded(e.id));
        e.fold?.setAttribute("aria-expanded", String(!isFolded(e.id)));
      }
      save();
      schedule();
    },
  };
}
