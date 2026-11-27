import { readFileSync } from "node:fs";
// The generated-map viewer's state machines (src/generator/viewer/genmap-viewer.mjs): tile
// entries with retry, the single status-poll loop, and the composed status
// line. No DOM — images, fetch and timers are fakes.

import { describe, test, expect } from "vitest";
import {
  createTileCache,
  createStatusPoller,
  composeStatus,
  genProgress,
  notice,
  TILE_RETRY_MS,
  POLL_GENERATING_MS,
  POLL_READY_MS,
  POLL_ERROR_MS,
} from "../../../generator/viewer/genmap-viewer.mjs";

function tileHarness() {
  let t = 0;
  const images = [], wakes = [], settles = [];
  const cache = createTileCache({
    makeImage: () => { const img = {}; images.push(img); return img; },
    onSettle: (k, e) => settles.push([k, e.state]),
    now: () => t,
    scheduleFn: (fn, ms) => wakes.push({ fn, ms }),
  });
  return { cache, images, wakes, settles, setNow: (v) => { t = v; } };
}

describe("tile entry: loading → ok | error → retry", () => {
  test("a load settles ok; repeated requests reuse the entry", () => {
    const h = tileHarness();
    const e = h.cache.request("k", "/t.png?e=1");
    expect(e.state).toBe("loading");
    expect(h.images[0].src).toBe("/t.png?e=1");
    h.images[0].onload();
    expect(h.cache.request("k", "/t.png?e=1").state).toBe("ok");
    expect(h.images).toHaveLength(1);
  });

  test("an error is reported, waits its backoff, then re-asks with a cache-busting attempt", () => {
    const h = tileHarness();
    h.cache.request("k", "/t.png?e=1");
    h.images[0].onerror();
    expect(h.cache.peek("k").state).toBe("error");
    expect(h.wakes[0].ms).toBe(TILE_RETRY_MS[0]); // the page is woken to re-ask
    h.setNow(TILE_RETRY_MS[0] - 1);
    h.cache.request("k", "/t.png?e=1");
    expect(h.images).toHaveLength(1); // too early
    h.setNow(TILE_RETRY_MS[0]);
    expect(h.cache.request("k", "/t.png?e=1").state).toBe("loading");
    expect(h.images[1].src).toBe("/t.png?e=1&r=1");
    h.images[1].onerror();
    expect(h.wakes[1].ms).toBe(TILE_RETRY_MS[1]);
  });

  test("clear() orphans in-flight loads: their late callbacks change nothing", () => {
    const h = tileHarness();
    h.cache.request("k", "/a.png");
    const stale = h.images[0];
    h.cache.clear();
    stale.onload();
    expect(h.cache.peek("k")).toBe(undefined);
    expect(h.settles).toHaveLength(0);
  });
});

function pollHarness() {
  const timers = [];
  const calls = [], statuses = [], errors = [];
  let responder = () => Promise.resolve({ ready: false, done: 0, total: 10 });
  const poller = createStatusPoller({
    fetchStatus: (seed) => { calls.push(seed); return responder(seed); },
    onStatus: (seed, s) => statuses.push([seed, s]),
    onError: (seed, err, wait) => errors.push([seed, wait]),
    setTimeoutFn: (fn, ms) => { const t = { fn, ms, cancelled: false }; timers.push(t); return t; },
    clearTimeoutFn: (t) => { t.cancelled = true; },
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const fireNext = async () => {
    const t = timers.find((x) => !x.cancelled && !x.fired);
    t.fired = true;
    t.fn();
    await flush();
    return t;
  };
  return { poller, timers, calls, statuses, errors, flush, fireNext, respond: (fn) => { responder = fn; } };
}

describe("status poll: one loop, survives errors", () => {
  test("polls fast while generating, slow once ready", async () => {
    const h = pollHarness();
    h.poller.follow(1);
    await h.flush();
    expect(h.timers.at(-1).ms).toBe(POLL_GENERATING_MS);
    h.respond(() => Promise.resolve({ ready: true }));
    await h.fireNext();
    expect(h.timers.at(-1).ms).toBe(POLL_READY_MS);
  });

  test("a failing fetch backs off and keeps polling (it used to stop forever)", async () => {
    const h = pollHarness();
    h.respond(() => Promise.reject(new Error("ECONNREFUSED")));
    h.poller.follow(1);
    await h.flush();
    await h.fireNext();
    await h.fireNext();
    expect(h.errors.map((e) => e[1])).toEqual(POLL_ERROR_MS.slice(0, 3));
    h.respond(() => Promise.resolve({ ready: true, epoch: "x" }));
    await h.fireNext();
    expect(h.statuses.at(-1)[1].epoch).toBe("x");
    expect(h.timers.at(-1).ms).toBe(POLL_READY_MS);
  });

  test("follow() supersedes: N seed switches leave exactly one live loop, late answers dropped", async () => {
    const h = pollHarness();
    let release;
    h.respond(() => new Promise((r) => { release = r; }));
    h.poller.follow(1);
    const slow = release;
    h.respond(() => Promise.resolve({ ready: true }));
    for (let s = 2; s <= 5; s++) h.poller.follow(s);
    await h.flush();
    slow({ ready: false }); // seed 1's late answer
    await h.flush();
    expect(h.statuses.map((x) => x[0])).toEqual([5]); // only the current seed's answer lands
    const live = h.timers.filter((t) => !t.cancelled && !t.fired);
    expect(live).toHaveLength(1);
  });

  test("stop() ends the loop", async () => {
    const h = pollHarness();
    h.poller.follow(1);
    await h.flush();
    h.poller.stop();
    expect(h.timers.every((t) => t.cancelled || t.fired)).toBe(true);
  });
});

describe("composeStatus world frame", () => {
  const base = { seed: 7, z: 1, gen: { ready: true }, unreachable: null, tiles: { pending: 0, failed: 0 }, notice: null, marker: null, now: 1000 };
  test("the idle line names the displayed world's canvas origin: 17920 base, 16384 NG+ (32 chunks)", () => {
    expect(composeStatus(base)).toMatch(/world px = canvas − \(17920, 31744\)/);
    expect(composeStatus({ ...base, originX: 16384 })).toMatch(/world px = canvas − \(16384, 31744\)/);
  });
  test("public/genmap.html derives W2C.x from the NG+ count (35 chunks base, 32 NG+) — spawns / teleporters / the marker share it", () => {
    const html = readFileSync(new URL("../../../../public/genmap.html", import.meta.url), "utf8");
    expect(html).toMatch(/const W2C = \{ get x\(\) \{ return \(parseInt\(document\.getElementById\("ngn"\)\.value, 10\) > 0 \|\| document\.getElementById\("mode"\)\.value !== "normal" \? 32 : 35\) \* 512; \}, y: 31744 \}/); // a game mode (Nightmare) has the 64-wide map too
    expect(html).not.toMatch(/const W2C = \{ x: 17920/);
  });
});

describe("composeStatus priority", () => {
  const base = { seed: 7, z: 1, gen: { ready: true }, unreachable: null, tiles: { pending: 0, failed: 0 }, notice: null, marker: null, now: 1000 };
  test("idle / loading / failed / generating / unreachable / notice, in priority order", () => {
    expect(composeStatus({ ...base, seed: null })).toMatch(/enter a seed/);
    expect(composeStatus(base)).toMatch(/^seed 7, z1/);
    expect(composeStatus({ ...base, tiles: { pending: 3, failed: 0 } })).toMatch(/^loading 3 tiles/);
    expect(composeStatus({ ...base, tiles: { pending: 3, failed: 2 } })).toMatch(/^2 tiles failed — retrying.*loading 3/);
    const g = { ...base, gen: { ready: false, done: 4, total: 10, errors: [] }, tiles: { pending: 3, failed: 2 } };
    expect(composeStatus(g)).toMatch(/^generating seed 7: 4\/10 areas…/); // no longer erased by draw()
    const u = { ...g, unreachable: { retryAt: 3500 } };
    expect(composeStatus(u)).toMatch(/^genmap server unreachable — retrying in 3s/);
    expect(composeStatus({ ...u, notice: notice("cache cleared", 1000) })).toBe("cache cleared");
    expect(composeStatus({ ...u, notice: notice("cache cleared", 0, 500) })).toMatch(/unreachable/); // expired
  });
  test("the marker suffix shows only on its own seed", () => {
    const marker = { seed: 7, biome: "coalmine", wx: 1.4, wy: -2.6 };
    expect(composeStatus({ ...base, marker })).toMatch(/· coalmine \(1, -3\)$/);
    expect(composeStatus({ ...base, marker: { ...marker, seed: 8 } })).not.toMatch(/coalmine/);
  });
});

describe("the generation progress bar (genProgress)", () => {
  const base = { seed: 7, z: 1, gen: { ready: false, done: 4, total: 10, errors: [] }, unreachable: null, tiles: { pending: 9, failed: 0 }, notice: null, marker: null, now: 1000 };
  test("a generating world is a fraction of its counted areas", () => {
    expect(genProgress(base)).toEqual({ frac: 0.4, done: 4, total: 10 });
    expect(genProgress({ ...base, gen: { ...base.gen, done: 0 } }).frac).toBe(0);
    expect(genProgress({ ...base, gen: { ...base.gen, done: 12 } }).frac).toBe(1); // never past the end
  });
  test("before the world has counted its areas (0/0) the bar is indeterminate, and the line no longer says '0/0 areas'", () => {
    const zero = { ...base, gen: { ready: false, done: 0, total: 0, errors: [] } };
    expect(genProgress(zero)).toEqual({ frac: null, done: 0, total: 0 });
    expect(composeStatus(zero)).toBe("generating seed 7: preparing the world… (9 tiles queued)");
    expect(genProgress({ ...base, gen: { ready: false } }).frac).toBeNull(); // a status without counts
  });
  test("no bar when nothing is generating: ready, failed, server unreachable, status unknown, no seed", () => {
    expect(genProgress({ ...base, gen: { ready: true, done: 10, total: 10 } })).toBeNull();
    expect(genProgress({ ...base, gen: { ...base.gen, failed: "out of memory" } })).toBeNull();
    expect(genProgress({ ...base, unreachable: { retryAt: 3000 } })).toBeNull();
    expect(genProgress({ ...base, gen: null })).toBeNull();
    expect(genProgress({ ...base, seed: null })).toBeNull();
  });
  test("a notice hides the text of the progress, not the progress", () => {
    const n = { ...base, notice: notice("cache cleared", 1000) };
    expect(composeStatus(n)).toBe("cache cleared");
    expect(genProgress(n).frac).toBe(0.4);
  });
  test("public/genmap.html draws it: #genbar under #status, fed by genProgress on every renderStatus", () => {
    const html = readFileSync(new URL("../../../../public/genmap.html", import.meta.url), "utf8");
    expect(html).toMatch(/<div id="status">[^<]*<\/div><div id="genbar"/);
    expect(html).toMatch(/const p = genProgress\(view\)/);
  });
});

describe("live tracking is labelled EXPERIMENTAL / UNRELEASED / WIP and folded by default (public/genmap.html)", () => {
  const html = readFileSync(new URL("../../../../public/genmap.html", import.meta.url), "utf8");
  test("the box has a header carrying the label; its body (status text, Center on player, follow) starts hidden", () => {
    expect(html).toMatch(/<div id="tl-head"[^>]*>.*LIVE TRACKING.*EXPERIMENTAL · UNRELEASED · WIP.*<\/div>/);
    expect(html).toMatch(/<div id="tl-body" style="display:none">\s*<div id="tl-info">[\s\S]*?id="center"[\s\S]*?id="follow"/);
  });
  test("clicking the header toggles it; the browser build has no live box, so it unfolds the note it shows instead", () => {
    expect(html).toMatch(/tlHead\.onclick = \(\) => setTlOpen\(tlBody\.style\.display === "none"\)/);
    expect(html).toMatch(/tlHead\.style\.display = "none"; setTlOpen\(true\);/);
  });
  test("the menu's live button says so too", () => {
    expect(html).toMatch(/<button id="live" title="Live tracking \(EXPERIMENTAL \/ UNRELEASED \/ WIP\)/);
  });
});

describe("game mode (Nightmare) in the viewer", () => {
  const html = readFileSync(new URL("../../../../public/genmap.html", import.meta.url), "utf8");
  test("the Nightmare option is enabled and every world request carries ?mode= (tiles, status, spawns, zones, URL, tile-cache key)", () => {
    expect(html).toMatch(/<option value="nightmare">Nightmare<\/option>/);
    expect(html).not.toMatch(/value="nightmare" disabled/);
    expect(html).toMatch(/const modeQ = \(\) => \(modeValue\(\) \? `&mode=\$\{modeValue\(\)\}` : ""\);/);
    expect(html).toMatch(/&c=\$\{captureOn \? 1 : 0\}&ng=\$\{ngValue\(\)\}&pw=\$\{pwValue\(\)\}\$\{modeQ\(\)\}/);
    expect(html).toMatch(/\/gen\/status\/\$\{sd\}\?ng=\$\{ngValue\(\)\}&pw=\$\{pwValue\(\)\}\$\{modeQ\(\)\}/);
    expect(html).toMatch(/const query = `\?unlocks=\$\{unlocksSel\.value\}&ng=\$\{ngValue\(\)\}&pw=\$\{pwValue\(\)\}\$\{modeQ\(\)\}`/);
    expect(html).toMatch(/\/gen\/zones\/\$\{asked\}\?_=1\$\{modeQ\(\)\}/);
    expect(html).toMatch(/tiles\.request\(`\$\{seed\}\/\$\{ngValue\(\)\}\/\$\{modeValue\(\)\}\/\$\{pwValue\(\)\}\//);
  });
  test("a picked mode forces ng = 0 / pw = 0 (no such variant exists) and locks those controls", () => {
    expect(html).toMatch(/const ngValue = \(\) => \(modeValue\(\) \? 0 :/);
    expect(html).toMatch(/const pwValue = \(\) => \(modeValue\(\) \? 0 :/);
    expect(html).toMatch(/ngInput\.disabled = m; pwSel\.disabled = m; pwAuto\.disabled = m;/);
  });
});


describe("composeStatus: the in-page generator failed", () => {
  const base = { seed: 8675309, z: 1, now: 1000, tiles: { pending: 3, failed: 0 } };
  test("a failed generation is named (first line only), and wins over the progress line and the tile counts", () => {
    const s = composeStatus({ ...base, gen: { ready: false, done: 12, total: 57, errors: [], failed: "world build failed: RangeError: out of memory\n    at stack…" } });
    expect(s).toBe("generation failed — world build failed: RangeError: out of memory");
    expect(composeStatus({ ...base, gen: { ready: false, done: 12, total: 57, failed: null } })).toMatch(/^generating seed 8675309: 12\/57 areas/);
  });
  test("a notice still outranks it (transient messages show first), and a very long message is cut", () => {
    expect(composeStatus({ ...base, notice: { text: "copied", until: 5000 }, gen: { ready: false, failed: "x" } })).toBe("copied");
    expect(composeStatus({ ...base, gen: { ready: false, failed: "y".repeat(500) } }).length).toBeLessThan(200);
  });
});

describe("createTileCache: the LRU cap (browser tiles are 1 MB canvases)", () => {
  const make = (extra) => {
    const imgs = [], evicted = [];
    const cache = createTileCache({ makeImage: () => { const i = {}; imgs.push(i); return i; }, onEvict: (e) => evicted.push(e), ...extra });
    const load = (key) => { const e = cache.request(key, `/t/${key}`); e.img.onload(); return e; };
    return { cache, imgs, evicted, load };
  };
  test("unbounded by default: nothing is ever evicted", () => {
    const { cache, load, evicted } = make({});
    for (let i = 0; i < 50; i++) load(`k${i}`);
    expect(cache.size).toBe(50);
    expect(evicted).toHaveLength(0);
  });
  test("past the cap the least recently used settled tiles go, and onEvict hands them back", () => {
    const { cache, load, evicted } = make({ maxEntries: 3 });
    for (const k of ["a", "b", "c", "d", "e"]) load(k);
    expect(cache.size).toBe(3);
    expect([...cache.peekAll().map(([k]) => k)]).toEqual(["c", "d", "e"]);
    expect(evicted).toHaveLength(2);
  });
  test("reading a tile (request or peek) refreshes it: the tiles drawn this frame survive", () => {
    const { cache, load } = make({ maxEntries: 3 });
    for (const k of ["a", "b", "c"]) load(k);
    cache.peek("a"); // a is now the most recent
    load("d");
    expect(cache.peekAll().map(([k]) => k).sort()).toEqual(["a", "c", "d"]);
    cache.request("c", "/t/c"); // a re-request refreshes too
    load("e");
    expect(cache.peekAll().map(([k]) => k).sort()).toEqual(["c", "d", "e"]);
  });
  test("a tile that is still loading is never evicted (its callbacks would land on nothing)", () => {
    const { cache, evicted } = make({ maxEntries: 2 });
    for (const k of ["a", "b", "c", "d"]) cache.request(k, `/t/${k}`); // none has settled
    expect(cache.size).toBe(4);
    expect(evicted).toHaveLength(0);
  });
  test("an evicted tile that is asked for again simply loads again", () => {
    const { cache, load, imgs } = make({ maxEntries: 1 });
    load("a"); load("b");
    expect(cache.peek("a")).toBeUndefined();
    const n = imgs.length;
    load("a");
    expect(imgs.length).toBe(n + 1);
  });
});
