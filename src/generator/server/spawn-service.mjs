// The spawn-report service of the genmap server: every report is built ONCE per (seed, ng, pw, unlock flags,
// source revision) and then served from memory or disk.
//   get(job)      -> Promise<report>  memory -> disk (.cache/generator/spawn-cache/<rev>/) -> build (priority "high")
//   prewarm(job)  -> start a build in the background (priority "low"; a later get() promotes it) — no-op if cached
//   state(job)    -> { state: "ready" | "building" | "queued" | "none", stage, frac, elapsed }  (the viewer's progress feed)
// Builds run one at a time (a CPU-bound job; the high queue goes first) through `run(job, onProgress)` — in the server
// a dedicated worker thread (workerRunner), in tests a fake. job = { seed, ng, pw, gameMode?, flags: Set<string> }.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Worker } from "node:worker_threads";

export const flagsHash = (flags) => crypto.createHash("sha1").update([...flags].sort().join("|")).digest("hex").slice(0, 10);
export const jobKey = (j) => `${j.seed}_ng${j.ng ?? 0}${j.gameMode ? `_${j.gameMode}` : ""}_pw${j.pw ?? 0}_${flagsHash(j.flags)}`;

const MEM_REPORTS = 16;

export class SpawnService {
  constructor({ root, rev, run, log = () => {}, now = () => Date.now() }) {
    Object.assign(this, { root, rev, run, log, now });
    this.entries = new Map(); // key -> { job, promise, report, status: "queued" | "building" | "ready", priority, stage, frac, t0, resolve, reject }
    this.queue = []; // entries waiting for the runner
    this.running = null;
    this.epoch = 0; // bumped by clear(): a build started before it is served to its waiters but never cached
    this.stats = { mem: 0, disk: 0, built: 0, promoted: 0 };
  }
  file(key) { return path.join(this.root, this.rev, `${key}.json`); }

  readDisk(key) {
    try { return JSON.parse(fs.readFileSync(this.file(key), "utf8")); } catch { return null; }
  }
  writeDisk(key, report) {
    try {
      const f = this.file(key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(report));
      fs.renameSync(tmp, f);
    } catch (e) { this.log(`[spawns] cache write failed: ${e.message}`); }
  }

  #touch(key, e) { this.entries.delete(key); this.entries.set(key, e); } // LRU: most recent last
  #evict() {
    for (const [k, e] of this.entries) {
      if (this.entries.size <= MEM_REPORTS) break;
      if (e.status === "ready") this.entries.delete(k);
    }
  }

  // an entry (maybe pending) for the job; `priority` "high" | "low"
  #entry(job, priority) {
    const key = jobKey(job);
    let e = this.entries.get(key);
    if (e) {
      this.#touch(key, e);
      if (e.status === "queued" && priority === "high" && e.priority !== "high") { e.priority = "high"; this.stats.promoted++; }
      if (e.status === "ready") this.stats.mem++;
      return e;
    }
    e = { key, job, status: "queued", priority, stage: null, frac: 0, t0: null, epoch: this.epoch };
    const cached = this.readDisk(key);
    if (cached) {
      e.status = "ready"; e.report = cached; e.promise = Promise.resolve(cached); this.stats.disk++;
      this.entries.set(key, e);
      this.#evict();
      return e;
    }
    e.promise = new Promise((res, rej) => { e.resolve = res; e.reject = rej; });
    e.promise.catch(() => {});
    this.entries.set(key, e);
    this.queue.push(e);
    this.#pump();
    return e;
  }

  get(job) { return this.#entry(job, "high").promise; }
  prewarm(job) { this.#entry(job, "low"); }

  // the job's state without starting anything (a disk-cached report counts as ready)
  state(job) {
    const key = jobKey(job);
    const e = this.entries.get(key);
    if (e) return { state: e.status === "ready" ? "ready" : e.status, stage: e.stage, frac: e.status === "ready" ? 1 : e.frac, elapsed: e.t0 ? (this.now() - e.t0) / 1000 : 0, priority: e.priority };
    if (fs.existsSync(this.file(key))) return { state: "ready", stage: "done", frac: 1, elapsed: 0 };
    return { state: "none", stage: null, frac: 0, elapsed: 0 };
  }

  #pump() {
    if (this.running) return;
    const i = this.queue.findIndex((e) => e.priority === "high");
    const e = this.queue.splice(i >= 0 ? i : 0, 1)[0];
    if (!e) return;
    this.running = e;
    e.status = "building"; e.t0 = this.now();
    Promise.resolve()
      .then(() => this.run(e.job, (p) => { e.stage = p.stage; e.frac = p.frac; }))
      .then((report) => {
        e.report = report; e.status = "ready"; e.stage = "done"; e.frac = 1; this.stats.built++;
        if (e.epoch === this.epoch) this.writeDisk(e.key, report);
        else if (this.entries.get(e.key) === e) this.entries.delete(e.key);
        this.log(`[spawns] ${e.key}: ${report.count} spawns in ${((this.now() - e.t0) / 1000).toFixed(1)} s ${report.timings ? JSON.stringify(report.timings) : ""}`);
        e.resolve(report);
      }, (err) => {
        this.entries.delete(e.key);
        this.log(`[spawns] ${e.key} failed: ${String(err?.message ?? err).split("\n")[0]}`);
        e.reject(err);
      })
      .finally(() => { this.running = null; this.#evict(); this.#pump(); });
  }

  // forget one seed's reports (or all): the memory entries + the disk files (a build in flight finishes, then is dropped)
  clear(seed = null) {
    const hit = (k) => seed === null || k.startsWith(`${seed}_`);
    this.epoch++;
    for (const [k, e] of [...this.entries]) if (hit(k) && e.status === "ready") this.entries.delete(k);
    this.queue = this.queue.filter((e) => !hit(e.key) || (e.reject(new Error("cleared")), this.entries.delete(e.key), false));
    try {
      for (const f of fs.readdirSync(path.join(this.root, this.rev))) if (f.endsWith(".json") && hit(f)) fs.rmSync(path.join(this.root, this.rev, f), { force: true });
    } catch { /* no cache dir yet */ }
  }
  pruneOldRevisions() {
    let revs = [];
    try { revs = fs.readdirSync(this.root); } catch { return []; }
    const gone = revs.filter((r) => r !== this.rev && r !== "data-pack"); // data-pack/ = the worker's game-data pack, keyed by the data alone
    for (const r of gone) fs.rmSync(path.join(this.root, r), { recursive: true, force: true });
    return gone;
  }
}

// The production runner: ONE persistent worker thread (spawn-worker.mjs), replaced if it dies (its job fails).
// workerUrl: tests inject a fake worker script.
export function workerRunner({ dataDir, cacheDir, packFile = null, workerUrl = new URL("./spawn-worker.mjs", import.meta.url), log = () => {} }) {
  let worker = null, nextId = 1;
  const pending = new Map(); // id -> { resolve, reject, onProgress }
  const spawn = () => {
    const w = new Worker(workerUrl, { workerData: { dataDir, cacheDir, packFile } });
    w.on("message", (m) => {
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") p.onProgress({ stage: m.stage, frac: m.frac });
      else { pending.delete(m.id); if (m.type === "done") p.resolve(m.report); else p.reject(new Error(m.message)); }
    });
    const dead = (why) => {
      if (worker === w) worker = null;
      for (const [id, p] of pending) { pending.delete(id); p.reject(new Error(`spawn worker ${why}`)); }
    };
    w.on("error", (e) => { log(`[spawns] worker error: ${e?.message ?? e}`); dead("crashed"); });
    w.on("exit", (code) => dead(`exited (${code})`));
    return w;
  };
  const run = (job, onProgress) => {
    worker ??= spawn();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ id, job: { seed: job.seed, ng: job.ng ?? 0, pw: job.pw ?? 0, gameMode: job.gameMode ?? null, flags: [...job.flags] } });
    });
  };
  run.close = () => worker?.terminate();
  return run;
}
