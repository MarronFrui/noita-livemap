// The page-side API of the browser generator (bundled to <site>/generator-client.js; public/genmap.html imports it when the page
// runs without the genmap server). It makes the generator in the worker (worker-entry.mjs) look to the viewer like the server did:
//   fetch(url)          answers /gen/status|zones|spawns|spawns-status|spellmeta|clear and /fungal/* (the viewer's own HTTP calls)
//   makeTileImage()     an <img>-like object whose `src = "/gen/tile/…"` is rendered by the worker (a canvas: drawImage takes it)
//   assetUrl(rel)       blob URLs of the game's icons / sprites, cut out of the pack
//   setView({x,y,z})    the camera, so the worker renders what is on screen first
// ONE worker, ONE world at a time (a world is ~1.4 GB: switching seed / NG+ / PW / mode TERMINATES the worker and starts a fresh one).
// The Wand / Items overlay's spawn report is derived by that same worker from the world it already holds (no second world), once the
// world is ready; closing the world rejects its pending reports, so nothing can outlive a seed switch.
import { gunzip } from "./gunzip.mjs";
import { parsePack } from "../tools/pack-format.mjs";
import { saveId } from "../viewer/genmap-save.mjs";

const TRANSPARENT_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const ASSET_DIRS = /^(ui_gfx|items_gfx|buildings_gfx|props_gfx)\//; // the same whitelist as the server's /gen/asset

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" } });

async function fetchPack(url, expectedBytes, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`game data: HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get("Content-Length")) || expectedBytes;
  const reader = res.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    onProgress?.(Math.min(1, got / total));
  }
  const out = new Uint8Array(got); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

// the browser features the generator needs; an Error naming the missing ones (the page shows its message)
export function checkBrowserSupport(g = globalThis) {
  const missing = [];
  if (typeof g.Worker !== "function") missing.push("Web Workers");
  if (typeof g.DecompressionStream !== "function") missing.push("DecompressionStream (gzip)");
  if (typeof g.WebAssembly !== "object") missing.push("WebAssembly");
  if (typeof g.MessageChannel !== "function") missing.push("MessageChannel");
  if (missing.length) throw new Error(`this browser lacks ${missing.join(", ")} — use a current Chrome, Edge, Firefox or Safari`);
}

// opts: { siteUrl (default: the folder of this script), onLoad({ stage: "download" | "unpack" | "ready", frac? }) }
export async function createBrowserGenerator({ siteUrl = new URL(/* @vite-ignore */ "./", import.meta.url), onLoad = () => {} } = {}) {
  checkBrowserSupport();
  const root = new URL(siteUrl);
  const manifest = await (await fetch(new URL("game-data/manifest.json", root))).json();
  const packGz = await fetchPack(new URL("game-data/noita-data.pack", root), manifest.packBytes, (frac) => onLoad({ stage: "download", frac }));
  onLoad({ stage: "unpack" });
  const parsed = parsePack(await gunzip(packGz)); // the page keeps its own parse: icons / sprites are served from it
  onLoad({ stage: "ready" });

  const workerUrl = new URL("generator-worker.js", root);
  let epoch = 0;

  // ---------------------------------------------------------------------------------------------- workers
  function startWorker(onMessage) {
    const worker = new Worker(workerUrl, { type: "module" });
    worker.onmessage = ({ data }) => onMessage(data);
    worker.onerror = (e) => onMessage({ t: "error", message: `worker crashed: ${e.message ?? e}` });
    worker.postMessage({ t: "init", packGz: packGz.slice(0) }); // a copy: the page keeps the original for the next worker
    return worker;
  }

  const specKey = (s) => `${s.seed}/${s.ng}/${s.pw}/${s.mode ?? ""}`;
  const specOf = (seed, params) => ({ seed: Number(seed) >>> 0, ng: Number(params.get("ng") ?? 0) || 0, pw: Number(params.get("pw") ?? 0) || 0, mode: params.get("mode") && params.get("mode") !== "normal" ? params.get("mode") : null });

  // ---------------------------------------------------------------------------------------------- the world (tiles, zones, spell meta)
  class World {
    constructor(spec) {
      this.spec = spec; this.key = specKey(spec);
      this.state = { ready: false, done: 0, total: 0, errors: 0, failed: null, startedAt: Date.now() };
      this.pending = new Map(); this.nextId = 1; this.closed = false;
      this.reportJobs = new Map(); // unlocks -> { onProgress, resolve, reject }: the spawn reports this world is deriving
      this.ready = new Promise((res, rej) => { this.resolveReady = res; this.rejectReady = rej; });
      this.ready.catch(() => {}); // a failure is reported through state.failed and the rejected tile promises
      this.worker = startWorker((m) => this.onMessage(m));
      this.worker.postMessage({ t: "world", ...spec });
    }
    onMessage(m) {
      if (this.closed) return;
      if (m.t === "progress") { this.state.done = m.done; this.state.total = m.total; }
      else if (m.t === "ready") { Object.assign(this.state, { ready: true, done: m.total, total: m.total, errors: m.errors, ms: m.ms }); this.resolveReady(); }
      else if (m.t === "tile") this.settle(m.id, (p) => p.resolve(new Uint8ClampedArray(m.rgba)));
      else if (m.t === "tileError") this.settle(m.id, (p) => p.reject(new Error(m.message)));
      else if (m.t === "zones" || m.t === "spellmeta") this.settle(m.t, (p) => p.resolve(m));
      else if (m.t === "spawnProgress") this.reportJobs.get(m.unlocks)?.onProgress(m);
      else if (m.t === "spawns") this.settleReport(m.unlocks, (j) => j.resolve(m.report));
      else if (m.t === "error") {
        if (m.unlocks != null) this.settleReport(m.unlocks, (j) => j.reject(new Error(m.message))); // a failed report: the world is fine
        else if (m.id != null && this.pending.has(m.id)) this.settle(m.id, (p) => p.reject(new Error(m.message)));
        else { this.state.failed = m.message; this.rejectReady(new Error(m.message)); console.error("[generator]", m.message); }
      }
    }
    settle(id, fn) { const p = this.pending.get(id); if (p) { this.pending.delete(id); fn(p); } }
    settleReport(unlocks, fn) { const j = this.reportJobs.get(unlocks); if (j) { this.reportJobs.delete(unlocks); fn(j); } }
    // the spawn report of this world (the worker derives it from the world it holds); rejects if the world is closed / fails first.
    // `unlocks` = the report's identity ("all" | "none" | "save:<id of the flag set>"); `flags` = the save's flag names, for the last
    report(unlocks, onProgress, flags = null) {
      return this.ready.then(() => new Promise((resolve, reject) => {
        if (this.closed) return reject(new Error("world closed"));
        this.reportJobs.set(unlocks, { onProgress, resolve, reject });
        this.worker.postMessage({ t: "spawns", unlocks, ...(flags ? { flags } : {}) });
      }));
    }
    request(key, msg) { return new Promise((resolve, reject) => { this.pending.set(key, { resolve, reject }); this.worker.postMessage(msg); }); }
    tile(z, x, y) { const id = this.nextId++; return this.request(id, { t: "tile", id, z, x, y }); }
    zones() { return this.request("zones", { t: "zones" }); }
    spellMeta() { return this.request("spellmeta", { t: "spellmeta" }).then((m) => m.meta); }
    close() {
      this.closed = true; this.worker.terminate();
      const err = new Error("world closed");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      for (const j of this.reportJobs.values()) j.reject(err);
      this.reportJobs.clear();
      this.rejectReady(err); // a report still waiting for the map must not wait forever
    }
  }

  let world = null, worldWaiters = [];
  function worldFor(spec) {
    if (world && world.key === specKey(spec)) return world;
    world?.close();
    world = new World(spec);
    for (const resolve of worldWaiters.splice(0)) resolve(world);
    return world;
  }
  const anyWorld = () => (world ? Promise.resolve(world) : new Promise((resolve) => worldWaiters.push(resolve)));

  // The spells' names / icons / frame types. Seed-independent, but only a worker can build them (it holds the pack mounted as a file
  // system), so ask whichever world exists — and when that world is replaced before it answered, ask the next one. The page asks at boot,
  // a moment before it opens the world of ITS seed, and a seed switch can come any time: the request that died with its world used to
  // leave the viewer with no spell meta for good (every shop spell a placeholder glyph, every wand slot a grey box) on any seed but the
  // default. Answered once, then kept.
  let spellMetaPromise = null;
  function spellMeta() {
    return (spellMetaPromise ??= (async () => {
      for (;;) {
        const w = await anyWorld();
        try { return await w.spellMeta(); } catch (e) { if (!w.closed) throw e; } // closed under the request: the next world answers
      }
    })().catch((e) => { spellMetaPromise = null; throw e; }));
  }

  // ---------------------------------------------------------------------------------------------- the spawn report (the world worker's, once the map is built)
  const reports = new Map(); // key -> { state, promise, startedAt }; a finished report stays (plain JSON), an unfinished one dies with its world

  // "my save" in a browser: the visitor picks a save folder, the page hands the flag names here (setSaveFlags) and `?unlocks=save` builds the report
  // under them. The report's identity carries the flag set's id, so another save (or the same one after a change) is another report.
  let saveFlags = null, saveKey = null;
  const setSaveFlags = (list) => {
    saveFlags = list?.length ? [...new Set(list)].sort() : null;
    saveKey = saveFlags ? `save:${saveId(saveFlags)}` : null;
  };
  // the unlock set a request asks for: { id, flags } | null (= "my save" with no save loaded)
  function unlocksOf(params) {
    const asked = params.get("unlocks");
    if (asked === "none") return { id: "none", flags: null };
    if (asked === "save") return saveFlags ? { id: saveKey, flags: saveFlags } : null;
    return { id: "all", flags: null };
  }

  function reportFor(spec, unlocks, flags = null) {
    const key = `${specKey(spec)}/${unlocks}`;
    let r = reports.get(key);
    if (r) return r;
    r = { state: { state: "queued", stage: null, label: "waiting for the map", frac: 0, elapsed: 0 }, startedAt: Date.now() };
    const w = worldFor(spec);
    r.promise = w.report(unlocks, (m) => {
      r.state = { state: "building", stage: m.stage, label: m.label, frac: m.frac, elapsed: 0 };
    }, flags).then(
      (report) => { r.state = { state: "ready", stage: null, label: null, frac: 1, elapsed: 0 }; return report; },
      (e) => {
        // the world was closed (seed switch, clear) before the report existed: forget it, the next request starts over
        if (w.closed) { if (reports.get(key) === r) reports.delete(key); } else r.state = { state: "error", label: String(e?.message ?? e), frac: 0, elapsed: 0 };
        throw e;
      },
    );
    r.promise.catch(() => {});
    reports.set(key, r);
    return r;
  }
  const dropReports = () => reports.clear();

  // ---------------------------------------------------------------------------------------------- the viewer's HTTP surface
  const siteFetch = (rel, init) => fetch(new URL(rel, root), init);
  async function apiFetch(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const path = url.pathname.replace(/^.*?(\/(?:gen|fungal)\/)/, "$1"); // the site may live under a base path (/noita-livemap/)
    let m;
    try {
      if ((m = /^\/gen\/status\/(-?\d+)$/.exec(path))) {
        const w = worldFor(specOf(m[1], url.searchParams));
        return json({ ready: w.state.ready, done: w.state.done, total: w.state.total, errors: [], epoch, capture: false, saveFlags: saveFlags?.length ?? 0, failed: w.state.failed });
      }
      if ((m = /^\/gen\/zones\/(-?\d+)$/.exec(path))) {
        const z = await worldFor(specOf(m[1], url.searchParams)).zones();
        return json({ w: z.w, h: z.h, tags: z.tags });
      }
      if (path === "/gen/spellmeta") return json(await spellMeta());
      if ((m = /^\/gen\/spawns-status\/(-?\d+)$/.exec(path))) {
        const spec = specOf(m[1], url.searchParams), asked = unlocksOf(url.searchParams), r = asked && reports.get(`${specKey(spec)}/${asked.id}`);
        return json(r ? { ...r.state, elapsed: (Date.now() - r.startedAt) / 1000 } : { state: "none", stage: null, label: null, frac: 0, elapsed: 0 });
      }
      if ((m = /^\/gen\/spawns\/(-?\d+)$/.exec(path))) {
        const unlocks = unlocksOf(url.searchParams);
        if (!unlocks) return json({ error: "no save loaded: pick your save folder first" }, 409); // "my save" before any save was picked
        return json(await reportFor(specOf(m[1], url.searchParams), unlocks.id, unlocks.flags).promise);
      }
      if (/^\/gen\/clear(\/-?\d+)?$/.test(path)) { world?.close(); world = null; dropReports(); epoch++; return json({ cleared: true, seed: null, epoch, removed: 0, wasGenerating: false }); }
      if (path.startsWith("/fungal/")) return siteFetch(path.slice(1), init);
    } catch (e) { return json({ error: String(e?.message ?? e) }, 500); }
    return fetch(input, init);
  }

  // ---------------------------------------------------------------------------------------------- tiles
  // `img.src = "/gen/tile/<seed>/<z>/<x>/<y>.png?ng=&pw=&mode="` renders the tile in the worker and paints it into a canvas
  function makeTileImage() {
    const cv = document.createElement("canvas");
    Object.defineProperty(cv, "src", {
      configurable: true,
      get: () => "",
      set(src) {
        const url = new URL(src, location.href), m = /\/gen\/tile\/(-?\d+)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url.pathname);
        if (!m) { cv.onerror?.(new Event("error")); return; }
        const w = worldFor(specOf(m[1], url.searchParams));
        w.tile(Number(m[2]), Number(m[3]), Number(m[4])).then((rgba) => {
          if (w.closed) return;
          cv.width = 512; cv.height = 512;
          cv.getContext("2d").putImageData(new ImageData(rgba, 512, 512), 0, 0);
          cv.onload?.(new Event("load"));
        }, () => { if (!w.closed) cv.onerror?.(new Event("error")); });
      },
    });
    return cv;
  }

  let viewTimer = null, lastView = null;
  function setView(v) { // throttled: the worker only needs the latest camera
    lastView = v;
    if (viewTimer) return;
    viewTimer = setTimeout(() => { viewTimer = null; world?.worker.postMessage({ t: "view", x: lastView.x, y: lastView.y, z: Math.round(lastView.z) }); }, 120);
  }

  // ---------------------------------------------------------------------------------------------- icons / sprites from the pack
  const urls = new Map();
  function assetUrl(rel) {
    if (urls.has(rel)) return urls.get(rel);
    let path = `data/${rel}`, url = TRANSPARENT_PNG;
    if (ASSET_DIRS.test(rel) && !rel.includes("..")) {
      if (path.endsWith(".xml")) { // a sprite definition: the image it names
        const xml = parsed.files.get(path);
        const m = xml && /filename="data\/([^"]+\.png)"/.exec(new TextDecoder().decode(xml));
        path = m && ASSET_DIRS.test(m[1]) ? `data/${m[1]}` : null;
      }
      const bytes = path && parsed.files.get(path);
      if (bytes) url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    }
    urls.set(rel, url);
    return url;
  }

  return {
    fetch: apiFetch, makeTileImage, assetUrl, setView, setSaveFlags,
    info: { build: manifest.build, files: manifest.files, packBytes: manifest.packBytes },
    close() { world?.close(); dropReports(); },
  };
}
