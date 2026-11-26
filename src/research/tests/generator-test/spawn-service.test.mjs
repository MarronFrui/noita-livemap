// The genmap server's spawn-report service (src/generator/server/spawn-service.mjs): one build per (seed, ng, pw, flags,
// revision), then memory / disk; queue priorities; progress feed; clear; the worker-thread runner.
import { describe, test, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SpawnService, workerRunner, jobKey, flagsHash } from "../../../generator/server/spawn-service.mjs";

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "spawn-svc-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

const job = (seed, o = {}) => ({ seed, ng: 0, pw: 0, flags: new Set(o.flags ?? []), ...o });
// a controllable runner: each call parks until release(seed) and records the order
function manual() {
  const calls = [], waiters = new Map();
  const run = (j, onProgress) => {
    calls.push(j.seed);
    return new Promise((res, rej) => waiters.set(j.seed, { res: () => res({ seed: j.seed, count: 1, spawns: [] }), rej, onProgress }));
  };
  return { run, calls, release: (s) => waiters.get(s).res(), fail: (s) => waiters.get(s).rej(new Error("nope")), progress: (s, p) => waiters.get(s).onProgress(p) };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("job key", () => {
  test("distinguishes seed / ng / pw / flag set, ignores flag order", () => {
    const k = jobKey(job(5, { flags: ["a", "b"] }));
    expect(k).toBe(jobKey(job(5, { flags: ["b", "a"] })));
    expect(new Set([k, jobKey(job(6, { flags: ["a", "b"] })), jobKey(job(5, { ng: 1, flags: ["a", "b"] })), jobKey(job(5, { pw: -1, flags: ["a", "b"] })), jobKey(job(5, { flags: ["a"] })), jobKey(job(5))]).size).toBe(6);
    expect(flagsHash(new Set())).toBe(flagsHash([]));
  });
});

describe("SpawnService", () => {
  test("builds ONCE for concurrent asks, then serves memory; the report lands on disk", async () => {
    const m = manual();
    const svc = new SpawnService({ root, rev: "r1", run: m.run });
    const a = svc.get(job(1)), b = svc.get(job(1));
    await tick(); m.release(1);
    expect(await a).toBe(await b);
    expect(m.calls).toEqual([1]);
    await svc.get(job(1));
    expect(m.calls).toEqual([1]);
    expect(fs.existsSync(svc.file(jobKey(job(1))))).toBe(true);
  });

  test("a new service (a restart) serves the disk file with NO build; another revision rebuilds", async () => {
    const m = manual();
    const a = new SpawnService({ root, rev: "r1", run: m.run });
    const p = a.get(job(2)); await tick(); m.release(2); await p;
    const m2 = manual();
    const b = new SpawnService({ root, rev: "r1", run: m2.run });
    expect((await b.get(job(2))).seed).toBe(2);
    expect(m2.calls).toEqual([]);
    expect(b.state(job(2)).state).toBe("ready");
    const c = new SpawnService({ root, rev: "r2", run: m2.run });
    expect(c.state(job(2)).state).toBe("none");
    c.get(job(2)); await tick();
    expect(m2.calls).toEqual([2]);
    fs.mkdirSync(path.join(root, "data-pack"));
    expect(c.pruneOldRevisions()).toEqual(["r1"]); // the worker's data-pack/ is not a revision dir
  });

  test("one build at a time; a high ask jumps the low queue and promotes a queued low entry", async () => {
    const m = manual();
    const svc = new SpawnService({ root, rev: "r", run: m.run });
    svc.prewarm(job(1)); svc.prewarm(job(2)); svc.prewarm(job(3));
    await tick();
    expect(m.calls).toEqual([1]); // 1 is running, 2 and 3 wait
    const hi = svc.get(job(3)); // promoted: runs before 2
    expect(svc.state(job(2)).state).toBe("queued");
    m.release(1); await tick();
    expect(m.calls).toEqual([1, 3]);
    m.release(3); await hi; await tick();
    expect(m.calls).toEqual([1, 3, 2]);
    m.release(2);
  });

  test("progress feed: queued -> building (stage, frac, elapsed) -> ready", async () => {
    const m = manual();
    let t = 1000;
    const svc = new SpawnService({ root, rev: "r", run: m.run, now: () => t });
    expect(svc.state(job(4)).state).toBe("none");
    const p = svc.get(job(4)); svc.get(job(5)); // 5 is queued behind 4
    await tick();
    expect(svc.state(job(5)).state).toBe("queued");
    m.progress(4, { stage: "wang", frac: 0.5 }); t += 2500;
    expect(svc.state(job(4))).toMatchObject({ state: "building", stage: "wang", frac: 0.5, elapsed: 2.5 });
    m.release(4); await p;
    expect(svc.state(job(4))).toMatchObject({ state: "ready", frac: 1 });
    await tick(); m.release(5);
  });

  test("a failed build is not cached: the next ask builds again", async () => {
    const m = manual();
    const svc = new SpawnService({ root, rev: "r", run: m.run });
    const p = svc.get(job(6)); await tick(); m.fail(6);
    await expect(p).rejects.toThrow("nope");
    expect(svc.state(job(6)).state).toBe("none");
    svc.get(job(6)); await tick();
    expect(m.calls).toEqual([6, 6]);
  });

  test("clear(seed) drops memory + disk of that seed only; a build in flight at the clear is served but not cached", async () => {
    const m = manual();
    const svc = new SpawnService({ root, rev: "r", run: m.run });
    for (const s of [8, 9]) { const p = svc.get(job(s)); await tick(); m.release(s); await p; }
    const flying = svc.get(job(18)); await tick();
    svc.clear(8);
    expect(svc.state(job(8)).state).toBe("none");
    expect(svc.state(job(9)).state).toBe("ready");
    m.release(18);
    expect((await flying).seed).toBe(18);
    expect(fs.existsSync(svc.file(jobKey(job(18))))).toBe(false); // cleared mid-build: never cached
    expect(svc.state(job(18)).state).toBe("none");
    svc.clear();
    expect(svc.state(job(9)).state).toBe("none");
  });
});

describe("workerRunner (a real worker thread)", () => {
  const url = new URL("../helpers/fake-spawn-worker.mjs", import.meta.url);
  test("progress -> done; error -> rejection with the worker's message; a crash fails the job and the next one gets a fresh worker", async () => {
    const run = workerRunner({ dataDir: "d", cacheDir: "c", workerUrl: url });
    try {
      const seen = [];
      const rep = await run(job(21, { flags: ["x", "y"] }), (p) => seen.push(p));
      expect(rep).toEqual({ seed: 21, count: 2, spawns: [] });
      expect(seen).toEqual([{ stage: "lanes", frac: 0.1 }, { stage: "report", frac: 0.9 }]);
      await expect(run(job(7), () => {})).rejects.toThrow("boom");
      await expect(run(job(13), () => {})).rejects.toThrow(/exited \(3\)/);
      expect((await run(job(22), () => {})).seed).toBe(22);
    } finally { await run.close(); }
  });
});
