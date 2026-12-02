// genmap-panels — the floating windows of the viewer page (WORLD, Wand / Items, Fungal shifts, Alchemy, Perks, the info box, the search bar, the
// zones key), laid out like a browser's tabs: every card is a TAB, a window holds one or more tabs under a strip, and
//   * drag a tab (or a one-tab window's header) onto another window's tab strip and it joins that window as a tab, like dropping a browser tab
//     into another browser window; drag a tab out of a strip and it becomes a window of its own, wherever you drop it;
//   * drag a window by the empty part of its strip to move it; drag any edge or corner to resize it; click the active tab, or the fold button,
//     to fold the window onto its strip;
//   * close a tab (the card's own ✕) and the card forgets everything: opened again it comes back in its default window, at the default place and
//     size — and a page reload does the same, the tool cards are closed then.
// There is no docking and no automatic flow: windows are free, stacked front to back (a click raises one), and the stack of a window's tabs is
// how the page stays small.
//
// Two layers, tested in src/research/tests/generator-test/genmap-panels.test.mjs:
//   * PURE: the layout state (windows, their tabs and active tab, where each one sits and how big it is), its storage format, the placement of the
//     windows in the viewport (`windowRect` / `placeWindows`: pinned to the nearest corner, always on-screen), the resize and the tab-drop
//     decisions (`resizeRect`, `stripTarget`);
//   * `createPanels`: the DOM controller — pointer events on the tabs / headers / edges, the drop hint, size / visibility watching, localStorage.
// It touches nothing but the elements it is given (`window`, `document` and the storage are injected), and imports nothing.
//
// A window's place is PINNED: `ax` ("l" / "r", "c" for the first-visit centre of the search bar) and `ay` ("t" / "b") name the nearest edges and
// `x` / `y` are the offsets from them, so a window kept at the bottom-left stays there when the browser window is resized. `w` / `h` = null mean
// "the card's own size" (its width from the page's CSS, its height = its content, scrolling inside the room that is left); a resize sets them.

export const PANELS_STORAGE_KEY = "noita-livemap:panels";
export const MARGIN = 8; // the gap between a window and the window edge
export const DRAG_SLOP = 4; // pointer travel (px) below which a press on a header / tab is a click, not a drag
export const MIN_W = 200, MIN_H = 90; // the least a resize leaves
export const BOTTOM_INSET = 40; // the status line's height: the info box rests above it
export const BOTTOM_PIN = 72; // a short window whose bottom is this close to the viewport's bottom is pinned to it
const MIN_ROOM = 120; // the least height an auto-height window gets
export const RESIZE_DIRS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

// ------------------------------------------------------------------ where a card starts
/** The first-visit windows. A card is registered with a `home`: one of these keys (the cards of a home share ITS window, as tabs) or a spec of its
 *  own (then it is a window by itself). `w` / `h` null = the card's own CSS size. */
export const HOMES = {
  world: { w: 276, h: null, ax: "l", ay: "t", x: MARGIN, y: MARGIN },
  tools: { w: 392, h: null, ax: "r", ay: "t", x: MARGIN, y: MARGIN },
  about: { w: 352, h: null, ax: "l", ay: "b", x: MARGIN, y: BOTTOM_INSET },
  legend: { w: null, h: null, ax: "l", ay: "t", x: 292, y: MARGIN }, // right of WORLD (8 + 276 wide + a gap)
  search: { w: null, h: null, ax: "c", ay: "t", x: 0, y: MARGIN }, // the top centre
};

// ------------------------------------------------------------------ the layout state
// layout = { windows: [window], next } — `windows` in stacking order, the front-most last.
// window = { id, key, tabs: [cardId], active, ax, ay, x, y, w, h, folded }; `key` = the home it was opened for (null for a window the user made).
export const emptyLayout = () => ({ windows: [], next: 1 });
const num = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export const windowOf = (layout, id) => layout.windows.find((w) => w.tabs.includes(id)) ?? null;
const mapWin = (layout, winId, f) => ({ ...layout, windows: layout.windows.map((w) => (w.id === winId ? f(w) : w)) });
const homeSpec = (home) => (typeof home === "string" ? (Object.hasOwn(HOMES, home) ? HOMES[home] : HOMES.tools) : home);
/** The window with `id` taken out of its tabs (the active tab: the one that slides into its place); null when it was the last tab. */
function without(w, id) {
  const tabs = w.tabs.filter((t) => t !== id);
  if (!tabs.length) return null;
  return { ...w, tabs, active: w.active === id ? tabs[Math.min(w.tabs.indexOf(id), tabs.length - 1)] : w.active };
}

/** Bring a window to the front of the stack. */
export function raiseWindow(layout, winId) {
  const i = layout.windows.findIndex((w) => w.id === winId);
  if (i < 0 || i === layout.windows.length - 1) return layout;
  return { ...layout, windows: [...layout.windows.filter((w) => w.id !== winId), layout.windows[i]] };
}
export const foldWindow = (layout, winId, folded) => mapWin(layout, winId, (w) => ({ ...w, folded: !!folded }));
/** Make `id` the shown tab of its window (an unfolded one) and raise the window. */
export function setActive(layout, id) {
  const w = windowOf(layout, id);
  return w ? raiseWindow(mapWin(layout, w.id, (x) => ({ ...x, active: id, folded: false })), w.id) : layout;
}

/** A card is opened: a tab of the window of its home when that one is open (and the card may be a tab), else a window of its own at the home's
 *  place. Either way it is the shown tab and the window is in front. `home` = a key of HOMES or a spec; `folded` = a new window starts folded. */
export function openCard(layout, id, { home = "tools", folded = false, tabbable = true } = {}) {
  if (windowOf(layout, id)) return layout;
  const key = typeof home === "string" ? home : null;
  const host = key && tabbable ? layout.windows.find((w) => w.key === key) : null;
  if (host) return raiseWindow(mapWin(layout, host.id, (w) => ({ ...w, tabs: [...w.tabs, id], active: id, folded: false })), host.id);
  const s = homeSpec(home);
  const win = { id: `w${layout.next}`, key, tabs: [id], active: id, ax: s.ax, ay: s.ay, x: s.x, y: s.y, w: s.w ?? null, h: s.h ?? null, folded: !!folded };
  return { windows: [...layout.windows, win], next: layout.next + 1 };
}

/** A card is closed: its tab goes; an empty window goes with it. Nothing of its place or size is kept (the next opening is a first visit). */
export function closeCard(layout, id) {
  const w = windowOf(layout, id);
  if (!w) return layout;
  const rest = without(w, id);
  return { ...layout, windows: layout.windows.flatMap((x) => (x.id !== w.id ? [x] : rest ? [rest] : [])) };
}

/** The window's place from an absolute rectangle: pinned to the left or right edge, whichever its middle is nearer; to the top edge, unless it is a
 *  short window resting on the bottom (wholly in the lower half, within BOTTOM_PIN px of the bottom): a window that changes height — it folds, its
 *  shown tab changes — must keep its header where the user put it, so only the info-box kind of window grows upward. */
export function pinned(rect, viewport) {
  const ax = rect.x + rect.w / 2 < viewport.w / 2 ? "l" : "r", ay = rect.y >= viewport.h / 2 && viewport.h - (rect.y + rect.h) <= BOTTOM_PIN ? "b" : "t";
  return { ax, ay, x: Math.max(0, Math.round(ax === "l" ? rect.x : viewport.w - rect.x - rect.w)), y: Math.max(0, Math.round(ay === "t" ? rect.y : viewport.h - rect.y - rect.h)) };
}
/** A window moved to (x, y); `size` = its placed {w, h} (the pins need them). */
export const setWindowPos = (layout, winId, { x, y }, size, viewport) => mapWin(layout, winId, (w) => ({ ...w, ...pinned({ x, y, w: size.w, h: size.h }, viewport) }));
/** A window resized to `rect` by dragging the `dir` handle: only the dimension(s) that handle moves become a user-set size. */
export const setWindowRect = (layout, winId, rect, dir, viewport) => mapWin(layout, winId, (w) => ({
  ...w, ...pinned(rect, viewport), w: dir.includes("e") || dir.includes("w") ? Math.round(rect.w) : w.w, h: dir.includes("n") || dir.includes("s") ? Math.round(rect.h) : w.h,
}));

/** A tab dragged out of a multi-tab window: it becomes a window of its own, at `rect` (where the source window stands now), the source's size.
 *  -> { layout, winId } (a one-tab window is returned as it is). */
export function detachTab(layout, id, rect, viewport) {
  const src = windowOf(layout, id);
  if (!src || src.tabs.length < 2) return { layout, winId: src?.id ?? null };
  const win = { id: `w${layout.next}`, key: null, tabs: [id], active: id, ...pinned(rect, viewport), w: Math.round(rect.w), h: src.h, folded: false };
  return { layout: { windows: [...layout.windows.map((w) => (w.id === src.id ? without(w, id) : w)), win], next: layout.next + 1 }, winId: win.id };
}

/** A tab dropped on a strip: `id` joins window `winId` at `index` (0..tabs.length), becomes its shown tab; its old window goes when that was its
 *  last tab. */
export function mergeTab(layout, id, winId, index) {
  const from = windowOf(layout, id), to = layout.windows.find((w) => w.id === winId);
  if (!from || !to || from.id === to.id) return layout;
  const tabs = [...to.tabs];
  tabs.splice(clamp(index, 0, tabs.length), 0, id);
  const windows = layout.windows.flatMap((w) => (w.id === from.id ? (without(w, id) ? [without(w, id)] : []) : w.id === to.id ? [{ ...w, tabs, active: id, folded: false }] : [w]));
  return raiseWindow({ ...layout, windows }, to.id);
}

/** The layout of a card that was open when the page loaded, put back from `stored` (parseLayout's result): the stored window is re-created for
 *  the first of its cards to arrive, the others take their stored order in it. null = the card is not in the stored layout (open it by default). */
export function restoreCard(layout, stored, id) {
  if (windowOf(layout, id)) return layout;
  const sw = stored.windows.find((w) => w.tabs.includes(id));
  if (!sw) return null;
  const live = layout.windows.find((w) => w.from === sw.id);
  if (!live) return { windows: [...layout.windows, { ...sw, id: `w${layout.next}`, from: sw.id, tabs: [id], active: id }], next: layout.next + 1 };
  const at = live.tabs.filter((t) => sw.tabs.indexOf(t) < sw.tabs.indexOf(id)).length;
  const tabs = [...live.tabs];
  tabs.splice(at, 0, id);
  return mapWin(layout, live.id, (w) => ({ ...w, tabs, active: sw.active === id ? id : w.active }));
}

// ------------------------------------------------------------------ storage
/** The stored layout, read defensively (hand-edited / older / corrupt storage never breaks the page): only well-formed windows, each card in one. */
export function parseLayout(text) {
  const layout = emptyLayout();
  let raw = null;
  try { raw = JSON.parse(text ?? "null"); } catch { /* corrupt: nothing stored */ }
  if (!raw || typeof raw !== "object" || raw.v !== 2 || !Array.isArray(raw.windows)) return layout;
  const seen = new Set();
  for (const s of raw.windows) {
    if (!s || typeof s !== "object" || !Array.isArray(s.tabs)) continue;
    const tabs = [];
    for (const t of s.tabs) if (typeof t === "string" && t && !seen.has(t)) { seen.add(t); tabs.push(t); }
    if (!tabs.length) continue;
    layout.windows.push({
      id: `w${layout.next++}`, key: typeof s.key === "string" ? s.key : null, tabs, active: tabs.includes(s.active) ? s.active : tabs[0],
      ax: s.ax === "r" || s.ax === "c" ? s.ax : "l", ay: s.ay === "b" ? "b" : "t", x: num(s.x) ? s.x : MARGIN, y: num(s.y) ? s.y : MARGIN,
      w: num(s.w) && s.w >= MIN_W ? s.w : null, h: num(s.h) && s.h >= MIN_H ? s.h : null, folded: s.folded === true,
    });
  }
  return layout;
}

/** Only the windows that are open are in the layout, so only they are stored (a closed card is a first visit). */
export function serializeLayout(layout) {
  return JSON.stringify({
    v: 2,
    windows: layout.windows.map((w) => ({ key: w.key, tabs: w.tabs, active: w.active, ax: w.ax, ay: w.ay, x: Math.round(w.x), y: Math.round(w.y), w: w.w == null ? null : Math.round(w.w), h: w.h == null ? null : Math.round(w.h), folded: w.folded })),
  });
}

// ------------------------------------------------------------------ placement
/** Where a window stands: `nat` = its shown card's natural size {w, h (its whole content), autoW (the card sizes its own width while folded)}.
 *  Pinned to its corner, wholly inside the viewport. An auto-height window shows its whole content when the viewport has the room for it (sliding up
 *  when the room below its top is too short), else it keeps its top and its card scrolls inside the room that is left; a size the user set is kept
 *  as far as the viewport allows. -> { x, y, w, h, maxH } */
export function windowRect(win, nat, viewport) {
  const { w: vw, h: vh } = viewport;
  const w = Math.min(Math.max(1, nat.autoW ? nat.w : win.w ?? nat.w), vw);
  const left = win.ax === "r" ? vw - win.x - w : win.ax === "c" ? vw / 2 - w / 2 + win.x : win.x;
  let h, top, maxH;
  if (win.h != null && !win.folded) { // a height the user set
    h = Math.min(win.h, vh); maxH = h;
    top = win.ay === "b" ? vh - win.y - h : win.y;
  } else if (win.ay === "b") { // grows upward from its bottom offset
    maxH = Math.max(MIN_ROOM, vh - win.y - MARGIN);
    h = Math.min(nat.h, maxH);
    top = vh - win.y - h;
  } else if (nat.h <= vh - 2 * MARGIN) { // grows downward from its top offset; it fits the viewport: wholly on-screen
    h = nat.h;
    top = clamp(win.y, 0, vh - h);
    maxH = vh - top;
  } else { // taller than the viewport: it keeps its top and scrolls in what is left
    top = clamp(win.y, 0, vh - MIN_ROOM);
    maxH = Math.max(MIN_ROOM, vh - top - MARGIN);
    h = maxH;
  }
  h = Math.round(h);
  return { x: Math.round(clamp(left, 0, vw - w)), y: Math.round(clamp(top, 0, vh - h)), w: Math.round(w), h, maxH: Math.round(maxH) };
}
/** Every window of the layout: naturals = { [winId]: nat } -> { [winId]: rect }. */
export function placeWindows(layout, naturals, viewport) {
  const out = {};
  for (const w of layout.windows) if (naturals[w.id]) out[w.id] = windowRect(w, naturals[w.id], viewport);
  return out;
}

// ------------------------------------------------------------------ the gestures' decisions
/** `start` = the window's rectangle when the press began, `dir` = the handle (n s e w ne nw se sw), (dx, dy) = the pointer's travel. The opposite
 *  edge(s) stay where they are; nothing goes below the minimum or out of the viewport. */
export function resizeRect(start, dir, dx, dy, viewport, { minW = MIN_W, minH = MIN_H } = {}) {
  let { x, y, w, h } = start;
  const right = x + w, bottom = y + h;
  if (dir.includes("e")) w = clamp(start.w + dx, minW, viewport.w - x);
  if (dir.includes("s")) h = clamp(start.h + dy, minH, viewport.h - y);
  if (dir.includes("w")) { x = clamp(x + dx, 0, right - minW); w = right - x; }
  if (dir.includes("n")) { y = clamp(y + dy, 0, bottom - minH); h = bottom - y; }
  return { x, y, w, h };
}

/** Where a tab dropped at `pointer` goes: `strips` = the other windows front to back, each { winId, rect (the window), strip ({x, y, w, h}: its
 *  tab strip), tabbable, tabs: [{ id, x, w }] }. Only the front-most window under the pointer counts, and only its strip takes a tab; the index is
 *  the number of its tabs whose middle is left of the pointer. -> { winId, index, strip, mark (x of the insertion line) } or null. */
export function stripTarget(pointer, strips) {
  for (const s of strips) {
    const r = s.rect;
    if (pointer.x < r.x || pointer.x >= r.x + r.w || pointer.y < r.y || pointer.y >= r.y + r.h) continue;
    const st = s.strip;
    if (!s.tabbable || pointer.y < st.y || pointer.y >= st.y + st.h) return null;
    let index = 0;
    s.tabs.forEach((t, i) => { if (pointer.x >= t.x + t.w / 2) index = i + 1; });
    const at = s.tabs[index], last = s.tabs[s.tabs.length - 1];
    return { winId: s.winId, index, strip: st, mark: at ? at.x : last ? last.x + last.w : st.x };
  }
  return null;
}

// ------------------------------------------------------------------ the DOM controller
const INTERACTIVE = "button, a, input, select, textarea, label, summary";
const CURSOR = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
const GRIP = 14, EDGE = 7; // a resize handle: a corner is GRIP square, an edge EDGE thick, most of it outside the window

/**
 * Drive the cards of one page. `env` = { window, document, storage } (the page's own; a test passes fakes).
 *   panels.register(id, el, { handle = ".head", foldOnClick = true, folded, home, tabbable, resizable, tab, foldedWidth }) — a card: `handle` is the
 *     header selector (a direct child of `el`; null = the whole card drags, it is no tab and has no strip); the page's own show / hide
 *     (`el.style.display`) and re-render (`el.innerHTML = …`) are watched — a card shown is OPEN, hidden is CLOSED; `home` = a key of HOMES or a spec
 *     (default "tools"); `tabbable` = the card may be stacked with others (default: it has a header); `resizable` likewise; `tab` = its label on
 *     a strip (default: its header's h3); `folded` = a window opened for it starts folded; `foldedWidth: "auto"` = the card sizes its own width
 *     while folded (the page's CSS).
 *   panels.reflow(), .reset(), .setFolded(id, on), .isFolded(id), .isOpen(id), .focus(id), .layout()
 */
export function createPanels({ window: win, document: doc, storage = null, key = PANELS_STORAGE_KEY } = {}) {
  let layout = emptyLayout(), stored = emptyLayout();
  try { stored = parseLayout(storage?.getItem(key)); } catch { /* storage off: this visit only */ }
  const entries = new Map();
  const grips = new Map(); // winId -> { [dir]: element } (resize handles; page-level elements, they must not scroll with a card)
  let raf = 0, press = null, gesture = null, placed = {}, shield = null, snapEl = null, markEl = null;
  const save = () => { try { storage?.setItem(key, serializeLayout(layout)); } catch { /* storage off */ } };
  const viewport = () => ({ w: win.innerWidth, h: win.innerHeight });
  const visible = (e) => win.getComputedStyle(e.el).display !== "none";
  const measure = (el) => ({ w: el.offsetWidth, h: el.scrollHeight + (el.offsetHeight - el.clientHeight) });
  const schedule = () => { if (!raf) raf = win.requestAnimationFrame(() => { raf = 0; reflow(); }); };
  const headOf = (e) => (e.handle ? e.el.querySelector(`:scope > ${e.handle}`) : null);
  const tabLabel = (e) => e.tab ?? headOf(e)?.querySelector("h3")?.textContent?.trim() ?? e.id;

  // ---- open / closed: what the page shows is open; a card that closes forgets its window
  function syncOpen() {
    let changed = false;
    for (const e of entries.values()) {
      const v = visible(e);
      if (v && !e.open) {
        e.open = true; changed = true;
        const back = e.restore ? restoreCard(layout, stored, e.id) : null; // only a card already open when the page loaded is put back from the last visit
        e.restore = false;
        layout = back ?? openCard(layout, e.id, { home: e.home, folded: e.foldedDefault, tabbable: e.tabbable });
      } else if (!v && e.open) {
        e.open = false; changed = true;
        layout = closeCard(layout, e.id);
      }
    }
    if (changed) save();
  }

  // ---- the strip of a window's tabs, in the head of its shown card
  function syncTabs(w) {
    for (const id of w.tabs) {
      const m = entries.get(id), head = m && headOf(m);
      if (!head) continue;
      if (w.tabs.length < 2 || id !== w.active) { if (m.strip) { m.strip.remove(); m.strip = null; m.stripSig = ""; } continue; }
      const labels = w.tabs.map((t) => (entries.get(t) ? tabLabel(entries.get(t)) : t));
      const sig = `${w.tabs.join("|")}#${w.active}#${labels.join("|")}`;
      if (m.strip && m.strip.parentElement === head && m.stripSig === sig) continue;
      m.strip?.remove();
      const strip = doc.createElement("div");
      strip.className = "ptabs";
      strip.setAttribute("role", "tablist");
      w.tabs.forEach((t, i) => {
        const c = doc.createElement("span");
        c.className = `ptab${t === w.active ? " on" : ""}`;
        c.textContent = labels[i];
        c.title = `${labels[i]} — drag onto another card's tabs to stack it there, out of the strip to make it a window`;
        c.tabId = t;
        c.setAttribute("role", "tab");
        c.setAttribute("tabindex", "0");
        c.setAttribute("aria-selected", String(t === w.active));
        c.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault?.(); activate(t); } });
        strip.appendChild(c);
      });
      head.insertBefore(strip, head.children[0] ?? null);
      m.strip = strip; m.stripSig = sig;
    }
  }

  // ---- the resize handles of a window (page-level elements: the cards scroll, a handle inside one would scroll away)
  function syncGrips() {
    layout.windows.forEach((w, i) => {
      const r = placed[w.id];
      const on = !!r && !w.folded && w.tabs.every((id) => entries.get(id)?.resizable);
      let set = grips.get(w.id);
      if (!r || (!on && !set)) return;
      if (!set) {
        set = {};
        for (const dir of RESIZE_DIRS) {
          const el = doc.createElement("div");
          el.className = `prz prz-${dir}`;
          el.style.cursor = CURSOR[dir];
          el.addEventListener("pointerdown", (ev) => beginResize(w.id, dir, ev));
          doc.body.appendChild(el);
          set[dir] = { el, sig: "" };
        }
        grips.set(w.id, set);
      }
      for (const dir of RESIZE_DIRS) {
        const g = set[dir];
        const x0 = dir.includes("w") ? r.x - 5 : dir.includes("e") ? r.x + r.w - (dir.length === 2 ? GRIP - 5 : 2) : r.x + GRIP - 5;
        const y0 = dir.includes("n") ? r.y - 5 : dir.includes("s") ? r.y + r.h - (dir.length === 2 ? GRIP - 5 : 2) : r.y + GRIP - 5;
        const cw = dir.length === 2 ? GRIP : dir === "n" || dir === "s" ? r.w - 2 * (GRIP - 5) : EDGE;
        const ch = dir.length === 2 ? GRIP : dir === "e" || dir === "w" ? r.h - 2 * (GRIP - 5) : EDGE;
        const sig = `${on}|${x0}|${y0}|${cw}|${ch}|${10 + 2 * i + 1}`;
        if (g.sig === sig) continue;
        g.sig = sig;
        Object.assign(g.el.style, { display: on ? "block" : "none", left: `${x0}px`, top: `${y0}px`, width: `${cw}px`, height: `${ch}px`, zIndex: String(10 + 2 * i + 1) });
      }
    });
    for (const [winId, set] of grips) if (!layout.windows.some((w) => w.id === winId)) { for (const g of Object.values(set)) g.el.remove(); grips.delete(winId); }
  }

  function reflow() {
    syncOpen();
    const vp = viewport();
    // 1. what a window's cards look like (their class, width, height, z-index) — before they are measured
    layout.windows.forEach((w, i) => {
      for (const id of w.tabs) {
        const m = entries.get(id);
        if (!m) continue;
        const cls = m.el.classList;
        cls.toggle("stash", id !== w.active);
        cls.toggle("stacked", w.tabs.length > 1);
        cls.toggle("folded", w.folded);
        m.fold?.setAttribute("aria-expanded", String(!w.folded));
        const z = 10 + 2 * i, sig = `${w.w ?? ""}|${w.folded ? "" : w.h ?? ""}|${z}`;
        if (m.sigA !== sig) { m.sigA = sig; Object.assign(m.el.style, { width: w.w != null ? `${w.w}px` : "", height: w.h != null && !w.folded ? `${w.h}px` : "auto", zIndex: String(z) }); }
      }
      syncTabs(w);
    });
    // 2. the natural size of each window's shown card, 3. the places
    const naturals = {};
    for (const w of layout.windows) { const m = entries.get(w.active); if (m) naturals[w.id] = { ...measure(m.el), autoW: w.folded && m.foldedWidth }; }
    placed = placeWindows(layout, naturals, vp);
    for (const w of layout.windows) {
      const r = placed[w.id];
      if (!r) continue;
      for (const id of w.tabs) {
        const m = entries.get(id);
        if (!m) continue;
        const sig = `${r.x}|${r.y}|${r.maxH}`;
        if (m.sigD === sig) continue;
        m.sigD = sig;
        Object.assign(m.el.style, { left: `${r.x}px`, top: `${r.y}px`, right: "auto", bottom: "auto", maxHeight: `${r.maxH}px` });
      }
    }
    syncGrips();
  }

  // ---- folding, tabs
  function toggleFold(id) { const w = windowOf(layout, id); if (w) setFolded(id, !w.folded); }
  function setFolded(id, on) {
    const w = windowOf(layout, id);
    if (!w) return;
    layout = foldWindow(layout, w.id, on);
    save();
    reflow();
  }
  const isFolded = (id) => !!windowOf(layout, id)?.folded;
  const isOpen = (id) => !!windowOf(layout, id);
  function activate(id) { if (!windowOf(layout, id)) return; layout = setActive(layout, id); save(); reflow(); }
  /** The page asks for a card that is open: when it is a hidden tab, show it (true); when it is already shown (false) the page's own toggle closes it. */
  function focus(id) {
    const w = windowOf(layout, id);
    if (!w || w.active === id) return false;
    activate(id);
    return true;
  }

  // ---- a card's header: the fold button; redone whenever the page re-renders the card
  function decorate(e) {
    e.el.classList.add("panel");
    const head = headOf(e);
    if (!e.handle) e.el.classList.add("grab");
    if (!head) return;
    if (!head.title) head.title = "drag to move · click to fold / unfold";
    e.strip = head.querySelector(":scope > .ptabs") ?? null; // a re-render that kept the head kept its strip
    if (!e.strip) e.stripSig = "";
    e.fold = head.querySelector(".pfold");
    if (e.fold) return;
    const b = doc.createElement("button");
    b.className = "pbtn pfold";
    b.type = "button";
    b.title = "fold / unfold";
    b.setAttribute("aria-label", `fold / unfold ${e.id}`);
    b.setAttribute("aria-expanded", String(!isFolded(e.id)));
    b.addEventListener("click", () => toggleFold(e.id));
    head.insertBefore(b, head.querySelector(".x"));
    e.fold = b;
  }

  // ---- the drag shield: while a gesture runs every pointer event goes to one element on top of the page, never to the map under it
  function grab(ev, cursor) {
    if (!shield) {
      shield = doc.createElement("div");
      shield.id = "panel-shield";
      doc.body.appendChild(shield);
      shield.addEventListener("lostpointercapture", () => { if (gesture) finish(true); });
    }
    shield.style.cursor = cursor;
    shield.style.display = "block";
    try { shield.setPointerCapture?.(ev.pointerId); } catch { /* the pointer is gone */ }
  }
  function hint(t) {
    if (!snapEl) {
      snapEl = doc.createElement("div"); snapEl.id = "panel-snap"; doc.body.appendChild(snapEl);
      markEl = doc.createElement("div"); markEl.id = "panel-ins"; doc.body.appendChild(markEl);
    }
    if (!t) { snapEl.style.display = "none"; markEl.style.display = "none"; return; }
    Object.assign(snapEl.style, { display: "block", left: `${t.strip.x}px`, top: `${t.strip.y}px`, width: `${t.strip.w}px`, height: `${t.strip.h}px` });
    Object.assign(markEl.style, { display: "block", left: `${Math.round(t.mark) - 1}px`, top: `${t.strip.y + 4}px`, height: `${Math.max(0, t.strip.h - 8)}px` });
  }
  const frontCard = (winId) => { const w = layout.windows.find((x) => x.id === winId); return w ? entries.get(w.active) : null; };

  // the strips of the other windows, front to back, as the page shows them now (stripTarget's input)
  function strips(exceptWinId) {
    const out = [];
    for (const w of [...layout.windows].reverse()) {
      const r = placed[w.id], m = entries.get(w.active), head = m && headOf(m);
      if (w.id === exceptWinId || !r) continue;
      const hr = head?.getBoundingClientRect?.();
      const strip = hr ? { x: hr.left, y: hr.top, w: hr.width, h: hr.height } : { x: r.x, y: r.y, w: r.w, h: 0 };
      const chips = w.tabs.length > 1 && m.strip ? [...m.strip.children].filter((c) => c.tabId).map((c) => { const cr = c.getBoundingClientRect(); return { id: c.tabId, x: cr.left, w: cr.width }; }) : [{ id: w.active, x: strip.x, w: strip.w }];
      out.push({ winId: w.id, rect: r, strip, tabbable: w.tabs.every((id) => entries.get(id)?.tabbable), tabs: chips });
    }
    return out;
  }

  // ---- moving a window / dragging a tab
  function beginMove(ev) {
    const p = press;
    press = null;
    const w = windowOf(layout, p.cardId), rect = w && placed[w.id];
    if (!rect) return; // closed, or not placed yet: nothing to move
    const before = layout;
    let winId = w.id;
    if (p.kind === "tab" && w.tabs.length > 1) { const d = detachTab(layout, p.tabId, rect, viewport()); layout = d.layout; winId = d.winId; } // a tab torn out of a strip
    layout = raiseWindow(layout, winId);
    gesture = { kind: "move", winId, pointerId: p.pointerId, grab: { x: p.x - rect.x, y: p.y - rect.y }, tabId: p.tabId, before, target: null };
    reflow();
    frontCard(winId)?.el.classList.add("dragging");
    grab(ev, "grabbing");
  }
  function moveTo(ev) {
    const g = gesture, r = placed[g.winId], vp = viewport();
    if (!r) return;
    const pos = { x: clamp(ev.clientX - g.grab.x, 0, vp.w - r.w), y: clamp(ev.clientY - g.grab.y, 0, vp.h - r.h) };
    layout = setWindowPos(layout, g.winId, pos, r, vp);
    g.target = g.tabId ? stripTarget({ x: ev.clientX, y: ev.clientY }, strips(g.winId)) : null;
    reflow();
    hint(g.target);
  }

  // ---- resizing
  function beginResize(winId, dir, ev) {
    if (ev.button !== 0 || gesture || press) return;
    const r = placed[winId];
    if (!r) return;
    ev.preventDefault?.();
    layout = raiseWindow(layout, winId);
    gesture = { kind: "resize", winId, dir, pointerId: ev.pointerId, from: { x: ev.clientX, y: ev.clientY }, start: { ...r }, before: layout };
    reflow();
    grab(ev, CURSOR[dir]);
  }
  function resizeTo(ev) {
    const g = gesture, vp = viewport();
    const r = resizeRect(g.start, g.dir, ev.clientX - g.from.x, ev.clientY - g.from.y, vp);
    layout = setWindowRect(layout, g.winId, r, g.dir, vp);
    reflow();
  }

  function finish(cancelled) {
    const g = gesture;
    gesture = null;
    press = null;
    if (shield) { shield.style.display = "none"; try { shield.releasePointerCapture?.(g.pointerId); } catch { /* already released */ } }
    hint(null);
    for (const e of entries.values()) e.el.classList.remove("dragging");
    if (cancelled) layout = g.before;
    else if (g.kind === "move" && g.target) layout = mergeTab(layout, g.tabId, g.target.winId, g.target.index);
    if (!cancelled) save();
    reflow();
  }

  // ---- the pointer: a press on a header / tab waits for the slop (then it is a gesture) or its release (then it is a click)
  function onDown(e, ev) {
    const w = windowOf(layout, e.id);
    if (w) { layout = raiseWindow(layout, w.id); schedule(); }
    if (ev.button !== 0 || press || gesture) return;
    const t = ev.target;
    if (t.closest?.(INTERACTIVE)) return; // a button / field of the card: not a drag handle (the fold button folds, it does not drag)
    const chip = t.closest?.(".ptab");
    const head = e.handle ? t.closest?.(e.handle) : e.el;
    if (!head || !e.el.contains(head) || (e.handle && head.parentElement !== e.el)) return;
    const lone = w && w.tabs.length === 1;
    press = { cardId: e.id, kind: chip ? "tab" : "head", tabId: e.handle && e.tabbable ? (chip ? chip.tabId : lone ? e.id : null) : null, pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
  }
  function onMove(ev) {
    const cur = gesture ?? press;
    if (!cur || (ev.pointerId != null && ev.pointerId !== cur.pointerId)) return;
    if (gesture) { if (gesture.kind === "resize") resizeTo(ev); else moveTo(ev); return; }
    if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_SLOP) return;
    beginMove(ev);
    if (gesture) moveTo(ev);
  }
  function onUp(ev, cancelled = false) {
    const cur = gesture ?? press;
    if (!cur || (ev.pointerId != null && ev.pointerId !== cur.pointerId)) return;
    if (gesture) { finish(cancelled); return; }
    const p = press;
    press = null;
    if (cancelled) return;
    const e = entries.get(p.cardId), w = windowOf(layout, p.cardId);
    if (!e || !w) return;
    if (p.kind === "tab" && p.tabId !== w.active) activate(p.tabId); // a plain click on another tab: it is shown
    else if (e.foldOnClick && e.handle) toggleFold(e.id); // a plain click on the active tab / the header
  }

  function register(id, el, { handle = ".head", foldOnClick = true, folded = false, home = "tools", tabbable, resizable, tab, foldedWidth } = {}) {
    const e = {
      id, el, handle, foldOnClick, foldedDefault: !!folded, home, tabbable: tabbable ?? !!handle, resizable: resizable ?? !!handle, tab, foldedWidth: foldedWidth === "auto",
      open: false, restore: false, sigA: "", sigD: "", fold: null, strip: null, stripSig: "",
    };
    entries.set(id, e);
    decorate(e);
    e.restore = visible(e); // already shown when it registers: it was open at page load, put back from the stored layout
    el.addEventListener("pointerdown", (ev) => onDown(e, ev));
    new win.MutationObserver((records) => { // the page re-rendered the card (a new header) / showed or hid it
      for (const r of records) if (r.type === "childList") decorate(e);
      schedule();
    }).observe(el, { childList: true, attributes: true, attributeFilter: ["style"] });
    if (win.ResizeObserver) new win.ResizeObserver(schedule).observe(el); // its content grew / shrank: an auto-height window follows
    schedule();
  }
  win.addEventListener("pointermove", onMove);
  win.addEventListener("pointerup", (ev) => onUp(ev));
  win.addEventListener("pointercancel", (ev) => onUp(ev, true));
  win.addEventListener("resize", schedule);
  win.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && gesture) finish(true); });

  return {
    register,
    reflow,
    layout: () => layout,
    isFolded,
    isOpen,
    setFolded,
    focus,
    reset() { // every open card back in its default window at the default place and size
      layout = emptyLayout();
      for (const e of entries.values()) if (e.open) layout = openCard(layout, e.id, { home: e.home, folded: e.foldedDefault, tabbable: e.tabbable });
      save();
      reflow();
    },
  };
}
