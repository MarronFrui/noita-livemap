// The viewer's windows of tabs (src/generator/viewer/genmap-panels.mjs): the layout state (open / close / stack / tear out / drop on a strip), its
// storage format, the placement of the windows (pinned to a corner, on-screen at any viewport), the resize and the tab-drop decisions, and the DOM
// controller driven through a hand-made DOM (opening tabs into one window, a click on a tab, a tab torn out and dropped on a strip, a resize by a
// handle, a card closed and reopened, a reload). No browser, no game data — the real thing in Chromium is `npm run e2e:browser`.
import { describe, test, expect } from "vitest";
import {
  PANELS_STORAGE_KEY, MARGIN, DRAG_SLOP, MIN_W, MIN_H, BOTTOM_INSET, HOMES, RESIZE_DIRS,
  emptyLayout, windowOf, raiseWindow, foldWindow, setActive, openCard, closeCard, pinned, setWindowPos, setWindowRect, detachTab, mergeTab, restoreCard,
  parseLayout, serializeLayout, windowRect, placeWindows, resizeRect, stripTarget, createPanels,
} from "../../../generator/viewer/genmap-panels.mjs";

const VP = { w: 1280, h: 800 };
const open = (l, ...ids) => ids.reduce((acc, id) => openCard(acc, id, { home: ["ui"].includes(id) ? "world" : "tools" }), l);
const win = (l, id) => windowOf(l, id);

describe("a card opens into its home window", () => {
  test("the first card of a home makes the window at the home's place; the next ones of that home join it as tabs, shown and in front", () => {
    let l = openCard(emptyLayout(), "ui", { home: "world" });
    l = openCard(l, "spawnpanel", { home: "tools" });
    expect(l.windows).toHaveLength(2);
    expect(win(l, "ui")).toMatchObject({ key: "world", tabs: ["ui"], ax: "l", ay: "t", x: MARGIN, y: MARGIN, w: 276, h: null, folded: false });
    expect(win(l, "spawnpanel")).toMatchObject({ key: "tools", ax: "r", ay: "t", x: MARGIN, y: MARGIN, w: 392, h: null });
    l = openCard(l, "fungalpanel", { home: "tools" });
    l = openCard(l, "alchpanel", { home: "tools" });
    expect(l.windows).toHaveLength(2);
    expect(win(l, "alchpanel").tabs).toEqual(["spawnpanel", "fungalpanel", "alchpanel"]);
    expect(win(l, "alchpanel").active).toBe("alchpanel");
    expect(l.windows.at(-1)).toBe(win(l, "alchpanel")); // raised
    expect(openCard(l, "alchpanel", { home: "tools" })).toBe(l); // already open: nothing
  });
  test("a folded window that a card joins is unfolded; a card that may not be a tab (the info box) is a window of its own; a spec home is a window of its own, with no key", () => {
    let l = openCard(emptyLayout(), "perkpanel", { home: "tools", folded: true });
    expect(win(l, "perkpanel").folded).toBe(true); // `folded` = how a NEW window starts
    l = openCard(l, "fungalpanel", { home: "tools", folded: true });
    expect(win(l, "fungalpanel").folded).toBe(false); // joining shows the tab
    l = openCard(l, "telemetry", { home: "about", tabbable: false, folded: true });
    expect(win(l, "telemetry")).toMatchObject({ key: "about", tabs: ["telemetry"], folded: true, ay: "b", y: BOTTOM_INSET });
    l = openCard(l, "searchbox", { home: { w: null, h: null, ax: "c", ay: "t", x: 0, y: 8 }, tabbable: false });
    expect(win(l, "searchbox")).toMatchObject({ key: null, tabs: ["searchbox"], ax: "c" });
    l = openCard(l, "x1", { home: { ax: "l", ay: "t", x: 5, y: 6 } });
    l = openCard(l, "x2", { home: { ax: "l", ay: "t", x: 5, y: 6 } });
    expect(win(l, "x1")).not.toBe(win(l, "x2"));
    l = openCard(l, "wild", { home: "no-such-home" }); // an unknown key: the tools' place, and the key
    expect(win(l, "wild")).toMatchObject({ key: "no-such-home", ax: "r", w: 392 });
    expect(Object.keys(HOMES)).toEqual(["world", "tools", "about", "legend", "search"]);
  });
});

describe("closing a card: nothing of its window is kept", () => {
  test("its tab goes (the next one slides into its place as the shown one); the last tab takes the window away", () => {
    let l = open(emptyLayout(), "spawnpanel", "fungalpanel", "alchpanel"); // shown: alch
    l = setActive(l, "fungalpanel");
    l = closeCard(l, "fungalpanel");
    expect(win(l, "alchpanel")).toMatchObject({ tabs: ["spawnpanel", "alchpanel"], active: "alchpanel" }); // the one that slid into its slot
    l = closeCard(l, "alchpanel");
    expect(win(l, "spawnpanel")).toMatchObject({ tabs: ["spawnpanel"], active: "spawnpanel" });
    l = closeCard(l, "spawnpanel");
    expect(l.windows).toEqual([]);
    expect(closeCard(l, "spawnpanel")).toBe(l);
  });
  test("reopened, a card is back in its default window at the default place and size — whatever was done to the window before", () => {
    let l = open(emptyLayout(), "fungalpanel");
    const id = win(l, "fungalpanel").id;
    l = setWindowRect(l, id, { x: 100, y: 200, w: 500, h: 321 }, "se", VP); // moved, resized both ways
    l = foldWindow(l, id, true);
    expect(win(l, "fungalpanel")).toMatchObject({ w: 500, h: 321, folded: true });
    l = closeCard(l, "fungalpanel");
    l = open(l, "fungalpanel");
    expect(win(l, "fungalpanel")).toMatchObject({ ax: "r", ay: "t", x: MARGIN, y: MARGIN, w: 392, h: null, folded: false });
  });
  test("a card that is closed while its window lives on leaves the window as it was; a window the user made is not the home: the card goes back to the tools' own", () => {
    let l = open(emptyLayout(), "spawnpanel", "fungalpanel");
    const { layout, winId } = detachTab(l, "fungalpanel", { x: 300, y: 300, w: 392, h: 400 }, VP);
    l = setWindowRect(layout, winId, { x: 300, y: 300, w: 450, h: 400 }, "e", VP);
    l = closeCard(l, "fungalpanel");
    expect(l.windows).toHaveLength(1);
    l = open(l, "fungalpanel"); // the tools' window is the home, the torn-out one is gone
    expect(win(l, "fungalpanel").tabs).toEqual(["spawnpanel", "fungalpanel"]);
  });
});

describe("tabs: show, fold, raise, tear out, drop on a strip", () => {
  test("setActive shows a tab, unfolds its window and raises it; foldWindow / raiseWindow", () => {
    let l = open(emptyLayout(), "ui", "spawnpanel", "fungalpanel");
    l = foldWindow(l, win(l, "spawnpanel").id, true);
    l = setActive(l, "spawnpanel");
    expect(win(l, "spawnpanel")).toMatchObject({ active: "spawnpanel", folded: false });
    l = raiseWindow(l, win(l, "ui").id);
    expect(l.windows.at(-1)).toBe(win(l, "ui"));
    expect(raiseWindow(l, win(l, "ui").id)).toBe(l); // already in front
    expect(setActive(l, "ghost")).toBe(l);
  });
  test("detachTab: the tab becomes a window of its own at the source's rectangle and size; the source keeps the others; a lone tab is left alone", () => {
    let l = open(emptyLayout(), "spawnpanel", "fungalpanel", "alchpanel");
    const src = win(l, "alchpanel");
    const d = detachTab(l, "alchpanel", { x: 880, y: 8, w: 392, h: 300 }, VP);
    expect(win(d.layout, "spawnpanel")).toMatchObject({ tabs: ["spawnpanel", "fungalpanel"], active: "fungalpanel" });
    const born = win(d.layout, "alchpanel");
    expect(born).toMatchObject({ id: d.winId, key: null, tabs: ["alchpanel"], ax: "r", ay: "t", x: 8, y: 8, w: 392, h: src.h, folded: false });
    expect(d.layout.windows.at(-1)).toBe(born);
    expect(win(l, "alchpanel").tabs).toHaveLength(3); // the old layout is untouched
    const lone = detachTab(d.layout, "alchpanel", { x: 0, y: 0, w: 1, h: 1 }, VP);
    expect(lone.layout).toBe(d.layout);
    expect(lone.winId).toBe(born.id);
  });
  test("mergeTab: the tab joins the target at the index, is its shown tab, its window is raised, an emptied window goes", () => {
    let l = open(emptyLayout(), "ui", "spawnpanel", "fungalpanel");
    const tools = win(l, "spawnpanel").id;
    l = mergeTab(l, "ui", tools, 1);
    expect(win(l, "ui")).toMatchObject({ tabs: ["spawnpanel", "ui", "fungalpanel"], active: "ui" });
    expect(l.windows).toHaveLength(1);
    expect(l.windows.at(-1).id).toBe(tools);
    l = mergeTab(l, "ui", tools, 0); // within itself: nothing
    expect(win(l, "ui").tabs).toEqual(["spawnpanel", "ui", "fungalpanel"]);
    const d = detachTab(l, "fungalpanel", { x: 10, y: 10, w: 300, h: 300 }, VP);
    expect(mergeTab(d.layout, "fungalpanel", tools, 99).windows.find((w) => w.id === tools).tabs.at(-1)).toBe("fungalpanel"); // an index past the end = last
    expect(mergeTab(d.layout, "fungalpanel", tools, -5).windows.find((w) => w.id === tools).tabs[0]).toBe("fungalpanel");
    expect(mergeTab(l, "ghost", tools, 0)).toBe(l);
    expect(mergeTab(l, "ui", "w999", 0)).toBe(l);
  });
  test("a window torn out and dropped back on the strip it left keeps the tab order the drop says", () => {
    let l = open(emptyLayout(), "spawnpanel", "fungalpanel", "alchpanel");
    const tools = win(l, "spawnpanel").id;
    const d = detachTab(l, "spawnpanel", { x: 880, y: 8, w: 392, h: 300 }, VP);
    l = mergeTab(d.layout, "spawnpanel", tools, 2);
    expect(win(l, "spawnpanel").tabs).toEqual(["fungalpanel", "alchpanel", "spawnpanel"]);
  });
});

describe("the place of a window: pinned to an edge, on-screen", () => {
  test("pinned: left / right by the middle, top unless a short window rests on the bottom; setWindowPos keeps the size", () => {
    expect(pinned({ x: 100, y: 50, w: 200, h: 300 }, VP)).toEqual({ ax: "l", ay: "t", x: 100, y: 50 });
    expect(pinned({ x: 900, y: 50, w: 300, h: 300 }, VP)).toEqual({ ax: "r", ay: "t", x: 80, y: 50 });
    expect(pinned({ x: 8, y: 640, w: 352, h: 120 }, VP)).toEqual({ ax: "l", ay: "b", x: 8, y: 40 }); // the info box at the bottom-left: it grows upward
    expect(pinned({ x: 8, y: 8, w: 352, h: 752 }, VP)).toMatchObject({ ay: "t" }); // a tall window nudged to the bottom keeps its header's place
    expect(pinned({ x: 8, y: 300, w: 352, h: 120 }, VP)).toMatchObject({ ay: "t" }); // mid-screen: top
    let l = open(emptyLayout(), "fungalpanel");
    l = setWindowPos(l, win(l, "fungalpanel").id, { x: 100, y: 200 }, { w: 392, h: 300 }, VP);
    expect(win(l, "fungalpanel")).toMatchObject({ ax: "l", ay: "t", x: 100, y: 200, w: 392, h: null }); // size untouched (still the card's own height)
  });
  test("setWindowRect: only the dimension the handle moves becomes a size the user set", () => {
    let l = open(emptyLayout(), "fungalpanel");
    const id = win(l, "fungalpanel").id;
    l = setWindowRect(l, id, { x: 700, y: 8, w: 572, h: 400 }, "w", VP);
    expect(win(l, "fungalpanel")).toMatchObject({ w: 572, h: null, ax: "r", x: 8 });
    l = setWindowRect(l, id, { x: 700, y: 8, w: 572, h: 400 }, "s", VP);
    expect(win(l, "fungalpanel")).toMatchObject({ w: 572, h: 400 });
  });
  test("windowRect: each pin, the first-visit windows of a normal viewport", () => {
    const place = (home, nat) => windowRect({ ...HOMES[home], folded: false }, nat, VP);
    expect(place("world", { w: 276, h: 520 })).toEqual({ x: 8, y: 8, w: 276, h: 520, maxH: 800 - 8 });
    expect(place("tools", { w: 300, h: 400 })).toMatchObject({ x: 1280 - 8 - 392, y: 8, w: 392, h: 400 }); // the explicit width wins over the card's
    expect(place("about", { w: 352, h: 120 })).toMatchObject({ x: 8, y: 800 - 40 - 120 });
    expect(place("search", { w: 360, h: 40 })).toMatchObject({ x: 460, y: 8, w: 360 }); // centred: (1280 - 360) / 2
    expect(place("legend", { w: 200, h: 100 })).toMatchObject({ x: 292, y: 8, w: 200 }); // no width of its own: the card's
  });
  test("an auto-height window shows its whole content when the viewport has the room (sliding up when the room below its top is too short), else keeps its top and its card scrolls; a bottom-pinned one grows upward to the top margin", () => {
    expect(windowRect({ ...HOMES.tools, folded: false }, { w: 392, h: 5000 }, VP)).toMatchObject({ y: 8, h: 784, maxH: 784 }); // taller than the viewport
    expect(windowRect({ ...HOMES.about, folded: false }, { w: 352, h: 5000 }, VP)).toMatchObject({ y: 8, h: 752, maxH: 752 });
    expect(windowRect({ ...HOMES.world, y: 700, folded: false }, { w: 276, h: 500 }, VP)).toMatchObject({ y: 300, h: 500 }); // it fits the viewport: slid up
    expect(windowRect({ ...HOMES.world, y: 700, folded: false }, { w: 276, h: 5000 }, VP)).toMatchObject({ y: 680, h: 120, maxH: 120 }); // it does not: the top is kept, the card scrolls; a header's worth stays reachable
    expect(windowRect({ ...HOMES.world, y: 300, folded: false }, { w: 276, h: 600 }, VP)).toMatchObject({ y: 200, h: 600 });
  });
  test("a size the user set is kept (the viewport's the limit); a folded window is its strip; autoW = the card's own width while folded", () => {
    const w = { ...HOMES.tools, w: 500, h: 300, folded: false };
    expect(windowRect(w, { w: 392, h: 900 }, VP)).toMatchObject({ w: 500, h: 300, maxH: 300 }); // not the content's 900
    expect(windowRect(w, { w: 392, h: 100 }, VP)).toMatchObject({ h: 300 }); // not the content's 100 either
    expect(windowRect({ ...w, folded: true }, { w: 392, h: 36 }, VP)).toMatchObject({ w: 500, h: 36 });
    expect(windowRect({ ...w, folded: true }, { w: 233, h: 36, autoW: true }, VP)).toMatchObject({ w: 233, x: 1280 - 8 - 233 });
    expect(windowRect({ ...w, w: 5000, h: 5000 }, { w: 1, h: 1 }, { w: 640, h: 480 })).toMatchObject({ x: 0, y: 0, w: 640, h: 480 });
  });
  test("a shrinking viewport pulls a window back; growing it again leaves the stored place alone (placement is not state); 300 random layouts are always on-screen", () => {
    const l = setWindowPos(open(emptyLayout(), "ui"), "w1", { x: 900, y: 500 }, { w: 276, h: 200 }, VP); // pinned 104 px from the right edge
    const w = win(l, "ui");
    expect(windowRect(w, { w: 276, h: 200 }, { w: 700, h: 400 })).toMatchObject({ x: 700 - 104 - 276, y: 200 }); // the pin follows the right edge; the height fits: slid up
    expect(windowRect(w, { w: 276, h: 200 }, VP)).toMatchObject({ x: 900, y: 500 });
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let t = 0; t < 300; t++) {
      const vp = { w: 360 + rnd(1800), h: 400 + rnd(900) };
      const win2 = { ax: "lcr"[rnd(3)], ay: "tb"[rnd(2)], x: rnd(1500), y: rnd(900), w: rnd(2) ? 150 + rnd(900) : null, h: rnd(2) ? 100 + rnd(900) : null, folded: !rnd(4) };
      const r = windowRect(win2, { w: 100 + rnd(700), h: 30 + rnd(1800) }, vp);
      expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= vp.w && r.y + r.h <= vp.h, `${JSON.stringify(vp)} ${JSON.stringify(win2)} -> ${JSON.stringify(r)}`).toBe(true);
    }
  });
  test("placeWindows: every window that has a natural size", () => {
    const l = open(emptyLayout(), "ui", "spawnpanel");
    const p = placeWindows(l, { [win(l, "ui").id]: { w: 276, h: 500 }, [win(l, "spawnpanel").id]: { w: 392, h: 300 } }, VP);
    expect(Object.keys(p)).toHaveLength(2);
    expect(p[win(l, "ui").id]).toMatchObject({ x: 8, y: 8 });
    expect(placeWindows(l, {}, VP)).toEqual({});
  });
});

describe("a resize", () => {
  const S = { x: 400, y: 100, w: 300, h: 400 };
  test("each handle moves its own edges; the opposite ones stay", () => {
    expect(resizeRect(S, "e", 50, 99, VP)).toEqual({ x: 400, y: 100, w: 350, h: 400 });
    expect(resizeRect(S, "s", 99, 50, VP)).toEqual({ x: 400, y: 100, w: 300, h: 450 });
    expect(resizeRect(S, "w", -60, 99, VP)).toEqual({ x: 340, y: 100, w: 360, h: 400 });
    expect(resizeRect(S, "n", 99, -40, VP)).toEqual({ x: 400, y: 60, w: 300, h: 440 });
    expect(resizeRect(S, "se", 10, 20, VP)).toEqual({ x: 400, y: 100, w: 310, h: 420 });
    expect(resizeRect(S, "nw", -10, -20, VP)).toEqual({ x: 390, y: 80, w: 310, h: 420 });
    expect(resizeRect(S, "ne", 10, -20, VP)).toEqual({ x: 400, y: 80, w: 310, h: 420 });
    expect(resizeRect(S, "sw", -10, 20, VP)).toEqual({ x: 390, y: 100, w: 310, h: 420 });
    expect(RESIZE_DIRS).toHaveLength(8);
  });
  test("never below the minimum, never out of the viewport; a west / north drag past the minimum stops with the opposite edge still in place", () => {
    expect(resizeRect(S, "e", -500, 0, VP)).toMatchObject({ w: MIN_W });
    expect(resizeRect(S, "s", 0, -500, VP)).toMatchObject({ h: MIN_H });
    const w = resizeRect(S, "w", 500, 0, VP);
    expect(w).toMatchObject({ w: MIN_W, x: 700 - MIN_W });
    const n = resizeRect(S, "n", 0, 900, VP);
    expect(n).toMatchObject({ h: MIN_H, y: 500 - MIN_H });
    expect(resizeRect(S, "e", 5000, 0, VP)).toMatchObject({ x: 400, w: VP.w - 400 });
    expect(resizeRect(S, "s", 0, 5000, VP)).toMatchObject({ y: 100, h: VP.h - 100 });
    expect(resizeRect(S, "w", -5000, 0, VP)).toMatchObject({ x: 0, w: 700 });
    expect(resizeRect(S, "n", 0, -5000, VP)).toMatchObject({ y: 0, h: 500 });
    expect(resizeRect(S, "e", 100, 0, VP, { minW: 400 })).toMatchObject({ w: 400 });
  });
});

describe("dropping a tab on a strip", () => {
  const strip = (winId, x, y, w, tabs, extra = {}) => ({ winId, rect: { x, y, w, h: 300 }, strip: { x, y, w, h: 30 }, tabbable: true, tabs: tabs.map((id, i) => ({ id, x: x + 10 + i * 80, w: 72 })), ...extra });
  test("over a strip: the index is the number of tabs whose middle is left of the pointer, the line marks the gap", () => {
    const s = [strip("a", 880, 8, 392, ["t1", "t2", "t3"])];
    expect(stripTarget({ x: 885, y: 20 }, s)).toMatchObject({ winId: "a", index: 0, mark: 890 });
    expect(stripTarget({ x: 980, y: 20 }, s)).toMatchObject({ index: 1, mark: 970 }); // t1 spans 890..962 (middle 926), t2 970..1042 (middle 1006)
    expect(stripTarget({ x: 1010, y: 20 }, s)).toMatchObject({ index: 2, mark: 1050 });
    expect(stripTarget({ x: 1200, y: 20 }, s)).toMatchObject({ index: 3, mark: 1050 + 72 }); // past the last tab: at the end, the line after it
  });
  test("only the front-most window under the pointer counts; below its strip, or a window that takes no tabs = no target", () => {
    const front = strip("front", 100, 100, 300, ["f1"]), back = strip("back", 0, 0, 1280, ["b1"]);
    expect(stripTarget({ x: 150, y: 110 }, [front, back])).toMatchObject({ winId: "front" });
    expect(stripTarget({ x: 150, y: 20 }, [front, back])).toMatchObject({ winId: "back" }); // outside the front window: the back one
    expect(stripTarget({ x: 150, y: 200 }, [front, back])).toBeNull(); // the front window's body hides the back one's strip, whatever is under it
    expect(stripTarget({ x: 150, y: 110 }, [{ ...front, tabbable: false }, back])).toBeNull();
    expect(stripTarget({ x: 5000, y: 5000 }, [front, back])).toBeNull();
    expect(stripTarget({ x: 1, y: 1 }, [])).toBeNull();
  });
  test("a one-tab window's strip is its whole header: the left half drops before its tab, the right half after", () => {
    const s = [{ winId: "w", rect: { x: 0, y: 0, w: 400, h: 300 }, strip: { x: 0, y: 0, w: 400, h: 30 }, tabbable: true, tabs: [{ id: "only", x: 0, w: 400 }] }];
    expect(stripTarget({ x: 100, y: 10 }, s)).toMatchObject({ index: 0, mark: 0 });
    expect(stripTarget({ x: 300, y: 10 }, s)).toMatchObject({ index: 1, mark: 400 });
  });
});

describe("the stored layout", () => {
  test("round trip: windows with their tabs, active tab, pins, sizes and fold, in stacking order", () => {
    let l = open(emptyLayout(), "ui", "spawnpanel", "fungalpanel");
    l = setWindowRect(l, win(l, "fungalpanel").id, { x: 700.4, y: 8, w: 500.2, h: 301 }, "sw", VP);
    l = foldWindow(l, win(l, "ui").id, true);
    const back = parseLayout(serializeLayout(l));
    expect(back.windows).toHaveLength(2);
    expect(back.windows.map(({ id, ...w }) => w)).toEqual(l.windows.map(({ id, from, ...w }) => ({ ...w, x: Math.round(w.x), y: Math.round(w.y), w: w.w == null ? null : Math.round(w.w), h: w.h == null ? null : Math.round(w.h) })));
    expect(win(back, "fungalpanel")).toMatchObject({ tabs: ["spawnpanel", "fungalpanel"], active: "fungalpanel", w: 500, h: 301 });
    expect(win(back, "ui").folded).toBe(true);
  });
  test("nothing / garbage / the wrong shape / the old docking format -> nothing stored", () => {
    for (const t of [null, undefined, "", "{", "[]", "42", '{"v":2}', '{"v":2,"windows":5}', '{"v":1,"panels":{"ui":{"dock":"left","order":0}}}', '{"windows":[]}']) expect(parseLayout(t)).toEqual(emptyLayout());
  });
  test("a damaged window falls back field by field; a card is in one window only; a window with no usable tab is dropped; __proto__ is only a name", () => {
    const l = parseLayout(JSON.stringify({ v: 2, windows: [
      { key: 7, tabs: ["a", "a", "b", 3, ""], active: "zzz", ax: "up", ay: 1, x: "1", y: 2, w: 10, h: 5, folded: "yes" },
      { tabs: ["b", "c"], active: "c", ax: "r", ay: "b", x: 4, y: 5, w: 400, h: 300, folded: true },
      { tabs: [] }, { tabs: [1, 2] }, 5, null, { tabs: ["__proto__"] },
    ] }));
    expect(l.windows).toHaveLength(3);
    expect(l.windows[0]).toMatchObject({ key: null, tabs: ["a", "b"], active: "a", ax: "l", ay: "t", x: MARGIN, y: 2, w: null, h: null, folded: false }); // w 10 < MIN_W, h 5 < MIN_H
    expect(l.windows[1]).toMatchObject({ tabs: ["c"], active: "c", ax: "r", ay: "b", x: 4, y: 5, w: 400, h: 300, folded: true }); // "b" is the first window's
    expect(l.windows[2].tabs).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(l)).toBe(Object.prototype);
  });
  test("restoreCard: a card open at page load goes back into its stored window — the first of its cards makes it, the others take their stored order; a card not stored gets null", () => {
    const stored = parseLayout(JSON.stringify({ v: 2, windows: [{ key: "tools", tabs: ["spawnpanel", "fungalpanel", "alchpanel"], active: "fungalpanel", ax: "l", ay: "t", x: 50, y: 60, w: 450, h: null, folded: true }] }));
    let l = restoreCard(emptyLayout(), stored, "alchpanel"); // arrives first
    l = restoreCard(l, stored, "spawnpanel");
    l = restoreCard(l, stored, "fungalpanel");
    expect(l.windows).toHaveLength(1);
    expect(l.windows[0]).toMatchObject({ key: "tools", tabs: ["spawnpanel", "fungalpanel", "alchpanel"], active: "fungalpanel", x: 50, y: 60, w: 450, folded: true });
    expect(restoreCard(l, stored, "alchpanel")).toBe(l);
    expect(restoreCard(l, stored, "ui")).toBeNull();
    expect(serializeLayout(l)).not.toMatch(/"from"/);
  });
});

// ------------------------------------------------------------------ the DOM controller, on a hand-made DOM
class El {
  constructor(tag = "div", cls = "", size = {}) {
    this.tag = tag; this.cls = new Set(cls.split(" ").filter(Boolean)); this.children = []; this.parentElement = null; this.style = {}; this.attrs = {}; this.listeners = {}; this.title = "";
    this.natural = { w: size.w ?? 0, h: size.h ?? 0 };
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c), toggle: (c, on) => { (on ?? !this.cls.has(c)) ? this.cls.add(c) : this.cls.delete(c); } };
  }
  get offsetWidth() { return parseFloat(this.style.width) || this.natural.w; }
  get scrollHeight() { return this.natural.h; }
  get offsetHeight() { return Math.min(parseFloat(this.style.height) || this.natural.h, parseFloat(this.style.maxHeight) || Infinity); }
  get clientHeight() { return this.offsetHeight; }
  set className(v) { this.cls = new Set(v.split(" ").filter(Boolean)); }
  get className() { return [...this.cls].join(" "); }
  appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
  insertBefore(c, ref) { c.parentElement = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; }
  removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentElement = null; return c; }
  remove() { this.parentElement?.removeChild(this); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  fire(t, ev) { for (const f of this.listeners[t] ?? []) f({ target: this, pointerId: 1, button: 0, preventDefault() {}, ...ev }); }
  contains(n) { for (let x = n; x; x = x.parentElement) if (x === this) return true; return false; }
  matches(sel) { return sel.split(",").map((s) => s.trim()).some((s) => (s.startsWith(".") ? this.cls.has(s.slice(1)) : this.tag === s)); }
  closest(sel) { for (let x = this; x; x = x.parentElement) if (x.matches(sel)) return x; return null; }
  querySelector(sel) { const s = sel.replace(/^:scope > /, ""); const direct = sel.startsWith(":scope > "); const walk = (n) => { for (const c of n.children) { if (c.matches(s)) return c; if (!direct) { const r = walk(c); if (r) return r; } } return null; }; return walk(this); }
  getBoundingClientRect() {
    if (this.cls.has("head")) { const p = this.parentElement.getBoundingClientRect(); return { left: p.left, top: p.top, width: p.width, height: 30 }; } // the strip is the top 30 px of its card
    if (this.cls.has("ptab")) { const i = this.parentElement.children.indexOf(this), p = this.parentElement.parentElement.parentElement.getBoundingClientRect(); return { left: p.left + 10 + i * 80, top: p.top + 4, width: 72, height: 22 }; }
    return { left: parseFloat(this.style.left), top: parseFloat(this.style.top), width: this.offsetWidth, height: this.offsetHeight };
  }
  setPointerCapture() { this.captured = true; }
  releasePointerCapture() { this.captured = false; }
}
function world({ w = 1280, h = 800, stored = null } = {}) {
  const store = new Map(stored ? [[PANELS_STORAGE_KEY, stored]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const frames = [], observers = [], winL = {};
  const body = new El("body");
  const fakeWin = {
    innerWidth: w, innerHeight: h,
    getComputedStyle: (el) => ({ display: el.style.display ?? "block" }),
    requestAnimationFrame: (f) => frames.push(f),
    addEventListener: (t, f) => (winL[t] ??= []).push(f),
    MutationObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} },
  };
  const doc = { createElement: (tag) => new El(tag), body };
  const panels = createPanels({ window: fakeWin, document: doc, storage });
  const flush = () => { for (let i = 0; i < 5 && frames.length; i++) frames.splice(0).forEach((f) => f()); };
  const cards = {};
  const mk = (id, size, { head = true, hidden = false, title = id, ...opts } = {}) => {
    const el = new El("div", "", size);
    el.style.display = hidden ? "none" : "block";
    let h2 = null;
    if (head) { h2 = el.appendChild(new El("div", "head")); const h3 = h2.appendChild(new El("h3")); h3.textContent = title; h2.appendChild(new El("button", "x")); }
    el.appendChild(new El("div", "body"));
    body.appendChild(el);
    panels.register(id, el, head ? opts : { handle: null, ...opts });
    flush();
    return (cards[id] = { id, el, head: h2, observer: observers.at(-1) });
  };
  const show = (c) => { c.el.style.display = "block"; c.observer.cb([{ type: "attributes" }]); flush(); }; // the page opens a card: its style changes
  const hide = (c) => { c.el.style.display = "none"; c.observer.cb([{ type: "attributes" }]); flush(); }; // the page closes it
  const ptr = (type, x, y) => { for (const f of winL[type] ?? []) f({ clientX: x, clientY: y, pointerId: 1 }); };
  return { panels, store, win: fakeWin, flush, mk, show, hide, winL, observers, body, cards, ptr, move: (x, y) => ptr("pointermove", x, y), up: (x, y) => ptr("pointerup", x, y) };
}
const stored = (w) => JSON.parse(w.store.get(PANELS_STORAGE_KEY));
const at = (el) => [parseFloat(el.style.left), parseFloat(el.style.top)];
const press = (c, x, y, target = c.head) => c.el.fire("pointerdown", { clientX: x, clientY: y, target });
const chips = (c) => c.head.children.find((k) => k.cls.has("ptabs"))?.children ?? [];
const chipOf = (c, id) => chips(c).find((k) => k.tabId === id);
const tabsOf = (w) => w.panels.layout().windows.map((x) => x.tabs.join("+"));
// the tool cards of the page, open: Items 224-wide / Fungal / Alchemy; 400 px tall each
const tools = (w, ids = ["spawnpanel", "fungalpanel", "alchpanel"]) => ids.map((id, i) => w.mk(id, { w: 300, h: 400 }, { home: "tools", tab: ["Items", "Fungal", "Alchemy", "Perks"][["spawnpanel", "fungalpanel", "alchpanel", "perkpanel"].indexOf(id)], hidden: true }));
const openAll = (w, cs) => cs.forEach((c) => w.show(c));

describe("createPanels: opening", () => {
  test("WORLD top-left; a hidden card takes no room until the page shows it; shown, it is a window at the tools' place", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const [spawn] = tools(w, ["spawnpanel"]);
    expect(at(ui.el)).toEqual([8, 8]);
    expect(ui.el.style.right).toBe("auto");
    expect(ui.el.style.width).toBe("276px"); // the window's width, whatever the card's own CSS
    expect(spawn.el.style.left).toBeUndefined(); // never placed while hidden
    expect(w.store.has(PANELS_STORAGE_KEY)).toBe(true); // WORLD, open at load, was stored
    w.show(spawn);
    expect(at(spawn.el)).toEqual([1280 - 8 - 392, 8]);
    expect(spawn.el.style.width).toBe("392px");
    expect(spawn.el.style.height).toBe("auto");
    expect(parseFloat(spawn.el.style.maxHeight)).toBe(800 - 8); // the room from its top to the bottom of the viewport
    expect(spawn.el.cls.has("stacked")).toBe(false);
  });
  test("several tool cards share one window: the last opened is shown, the others are stashed; the shown card's head carries the strip of tabs", () => {
    const w = world();
    w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w);
    openAll(w, cs);
    const [spawn, fungal, alch] = cs;
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+fungalpanel+alchpanel"]);
    expect(cs.map((c) => c.el.cls.has("stash"))).toEqual([true, true, false]);
    expect(cs.every((c) => c.el.cls.has("stacked"))).toBe(true);
    expect(cs.map((c) => at(c.el))).toEqual([[880, 8], [880, 8], [880, 8]]); // all at the window's place: switching is instant
    expect(chips(alch).map((k) => [k.textContent, k.cls.has("on")])).toEqual([["Items", false], ["Fungal", false], ["Alchemy", true]]);
    expect(chips(spawn)).toEqual([]); // only the shown card carries the strip
    expect(alch.head.children[0].cls.has("ptabs")).toBe(true);
    expect(w.panels.isOpen("fungalpanel")).toBe(true);
    expect(w.panels.isOpen("perkpanel")).toBe(false);
  });
  test("a re-rendered header gets its fold button and its strip again; no header, no button, no strip", () => {
    const w = world();
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    const fungal = cs[1];
    expect(fungal.head.children.map((c) => c.tag + "." + [...c.cls].join("."))).toEqual(["div.ptabs", "h3.", "button.pbtn.pfold", "button.x"]);
    expect(fungal.head.title).toMatch(/drag to move/);
    fungal.el.children.splice(0, 1); // innerHTML = a new header
    const fresh = new El("div", "head"); fresh.appendChild(new El("h3")).textContent = "FUNGAL"; fresh.appendChild(new El("button", "x")); fungal.el.insertBefore(fresh, fungal.el.children[0]);
    fungal.observer.cb([{ type: "childList" }]); w.flush();
    expect(fresh.children.map((c) => [...c.cls].join("."))).toEqual(["ptabs", "", "pbtn.pfold", "x"]);
    const legend = w.mk("legend", { w: 200, h: 100 }, { head: false, home: "legend" });
    expect(legend.el.cls.has("grab")).toBe(true);
    expect(legend.el.children.some((c) => c.cls.has("pfold") || c.cls.has("ptabs"))).toBe(false);
  });
  test("the tab label is the option, else the header's title; a window with one card shows no strip", () => {
    const w = world();
    const a = w.mk("spawnpanel", { w: 300, h: 300 }, { home: "tools", title: "WAND / ITEMS", hidden: true }), b = w.mk("fungalpanel", { w: 300, h: 300 }, { home: "tools", title: "FUNGAL SHIFTS", hidden: true });
    w.show(a);
    expect(chips(a)).toEqual([]);
    w.show(b);
    expect(chips(b).map((k) => k.textContent)).toEqual(["WAND / ITEMS", "FUNGAL SHIFTS"]);
    w.hide(b);
    expect(chips(a)).toEqual([]); // back to one card: its title is its header again
    expect(a.head.children.some((c) => c.cls.has("ptabs"))).toBe(false);
    expect(a.el.cls.has("stacked")).toBe(false);
  });
});

describe("createPanels: closing resets a card", () => {
  test("a window with several cards: closing one leaves the window as the user made it, the card opened again joins it as the shown tab", () => {
    const w = world();
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    const [spawn, fungal] = cs;
    w.body.children.find((c) => c.cls.has("prz-w")).fire("pointerdown", { clientX: 880, clientY: 300 });
    w.move(700, 300); w.up(700, 300); // widened to 572
    w.hide(fungal);
    expect(tabsOf(w)).toEqual(["spawnpanel"]);
    expect(spawn.el.style.width).toBe("572px");
    expect(chips(spawn)).toEqual([]); // alone again: no strip
    w.show(fungal);
    expect(tabsOf(w)).toEqual(["spawnpanel+fungalpanel"]);
    expect(fungal.el.style.width).toBe("572px");
    expect(spawn.el.cls.has("stash")).toBe(true);
    expect(fungal.el.cls.has("stash")).toBe(false);
  });
  test("a card closed after the window was moved and resized: the window keeps its place for the others; once it is empty the next opening is a new default window", () => {
    const w = world();
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    const handle = w.body.children.find((c) => c.cls.has("prz-w"));
    handle.fire("pointerdown", { clientX: 880, clientY: 300 });
    w.move(780, 300); w.up(780, 300);
    expect(w.panels.layout().windows[0]).toMatchObject({ w: 492, ax: "r", x: 8 });
    expect(spawn.el.style.width).toBe("492px");
    w.hide(spawn);
    expect(w.panels.layout().windows).toEqual([]);
    expect(stored(w).windows).toEqual([]); // nothing of it is kept
    w.show(spawn);
    expect(w.panels.layout().windows[0]).toMatchObject({ w: 392, h: null, ax: "r", ay: "t", x: 8, y: 8 });
    expect(spawn.el.style.width).toBe("392px");
    expect(at(spawn.el)).toEqual([880, 8]);
  });
  test("a card dragged out into a window of its own and closed comes back into the tools' window, not where it was dropped", () => {
    const w = world();
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    const [spawn, fungal] = cs;
    press(fungal, 1000, 20, chipOf(fungal, "fungalpanel")); w.move(1000 - 300, 300); w.move(500, 300); w.up(500, 300);
    expect(tabsOf(w)).toEqual(["spawnpanel", "fungalpanel"]);
    expect(at(fungal.el)[0]).toBeLessThan(880);
    w.hide(fungal); w.show(fungal);
    expect(tabsOf(w)).toEqual(["spawnpanel+fungalpanel"]);
    expect(at(fungal.el)).toEqual([880, 8]);
  });
});

describe("createPanels: tabs", () => {
  test("a click on a tab shows it (saved); a click on the shown tab, or the fold button, folds the window and a click on a hidden tab of a folded one shows and unfolds", () => {
    const w = world();
    const cs = tools(w);
    openAll(w, cs);
    const [spawn, fungal, alch] = cs;
    press(alch, 900, 20, chipOf(alch, "spawnpanel")); w.up(900, 20);
    expect([spawn, fungal, alch].map((c) => c.el.cls.has("stash"))).toEqual([false, true, true]);
    expect(chips(spawn).map((k) => k.cls.has("on"))).toEqual([true, false, false]); // the strip moved with the shown card
    expect(chips(alch)).toEqual([]);
    expect(stored(w).windows.at(-1).active).toBe("spawnpanel");
    press(spawn, 900, 20, chipOf(spawn, "spawnpanel")); w.up(900, 20); // the shown tab
    expect(spawn.el.cls.has("folded")).toBe(true);
    expect(stored(w).windows.at(-1).folded).toBe(true);
    expect(w.panels.isFolded("spawnpanel")).toBe(true);
    expect(spawn.head.children.find((c) => c.cls.has("pfold")).attrs["aria-expanded"]).toBe("false");
    press(spawn, 1200, 20); w.up(1200, 20); // the empty strip: unfolds
    expect(spawn.el.cls.has("folded")).toBe(false);
    w.panels.setFolded("spawnpanel", true);
    press(spawn, 1000, 20, chipOf(spawn, "fungalpanel")); w.up(1000, 20);
    expect(w.panels.isFolded("fungalpanel")).toBe(false);
    expect(fungal.el.cls.has("stash")).toBe(false);
  });
  test("the page's own button asks `focus`: a tab behind another is shown (true); the shown one is left to the page's toggle (false); a closed one too", () => {
    const w = world();
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    expect(w.panels.focus("spawnpanel")).toBe(true);
    expect(cs[0].el.cls.has("stash")).toBe(false);
    expect(w.panels.focus("spawnpanel")).toBe(false);
    w.hide(cs[1]);
    expect(w.panels.focus("fungalpanel")).toBe(false);
  });
  test("the fold button never starts a drag; a press on a field / button or outside the header is not a drag either; foldOnClick:false leaves the click to the page", () => {
    const w = world();
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    const fold = spawn.head.children.find((c) => c.cls.has("pfold")), x = spawn.head.children.find((c) => c.cls.has("x")), body = spawn.el.children.find((c) => c.cls.has("body"));
    for (const t of [fold, x, body]) { press(spawn, 1000, 20, t); w.move(600, 400); expect(spawn.el.cls.has("dragging")).toBe(false); w.up(600, 400); }
    fold.fire("click", {});
    expect(spawn.el.cls.has("folded")).toBe(true);
    fold.fire("click", {});
    expect(spawn.el.cls.has("folded")).toBe(false);
    const keep = w.mk("telemetry", { w: 320, h: 100 }, { home: "about", tabbable: false, foldOnClick: false });
    press(keep, 100, 700); w.up(100, 700);
    expect(keep.el.cls.has("folded")).toBe(false);
  });
});

describe("createPanels: moving, tearing out, dropping on a strip", () => {
  test("a drag past the slop moves the window (grab offset kept), saves it, pins it to the nearest corner; under the slop it is a click", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    press(ui, 100, 20);
    w.move(100 + DRAG_SLOP - 2, 20);
    expect(ui.el.cls.has("dragging")).toBe(false);
    w.move(700, 250);
    expect(ui.el.cls.has("dragging")).toBe(true);
    expect(w.body.children.find((c) => c.id === "panel-shield").captured).toBe(true); // every pointer event goes to the shield, none to the map
    expect(at(ui.el)).toEqual([700 - 92, 250 - 12]); // the pointer keeps its place on the window (grabbed at 100 - 8, 20 - 8)
    w.up(700, 250);
    expect(ui.el.cls.has("dragging")).toBe(false);
    expect(w.body.children.find((c) => c.id === "panel-shield").style.display).toBe("none");
    expect(stored(w).windows[0]).toMatchObject({ ax: "r", ay: "t", x: 396, y: 238, w: 276, h: null }); // its middle is right of the viewport's: pinned 1280 - 608 - 276 from the right edge
    expect(at(ui.el)).toEqual([608, 238]);
  });
  test("a window stays on-screen however it is dragged", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    press(ui, 100, 20); w.move(5000, 5000); w.up(5000, 5000);
    expect(at(ui.el)).toEqual([1280 - 276, 800 - 500]);
    press(ui, 1100, 700); w.move(-500, -500); w.up(-500, -500);
    expect(at(ui.el)).toEqual([0, 0]);
  });
  test("a tab torn out of a strip becomes a window of its own under the pointer, the others stay; dropped in the open it stays there", () => {
    const w = world();
    w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w);
    openAll(w, cs);
    const [spawn, fungal, alch] = cs;
    press(alch, 1088, 23, chipOf(alch, "alchpanel"));
    w.move(1088 - 2, 23); // under the slop: still a click
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+fungalpanel+alchpanel"]);
    w.move(600, 300);
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+fungalpanel", "alchpanel"]);
    expect(at(alch.el)).toEqual([600 - (1088 - 880), 300 - (23 - 8)]); // the pointer keeps its place on the torn-out window, which has the source's width
    expect(alch.el.style.width).toBe("392px");
    expect(alch.el.cls.has("stash")).toBe(false);
    expect(alch.el.cls.has("stacked")).toBe(false);
    expect(fungal.el.cls.has("stash")).toBe(false); // the source shows the tab that slid into the gap
    expect(chips(fungal).map((k) => k.textContent)).toEqual(["Items", "Fungal"]);
    w.up(600, 300);
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+fungalpanel", "alchpanel"]);
    expect(stored(w).windows.at(-1)).toMatchObject({ key: null, tabs: ["alchpanel"], ax: "l", x: 392, y: 285, w: 392 });
    expect(spawn.el.style.display).toBe("block");
  });
  test("dropped on another window's strip it joins it at the pointer; the hint shows the strip and the line while over it, hides after", () => {
    const w = world();
    w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w);
    openAll(w, cs);
    const [, , alch] = cs;
    const snap = () => w.body.children.find((c) => c.id === "panel-snap"), mark = () => w.body.children.find((c) => c.id === "panel-ins");
    press(alch, 1088, 23, chipOf(alch, "alchpanel")); w.move(500, 300); w.move(400, 300);
    expect(snap().style.display).toBe("none");
    w.move(1000, 20); // over the tools window's strip (x 880..1272, y 8..38) — tabs Items 890..962, Fungal 970..1042: after Items' middle (926), before Fungal's (1006)
    expect(snap().style).toMatchObject({ display: "block", left: "880px", top: "8px", width: "392px", height: "30px" });
    expect(mark().style).toMatchObject({ display: "block", left: "969px" });
    w.up(1000, 20);
    expect(snap().style.display).toBe("none");
    expect(mark().style.display).toBe("none");
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+alchpanel+fungalpanel"]);
    expect(w.panels.layout().windows.at(-1).active).toBe("alchpanel");
    expect(alch.el.cls.has("stash")).toBe(false);
    expect(at(alch.el)).toEqual([880, 8]);
    expect(stored(w).windows.at(-1).tabs).toEqual(["spawnpanel", "alchpanel", "fungalpanel"]);
  });
  test("a one-card window's header is its tab: dropped on another strip it joins it; a card that is no tab (info box, search bar) never does, it is only moved", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    const about = w.mk("telemetry", { w: 352, h: 120 }, { home: "about", tabbable: false });
    const search = w.mk("searchbox", { w: 360, h: 40 }, { head: false, home: "search", tabbable: false });
    // WORLD, a tabbable one-card window, can be stacked with the tools: dropped on the right half of the strip, after the last tab
    press(ui, 100, 20); w.move(900, 25); w.move(1200, 20); w.up(1200, 20);
    expect(tabsOf(w).find((t) => t.includes("ui"))).toBe("spawnpanel+fungalpanel+ui");
    expect(w.panels.layout().windows.find((x) => x.tabs.includes("ui")).active).toBe("ui");
    // the info box and the search bar are only moved, wherever they are dropped — onto the strip too
    press(about, 100, 740); w.move(900, 40); w.move(1000, 20);
    expect(w.body.children.find((c) => c.id === "panel-snap")?.style.display ?? "none").toBe("none");
    w.up(1000, 20);
    press(search, 600, 20, search.el); w.move(1000, 20); w.up(1000, 20);
    expect(tabsOf(w).sort()).toEqual(["searchbox", "spawnpanel+fungalpanel+ui", "telemetry"]);
  });
  test("a window dragged by the empty part of its strip moves as a whole (no tab leaves, no drop on a strip)", () => {
    const w = world();
    const cs = tools(w);
    openAll(w, cs);
    w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    press(cs[2], 1250, 20); w.move(700, 300); w.move(100, 40);
    w.up(100, 40);
    expect(tabsOf(w).sort()).toEqual(["spawnpanel+fungalpanel+alchpanel", "ui"].sort());
    expect(at(cs[2].el)[0]).toBeLessThan(400);
  });
  test("Escape puts everything back: a torn-out tab returns to its strip, a moved window to its place; nothing is saved", () => {
    const w = world();
    const cs = tools(w);
    openAll(w, cs);
    const before = w.store.get(PANELS_STORAGE_KEY);
    press(cs[2], 1088, 23, chipOf(cs[2], "alchpanel")); w.move(600, 300); w.move(500, 400);
    expect(tabsOf(w)).toHaveLength(2);
    w.winL.keydown.forEach((f) => f({ key: "Escape" }));
    expect(tabsOf(w)).toEqual(["spawnpanel+fungalpanel+alchpanel"]);
    expect(at(cs[2].el)).toEqual([880, 8]);
    expect(cs[2].el.cls.has("dragging")).toBe(false);
    expect(w.store.get(PANELS_STORAGE_KEY)).toBe(before);
    w.up(500, 400); // the release that follows does nothing
    expect(tabsOf(w)).toEqual(["spawnpanel+fungalpanel+alchpanel"]);
  });
  test("the window under the hand is the front-most; a press on any card raises its window", () => {
    const w = world();
    const ui = w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    expect(parseInt(spawn.el.style.zIndex)).toBeGreaterThan(parseInt(ui.el.style.zIndex));
    press(ui, 100, 200, ui.el.children[1]); w.up(100, 200); w.flush();
    expect(parseInt(ui.el.style.zIndex)).toBeGreaterThan(parseInt(spawn.el.style.zIndex));
  });
});

describe("createPanels: resizing", () => {
  const grip = (w, dir) => w.body.children.filter((c) => c.cls.has("prz")).find((c) => c.cls.has(`prz-${dir}`));
  test("every resizable window has eight handles on its edges and corners; folded ones, and cards that must keep their size, none", () => {
    const w = world();
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    expect(w.body.children.filter((c) => c.cls.has("prz"))).toHaveLength(8);
    expect(grip(w, "e").style).toMatchObject({ left: `${880 + 392 - 2}px`, display: "block" });
    expect(grip(w, "se").style).toMatchObject({ left: `${880 + 392 - 9}px`, top: `${8 + 400 - 9}px`, width: "14px" });
    w.panels.setFolded("spawnpanel", true);
    expect(grip(w, "e").style.display).toBe("none");
    w.panels.setFolded("spawnpanel", false);
    expect(grip(w, "e").style.display).toBe("block");
    w.mk("searchbox", { w: 360, h: 40 }, { head: false, home: "search", tabbable: false });
    expect(w.body.children.filter((c) => c.cls.has("prz"))).toHaveLength(8); // no handles for the search bar
    w.hide(spawn);
    expect(w.body.children.filter((c) => c.cls.has("prz"))).toHaveLength(0); // the window is gone, so are its handles
  });
  test("dragging the west edge widens a right-hand window to the left, keeping its right edge; the card's width follows, only the width is a user size; saved", () => {
    const w = world();
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    grip(w, "w").fire("pointerdown", { clientX: 880, clientY: 300 });
    expect(w.body.children.find((c) => c.id === "panel-shield").style.cursor).toBe("ew-resize");
    w.move(800, 300);
    expect(spawn.el.style.width).toBe("472px");
    expect(at(spawn.el)).toEqual([800, 8]);
    w.move(2000, 300); // past the minimum: the left edge stops, the right one stays
    expect(spawn.el.style.width).toBe(`${MIN_W}px`);
    expect(at(spawn.el)).toEqual([1280 - 8 - MIN_W, 8]);
    w.move(780, 300); w.up(780, 300);
    expect(stored(w).windows[0]).toMatchObject({ ax: "r", x: 8, w: 492, h: null });
    expect(spawn.el.cls.has("dragging")).toBe(false);
  });
  test("the south edge and the corners set the height too; the card scrolls inside it (max-height); the window keeps the size across its tabs", () => {
    const w = world();
    const cs = tools(w, ["spawnpanel", "fungalpanel"]);
    openAll(w, cs);
    const [spawn, fungal] = cs;
    grip(w, "se").fire("pointerdown", { clientX: 1272, clientY: 408 });
    w.move(1300, 700); w.up(1300, 700);
    expect(stored(w).windows[0]).toMatchObject({ w: 400, h: 692 }); // the viewport's right edge stops the width (880 + 400); 400 + 292 = 692 tall
    expect(fungal.el.style.height).toBe("692px");
    expect(spawn.el.style.height).toBe("692px"); // the hidden tab too: switching changes nothing
    expect(fungal.el.style.maxHeight).toBe("692px");
    w.panels.focus("spawnpanel");
    expect(spawn.el.style.height).toBe("692px");
    grip(w, "nw").fire("pointerdown", { clientX: 880, clientY: 8 });
    w.move(780, 108); w.up(780, 108);
    expect(stored(w).windows[0]).toMatchObject({ w: 500, h: 592 });
    expect(at(spawn.el)).toEqual([780, 108]);
  });
  test("Escape during a resize puts the old size back; a right-click or a second press does not start one", () => {
    const w = world();
    const [spawn] = tools(w, ["spawnpanel"]);
    w.show(spawn);
    grip(w, "e").fire("pointerdown", { clientX: 1272, clientY: 300, button: 2 });
    w.move(1000, 300);
    expect(spawn.el.style.width).toBe("392px");
    grip(w, "w").fire("pointerdown", { clientX: 880, clientY: 300 });
    w.move(700, 300);
    expect(spawn.el.style.width).toBe("572px");
    w.winL.keydown.forEach((f) => f({ key: "Escape" }));
    expect(spawn.el.style.width).toBe("392px");
    expect(w.panels.layout().windows[0]).toMatchObject({ w: 392, x: 8 });
  });
});

describe("createPanels: it remembers (WORLD, the search bar, the info box) — and forgets the tools", () => {
  test("a reload puts the cards that were open back (place, fold, size); the tool cards are closed then and open at the default place, even after a custom window", () => {
    const w1 = world();
    const ui = w1.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w1, ["spawnpanel", "fungalpanel"]);
    openAll(w1, cs);
    press(ui, 100, 20); w1.move(900, 600); w1.up(900, 600); // WORLD moved
    w1.panels.setFolded("ui", true);
    press(cs[1], 1000, 20, chipOf(cs[1], "fungalpanel")); w1.move(500, 300); w1.move(400, 300); w1.up(400, 300); // a tool torn out
    const saved = w1.store.get(PANELS_STORAGE_KEY);
    expect(parseLayout(saved).windows.map((x) => x.tabs.join("+"))).toContain("fungalpanel"); // the tools were open then: they are in the stored layout...
    const w2 = world({ stored: saved, w: 800, h: 500 }); // a smaller window now
    const ui2 = w2.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const [spawn2, fungal2] = tools(w2, ["spawnpanel", "fungalpanel"]);
    expect(ui2.el.cls.has("folded")).toBe(true);
    expect(at(ui2.el)).toEqual([800 - 196 - 276, 300]); // WORLD's right-hand pin (196 from the right edge) follows the smaller window
    expect(w2.panels.layout().windows).toHaveLength(1); // ...but closed at load, so nothing of them is put back
    w2.show(spawn2); w2.show(fungal2); // a card that opens after the load is a first visit
    expect(w2.panels.layout().windows.map((x) => x.tabs.join("+"))).toEqual(["ui", "spawnpanel+fungalpanel"]);
    expect(at(fungal2.el)).toEqual([800 - 8 - 392, 8]);
    expect(w2.panels.layout().windows[1]).toMatchObject({ w: 392, h: null, folded: false });
  });
  test("cards that are open when the page loads (the page opens some of its own) go back into their stored windows, as stacked tabs", () => {
    const w1 = world();
    const cs = tools(w1, ["spawnpanel", "fungalpanel"]);
    openAll(w1, cs);
    const grip = w1.body.children.find((c) => c.cls.has("prz-w"));
    grip.fire("pointerdown", { clientX: 880, clientY: 300 }); w1.move(700, 300); w1.up(700, 300);
    const w2 = world({ stored: w1.store.get(PANELS_STORAGE_KEY) });
    const a = w2.mk("spawnpanel", { w: 300, h: 400 }, { home: "tools" }), b = w2.mk("fungalpanel", { w: 300, h: 400 }, { home: "tools" }); // both shown at registration
    expect(w2.panels.layout().windows).toHaveLength(1);
    expect(w2.panels.layout().windows[0]).toMatchObject({ tabs: ["spawnpanel", "fungalpanel"], active: "fungalpanel", w: 572 });
    expect(a.el.style.width).toBe("572px");
    expect(at(b.el)).toEqual([1280 - 8 - 572, 8]);
  });
  test("a window the page's own card is registered with (the search bar) starts at its home's place; moved, it is remembered, reset puts it back", () => {
    const w = world();
    const box = w.mk("searchbox", { w: 360, h: 40 }, { head: false, home: "search", tabbable: false });
    expect(at(box.el)).toEqual([460, 8]);
    press(box, 470, 20, box.el); w.move(700, 300); w.up(700, 300);
    expect(stored(w).windows[0]).toMatchObject({ key: "search", ax: "r", ay: "t", x: 230, y: 288 }); // dropped right of the middle: pinned to the right edge (1280 - 690 - 360)
    w.panels.reset();
    w.flush();
    expect(at(box.el)).toEqual([460, 8]);
    expect(stored(w).windows[0]).toMatchObject({ key: "search", ax: "c", x: 0, y: 8 });
  });
  test("a card's first-visit fold is the page's to set (register `folded`): a stored choice wins at load; reset returns to the default", () => {
    const w1 = world();
    const box = w1.mk("telemetry", { w: 320, h: 120 }, { home: "about", tabbable: false, folded: true }); // e.g. the server build: its box starts on its header
    expect(box.el.cls.has("folded")).toBe(true);
    w1.panels.setFolded("telemetry", false); // the visitor opens it
    const w2 = world({ stored: w1.store.get(PANELS_STORAGE_KEY) });
    const again = w2.mk("telemetry", { w: 320, h: 120 }, { home: "about", tabbable: false, folded: true });
    expect(again.el.cls.has("folded")).toBe(false);
    w2.panels.setFolded("telemetry", true); w2.panels.setFolded("telemetry", false);
    w2.panels.reset();
    expect(again.el.cls.has("folded")).toBe(true);
    expect(w2.panels.layout().windows[0]).toMatchObject({ key: "about", ax: "l", ay: "b", folded: true });
  });
  test("reset: every open card back in its default window — the stacked tools stack again at the default place", () => {
    const w = world();
    w.mk("ui", { w: 264, h: 500 }, { home: "world" });
    const cs = tools(w);
    openAll(w, cs);
    press(cs[2], 1088, 23, chipOf(cs[2], "alchpanel")); w.move(500, 300); w.move(400, 300); w.up(400, 300);
    expect(tabsOf(w)).toHaveLength(3);
    w.panels.reset();
    w.flush();
    expect(tabsOf(w)).toEqual(["ui", "spawnpanel+fungalpanel+alchpanel"]);
    expect(cs.map((c) => at(c.el))).toEqual([[880, 8], [880, 8], [880, 8]]);
  });
  test("a folded window of several cards, open at load, comes back folded with the same shown tab", () => {
    const w1 = world();
    const cs = tools(w1, ["spawnpanel", "fungalpanel", "alchpanel"]);
    openAll(w1, cs);
    w1.panels.focus("fungalpanel");
    w1.panels.setFolded("fungalpanel", true);
    expect(stored(w1).windows[0]).toMatchObject({ active: "fungalpanel", folded: true });
    const w2 = world({ stored: w1.store.get(PANELS_STORAGE_KEY) });
    const open2 = ["spawnpanel", "fungalpanel", "alchpanel"].map((id) => w2.mk(id, { w: 300, h: 400 }, { home: "tools" }));
    expect(tabsOf(w2)).toEqual(["spawnpanel+fungalpanel+alchpanel"]);
    expect(open2.map((c) => c.el.cls.has("folded"))).toEqual([true, true, true]);
    expect(open2.map((c) => c.el.cls.has("stash"))).toEqual([true, false, true]);
    expect(w2.panels.isFolded("alchpanel")).toBe(true);
  });
  test("storage that throws (private mode) never breaks the page", () => {
    const store = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
    const frames = [];
    const fakeWin = { innerWidth: 1000, innerHeight: 700, getComputedStyle: () => ({ display: "block" }), requestAnimationFrame: (f) => frames.push(f), addEventListener() {}, MutationObserver: class { observe() {} } };
    const p = createPanels({ window: fakeWin, document: { createElement: (t) => new El(t), body: new El("body") }, storage: store });
    const el = new El("div", "", { w: 200, h: 100 });
    el.appendChild(new El("div", "head"));
    p.register("ui", el, { home: "world" });
    expect(() => { frames.splice(0).forEach((f) => f()); p.setFolded("ui", true); p.reset(); frames.splice(0).forEach((f) => f()); }).not.toThrow();
    expect(p.layout().windows).toHaveLength(1);
  });
});
