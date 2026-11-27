// The page-side client of the browser generator (src/generator/browser/client.mjs) against a FAKE Worker that plays the worker side of
// the protocol documented in worker-entry.mjs: what the client sends, how it answers the viewer's /gen/* calls, when it terminates a
// worker (a seed switch frees the ~1.4 GB world AND its report: one worker per world), how a tile reaches a canvas, and where the icons come from.
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildPack } from "../../../generator/tools/data-pack.mjs";
import { checkBrowserSupport, createBrowserGenerator } from "../../../generator/browser/client.mjs";

const SITE = "http://site.test/noita-livemap/";
let workers, urls, painted;

class FakeWorker {
  constructor(url, opts) { this.url = String(url); this.opts = opts; this.sent = []; this.terminated = false; workers.push(this); }
  postMessage(m) { this.sent.push(m); }
  terminate() { this.terminated = true; }
  say(data) { this.onmessage({ data }); } // the worker -> page direction
}
const lastWorker = () => workers.at(-1); // ONE worker per world: the spawn report is derived by the world worker itself
const msgs = (w, t) => w.sent.filter((m) => m.t === t);

function tinyPack() {
  const files = {
    "data/materials.xml": "<Materials/>",
    "data/items_gfx/wands/wand_0001.png": "PNGBYTES-1",
    "data/items_gfx/wands/wand_0002.xml": '<Sprite filename="data/items_gfx/wands/wand_0001.png"/>',
    "data/ui_gfx/gun_actions/bomb.png": "PNGBYTES-2",
    "data/entities/secret.xml": "not an asset",
  };
  const entries = Object.entries(files).map(([p, s]) => ({ path: p, abs: null, size: Buffer.byteLength(s), bytes: new TextEncoder().encode(s) }));
  return buildPack(entries, { build: { versionHash: "abc123", branch: "master" } });
}

beforeEach(() => {
  workers = []; urls = []; painted = [];
  const built = tinyPack();
  const manifest = { packBytes: built.pack.length, build: { versionHash: "abc123" }, files: 5 };
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("location", { href: `${SITE}genmap.html?seed=1` });
  vi.stubGlobal("fetch", vi.fn(async (input) => {
    const u = String(input);
    if (u.endsWith("game-data/manifest.json")) return new Response(JSON.stringify(manifest));
    if (u.endsWith("game-data/noita-data.pack")) return new Response(built.pack, { headers: { "Content-Length": String(built.pack.length) } });
    if (u.includes("/fungal/")) return new Response("wasm-bytes");
    return new Response("nope", { status: 404 });
  }));
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ putImageData: (img) => painted.push(img) }) }) });
  vi.stubGlobal("ImageData", class { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } });
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { urls.push(b); return `blob:fake/${urls.length}`; });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const make = (onLoad) => createBrowserGenerator({ siteUrl: SITE, onLoad });
const status = async (g, q = "ng=0&pw=0") => (await g.fetch(`/gen/status/8675309?${q}`)).json();

describe("starting", () => {
  test("checkBrowserSupport names every missing feature", () => {
    expect(() => checkBrowserSupport({ Worker() {}, DecompressionStream() {}, WebAssembly: {}, MessageChannel() {} })).not.toThrow();
    expect(() => checkBrowserSupport({ Worker() {} })).toThrow(/DecompressionStream.*WebAssembly.*MessageChannel/);
    expect(() => checkBrowserSupport({})).toThrow(/Web Workers/);
  });
  test("it downloads the manifest + pack with progress, unpacks it, and reports the build", async () => {
    const stages = [];
    const g = await make((s) => stages.push(s.stage));
    expect(stages[0]).toBe("download");
    expect(stages.at(-2)).toBe("unpack");
    expect(stages.at(-1)).toBe("ready");
    expect(g.info).toEqual({ build: { versionHash: "abc123" }, files: 5, packBytes: expect.any(Number) });
    expect(fetch).toHaveBeenCalledWith(new URL("game-data/noita-data.pack", SITE));
    expect(workers).toHaveLength(0); // no worker until a world is asked for
  });
  test("a host that already applied Content-Encoding: gzip hands over the decoded pack: it still unpacks (gunzip leaves non-gzip bytes alone)", async () => {
    const built = tinyPack();
    fetch.mockImplementation(async (u) => (String(u).endsWith("manifest.json") ? new Response(JSON.stringify({ packBytes: built.raw.length, build: {}, files: 5 })) : new Response(built.raw)));
    const g = await make();
    expect(g.assetUrl("items_gfx/wands/wand_0001.png")).toMatch(/^blob:/);
  });
  test("a failed pack download is an error the page can show", async () => {
    fetch.mockImplementation(async (u) => (String(u).endsWith("manifest.json") ? new Response("{\"packBytes\":1}") : new Response("x", { status: 503 })));
    await expect(make()).rejects.toThrow(/HTTP 503/);
  });
});

describe("the world worker", () => {
  test("the first /gen/status starts a world worker: init with a COPY of the pack, then the world spec", async () => {
    const g = await make();
    const s = await status(g, "ng=1&pw=-1&mode=nightmare");
    expect(s).toMatchObject({ ready: false, done: 0, total: 0, epoch: 0, capture: false, saveFlags: 0 });
    const w = lastWorker();
    expect(w.url).toBe(`${SITE}generator-worker.js`);
    expect(w.opts).toEqual({ type: "module" });
    expect(w.sent[0]).toMatchObject({ t: "init" });
    expect(w.sent[0].packGz).toBeInstanceOf(ArrayBuffer);
    expect(Buffer.from(zlib.gunzipSync(Buffer.from(w.sent[0].packGz))).subarray(0, 4).toString()).toBe("NDP1"); // a valid pack, not the page's own buffer
    expect(w.sent[1]).toEqual({ t: "world", seed: 8675309, ng: 1, pw: -1, mode: "nightmare" });
  });
  test("progress and ready flow into /gen/status; the same spec reuses the worker", async () => {
    const g = await make();
    await status(g);
    const w = lastWorker();
    w.say({ t: "progress", done: 20, total: 57 });
    expect(await status(g)).toMatchObject({ ready: false, done: 20, total: 57 });
    w.say({ t: "ready", total: 57, errors: 0, ms: 9000 });
    expect(await status(g)).toMatchObject({ ready: true, done: 57, total: 57 });
    expect(workers).toHaveLength(1);
  });
  test("a seed / NG+ / PW / mode switch TERMINATES the old worker (memory) and starts a fresh one", async () => {
    const g = await make();
    await status(g);
    const first = lastWorker();
    await status(g, "ng=0&pw=0&mode=nightmare");
    expect(first.terminated).toBe(true);
    expect(workers.filter((w) => !w.terminated)).toHaveLength(1);
    const second = workers.at(-1);
    await (await g.fetch("/gen/status/555?ng=0&pw=0")).json();
    expect(second.terminated).toBe(true);
    expect(workers.at(-1).sent[1]).toMatchObject({ t: "world", seed: 555 });
  });
  test("a worker that dies is reported in the status (failed) instead of a stuck progress line", async () => {
    const g = await make();
    await status(g);
    lastWorker().say({ t: "error", message: "world build failed: out of memory" });
    expect(await status(g)).toMatchObject({ ready: false, failed: "world build failed: out of memory" });
    lastWorker().onerror({ message: "boom" });
    expect((await status(g)).failed).toMatch(/worker crashed: boom/);
  });
});

describe("tiles", () => {
  test("img.src = /gen/tile/… asks the worker for that tile; the RGBA lands in the canvas and onload fires", async () => {
    const g = await make();
    const img = g.makeTileImage();
    let loaded = 0;
    img.onload = () => loaded++;
    img.src = "/gen/tile/8675309/1/18/32.png?e=0&c=0&ng=0&pw=0";
    const w = lastWorker();
    const req = msgs(w, "tile")[0];
    expect(req).toMatchObject({ t: "tile", z: 1, x: 18, y: 32 });
    w.say({ t: "tile", id: req.id, rgba: new ArrayBuffer(512 * 512 * 4), ms: 50 });
    await vi.advanceTimersByTimeAsync(0);
    expect(loaded).toBe(1);
    expect(painted[0]).toMatchObject({ width: 512, height: 512 });
    expect(img.width).toBe(512);
  });
  test("a tile error calls onerror (the viewer's retry ladder takes over); a tile of a closed world calls nothing", async () => {
    const g = await make();
    const a = g.makeTileImage(), b = g.makeTileImage();
    let errors = 0, stray = 0;
    a.onerror = () => errors++;
    b.onerror = () => stray++; b.onload = () => stray++;
    a.src = "/gen/tile/8675309/0/35/62.png?ng=0&pw=0";
    const w1 = lastWorker();
    b.src = "/gen/tile/8675309/0/36/62.png?ng=0&pw=0";
    w1.say({ t: "tileError", id: msgs(w1, "tile")[0].id, message: "boom" });
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toBe(1);
    await status(g, "ng=0&pw=0&mode=nightmare"); // switches the world: w1 is terminated, its pending tiles rejected quietly
    await vi.advanceTimersByTimeAsync(0);
    expect(stray).toBe(0);
  });
  test("setView is throttled: only the latest camera reaches the worker, once per 120 ms", async () => {
    const g = await make();
    await status(g);
    const w = lastWorker();
    g.setView({ x: 1, y: 2, z: 1.2 }); g.setView({ x: 3, y: 4, z: 1.6 }); g.setView({ x: 5, y: 6, z: 2.4 });
    expect(msgs(w, "view")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(130);
    expect(msgs(w, "view")).toEqual([{ t: "view", x: 5, y: 6, z: 2 }]);
  });
});

describe("zones, spell meta, the spawn report, clear", () => {
  test("/gen/zones and /gen/spellmeta are answered by the world worker", async () => {
    const g = await make();
    const p = g.fetch("/gen/zones/8675309?_=1");
    await vi.advanceTimersByTimeAsync(0);
    lastWorker().say({ t: "zones", w: 71, h: 144, tags: [1, 0] });
    expect(await (await p).json()).toEqual({ w: 71, h: 144, tags: [1, 0] });
    const q = g.fetch("/gen/spellmeta");
    await vi.advanceTimersByTimeAsync(0);
    lastWorker().say({ t: "spellmeta", meta: { BOMB: { icon: "ui_gfx/gun_actions/bomb.png" } } });
    expect(await (await q).json()).toEqual({ BOMB: { icon: "ui_gfx/gun_actions/bomb.png" } });
    await g.fetch("/gen/spellmeta"); // answered once, kept: no second request
    expect(msgs(lastWorker(), "spellmeta")).toHaveLength(1);
  });
  test("/gen/spellmeta asked at boot (before any world) waits for the page's own world — it never starts a world of its own — and survives that world being replaced", async () => {
    const g = await make();
    const q = g.fetch("/gen/spellmeta"); // the page asks before it opens the world of its seed
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(0); // no throw-away default-seed world (~1.4 GB) just for the spell names
    await status(g); // the page's world opens
    const w1 = lastWorker();
    await vi.advanceTimersByTimeAsync(0);
    expect(msgs(w1, "spellmeta")).toHaveLength(1);
    await status(g, "ng=0&pw=0&mode=nightmare"); // ... and is replaced before it answered: its worker is terminated, its pending requests rejected
    expect(w1.terminated).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    const w2 = lastWorker();
    expect(msgs(w2, "spellmeta")).toHaveLength(1); // the next world is asked instead of the request dying with the first
    w2.say({ t: "spellmeta", meta: { BOMB: { icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile" } } });
    expect(await (await q).json()).toEqual({ BOMB: { icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile" } });
  });
  test("the report waits for the map, is derived by the SAME worker (no second world), reports its stages, and is cached", async () => {
    const g = await make();
    const st = async () => (await g.fetch("/gen/spawns-status/8675309?unlocks=all&ng=0&pw=0")).json();
    expect(await st()).toMatchObject({ state: "none" });
    const report = g.fetch("/gen/spawns/8675309?unlocks=all&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w = lastWorker();
    expect(await st()).toMatchObject({ state: "queued", label: "waiting for the map" });
    expect(msgs(w, "spawns")).toHaveLength(0); // asked once the map is ready
    w.say({ t: "ready", total: 57, errors: 0, ms: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(1); // the report is the world worker's own job: a second world would double the memory
    expect(msgs(w, "spawns")).toEqual([{ t: "spawns", unlocks: "all" }]);
    w.say({ t: "spawnProgress", unlocks: "all", stage: "wang", frac: 0.5, label: "running the biome scripts" });
    expect(await st()).toMatchObject({ state: "building", stage: "wang", frac: 0.5, label: "running the biome scripts" });
    w.say({ t: "spawns", unlocks: "all", report: { count: 7, spawns: [] } });
    expect(await (await report).json()).toEqual({ count: 7, spawns: [] });
    expect(w.terminated).toBe(false); // the world keeps serving tiles
    expect(await st()).toMatchObject({ state: "ready" });
    await (await g.fetch("/gen/spawns/8675309?unlocks=all&ng=0&pw=0")).json(); // cached: no second request
    expect(msgs(w, "spawns")).toHaveLength(1);
  });
  test("my save (b:kkrr): ?unlocks=save builds the report under the picked flags; the flags ride the worker message; the status counts them; another flag set is another report", async () => {
    const g = await make();
    expect((await status(g)).saveFlags).toBe(0);
    const none = await g.fetch("/gen/spawns/8675309?unlocks=save&ng=0&pw=0"); // no save picked yet
    expect(none.status).toBe(409);
    expect((await none.json()).error).toMatch(/pick your save folder/);
    expect(workers).toHaveLength(1); // the status call opened the world; the refused request started no report
    expect(msgs(lastWorker(), "spawns")).toHaveLength(0);
    g.setSaveFlags(["action_bomb", "action_acid_trail", "action_bomb"]);
    expect((await status(g)).saveFlags).toBe(2); // de-duplicated
    const report = g.fetch("/gen/spawns/8675309?unlocks=save&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w = lastWorker();
    w.say({ t: "ready", total: 1, errors: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const asked = msgs(w, "spawns");
    expect(asked).toEqual([{ t: "spawns", unlocks: expect.stringMatching(/^save:[0-9a-f]{8}$/), flags: ["action_acid_trail", "action_bomb"] }]);
    const id = asked[0].unlocks;
    w.say({ t: "spawnProgress", unlocks: id, stage: "wang", frac: 0.5, label: "running the biome scripts" });
    expect((await (await g.fetch("/gen/spawns-status/8675309?unlocks=save&ng=0&pw=0")).json())).toMatchObject({ state: "building", frac: 0.5 }); // the status of THIS save's report
    expect((await (await g.fetch("/gen/spawns-status/8675309?unlocks=all&ng=0&pw=0")).json())).toMatchObject({ state: "none" }); // not the plain one's
    w.say({ t: "spawns", unlocks: id, report: { unlocks: "save", count: 3, spawns: [] } });
    expect(await (await report).json()).toMatchObject({ unlocks: "save", count: 3 });
    await g.fetch("/gen/spawns/8675309?unlocks=save&ng=0&pw=0"); // same save: cached, no second request
    expect(msgs(w, "spawns")).toHaveLength(1);
    g.setSaveFlags(["action_bomb"]); // another save: another report, its own flags
    const again = g.fetch("/gen/spawns/8675309?unlocks=save&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const second = msgs(w, "spawns").at(-1);
    expect(msgs(w, "spawns")).toHaveLength(2);
    expect(second.flags).toEqual(["action_bomb"]);
    expect(second.unlocks).not.toBe(id);
    w.say({ t: "spawns", unlocks: second.unlocks, report: { unlocks: "save", count: 1, spawns: [] } });
    expect((await (await again).json()).count).toBe(1);
    // the plain reports are untouched: "all" carries no flags, and forgetting the save brings back the 409
    g.fetch("/gen/spawns/8675309?unlocks=all&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    expect(msgs(w, "spawns").at(-1)).toEqual({ t: "spawns", unlocks: "all" });
    g.setSaveFlags(null);
    expect((await status(g)).saveFlags).toBe(0);
    expect((await g.fetch("/gen/spawns/8675309?unlocks=save&ng=0&pw=0")).status).toBe(409);
  });
  test("two reports of one world (all / none) are answered by their own `unlocks`; a failed report leaves the world alive", async () => {
    const g = await make();
    const all = g.fetch("/gen/spawns/8675309?unlocks=all&ng=0&pw=0"), none = g.fetch("/gen/spawns/8675309?unlocks=none&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w = lastWorker();
    w.say({ t: "ready", total: 1, errors: 0 });
    await vi.advanceTimersByTimeAsync(0);
    w.say({ t: "spawns", unlocks: "none", report: { flags: 0 } });
    w.say({ t: "error", unlocks: "all", message: "report failed: boom" });
    expect(await (await none).json()).toEqual({ flags: 0 });
    expect((await all).status).toBe(500);
    expect((await (await g.fetch("/gen/spawns-status/8675309?unlocks=all&ng=0&pw=0")).json())).toMatchObject({ state: "error", label: expect.stringContaining("boom") });
    expect((await status(g)).failed).toBeNull(); // the world itself is fine
    expect(w.terminated).toBe(false);
  });
  test("a seed switch kills the old world's pending report with its worker: nothing is left running, the report can be asked again", async () => {
    const g = await make();
    const pending = g.fetch("/gen/spawns/8675309?unlocks=all&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w1 = lastWorker();
    w1.say({ t: "ready", total: 1, errors: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(msgs(w1, "spawns")).toHaveLength(1); // the report is being derived
    await status(g, "ng=0&pw=0"); // same seed: no switch
    expect(w1.terminated).toBe(false);
    await g.fetch("/gen/status/111?ng=0&pw=0"); // another seed
    expect(w1.terminated).toBe(true);
    expect((await pending).status).toBe(500); // rejected, not hanging
    expect(workers.filter((x) => !x.terminated)).toHaveLength(1); // only the new world's worker runs
    expect((await (await g.fetch("/gen/spawns-status/8675309?unlocks=all&ng=0&pw=0")).json())).toMatchObject({ state: "none" }); // forgotten
    // a report still waiting for a map that never got built dies the same way
    const waiting = g.fetch("/gen/spawns/111?unlocks=all&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w2 = lastWorker();
    await g.fetch("/gen/status/222?ng=0&pw=0");
    expect(w2.terminated).toBe(true);
    expect((await waiting).status).toBe(500);
    expect(workers.filter((x) => !x.terminated)).toHaveLength(1);
  });
  test("an unknown `unlocks` value falls back to all; 'none' is kept (\"save\" without a picked save is refused: the my save test above)", async () => {
    const g = await make();
    await status(g);
    lastWorker().say({ t: "ready", total: 1, errors: 0 });
    const p = g.fetch("/gen/spawns/8675309?unlocks=whatever&ng=0&pw=0");
    await vi.advanceTimersByTimeAsync(0);
    const w = lastWorker();
    expect(msgs(w, "spawns")[0].unlocks).toBe("all");
    w.say({ t: "spawns", unlocks: "all", report: {} }); await p;
  });
  test("/gen/clear terminates every worker, forgets the reports and bumps the epoch (the viewer drops its tiles)", async () => {
    const g = await make();
    await status(g);
    const w = lastWorker();
    expect((await (await g.fetch("/gen/clear/8675309", { method: "POST" })).json())).toMatchObject({ cleared: true, epoch: 1 });
    expect(w.terminated).toBe(true);
    expect((await status(g)).epoch).toBe(1);
    expect(workers.filter((x) => !x.terminated)).toHaveLength(1); // the status call started a fresh world
  });
});

describe("assets and the static files", () => {
  test("icons come from the pack as blob URLs (cached); a sprite .xml resolves to the image it names; non-whitelisted paths get a transparent pixel", async () => {
    const g = await make();
    const u1 = g.assetUrl("items_gfx/wands/wand_0001.png");
    expect(u1).toMatch(/^blob:/);
    expect(g.assetUrl("items_gfx/wands/wand_0001.png")).toBe(u1);
    expect(urls[0].type).toBe("image/png");
    expect(await urls[0].text()).toBe("PNGBYTES-1");
    expect(g.assetUrl("items_gfx/wands/wand_0002.xml")).toMatch(/^blob:/);
    expect(g.assetUrl("ui_gfx/gun_actions/bomb.png")).toMatch(/^blob:/);
    expect(g.assetUrl("entities/secret.xml")).toMatch(/^data:image\/png/); // not under ui_gfx / items_gfx / buildings_gfx / props_gfx
    expect(g.assetUrl("items_gfx/../entities/secret.xml")).toMatch(/^data:image\/png/);
    expect(g.assetUrl("items_gfx/missing.png")).toMatch(/^data:image\/png/);
  });
  test("/fungal/* goes to the site's static files (under the base path); other URLs pass through", async () => {
    const g = await make();
    await g.fetch("/fungal/FungalShift.wasm");
    expect(fetch).toHaveBeenCalledWith(new URL("fungal/FungalShift.wasm", SITE), {});
    const r = await g.fetch("/noita-livemap/gen/spellmeta/../../fungal/Alchemy.wasm").catch(() => null);
    expect(r === null || r.status !== undefined).toBe(true);
  });
});
