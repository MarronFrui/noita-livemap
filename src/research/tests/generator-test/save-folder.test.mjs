// The save folder as a live handle (src/generator/viewer/save-folder.mjs): one folder grant gives the unlock flags AND the live position,
// with no bridge program. A fake folder (the File System Access API's handles) and a fake clock drive it in node — no browser, no DOM.
// The real-browser behaviour of the same module (OPFS handles, IndexedDB) is exercised by the page's own e2e, not here.

import { describe, test, expect } from "vitest";
import {
  TELEMETRY_FILE,
  POLL_MS,
  canPickFolder,
  resolveSaveDirectory,
  flagPathsFromDirectory,
  hasReadPermission,
  readTelemetryText,
  openHandleStore,
  describeFile,
  createFileLink,
} from "../../../generator/viewer/save-folder.mjs";
import { STALE_MS, retryDelay, describe as describeBridge } from "../../../generator/viewer/live-link.mjs";
import { flagsFromPaths } from "../../../generator/viewer/genmap-save.mjs";

// a DOMException-alike: the handles reject with errors that carry the API's `name`
const domError = (name, message = name) => Object.assign(new Error(message), { name });

// A fake directory handle over a tree: a string leaf is a file's text, an Error leaf makes reading that file throw, an object is a folder.
function folder(name, tree = {}, opts = {}) {
  const reads = []; // names of the files whose content was read
  const dir = {
    kind: "directory",
    name,
    tree,
    reads,
    failWith: null, // every operation throws this while set (the folder vanished / access was revoked)
    permission: opts.permission ?? "granted",
    async queryPermission() { return dir.permission; },
    async requestPermission() { dir.permission = opts.grantOnRequest === false ? "denied" : "granted"; return dir.permission; },
    async getDirectoryHandle(n) {
      if (dir.failWith) throw dir.failWith;
      const sub = tree[n];
      if (sub === undefined) throw domError("NotFoundError");
      if (typeof sub === "string" || sub instanceof Error) throw domError("TypeMismatchError");
      return sub.kind === "directory" ? sub : folder(n, sub);
    },
    async getFileHandle(n) {
      if (dir.failWith) throw dir.failWith;
      const leaf = tree[n];
      if (leaf === undefined) throw domError("NotFoundError");
      if (typeof leaf !== "string" && !(leaf instanceof Error)) throw domError("TypeMismatchError");
      return {
        kind: "file",
        name: n,
        async getFile() {
          const now = tree[n];
          if (now instanceof Error) throw now;
          return { async text() { reads.push(n); return now; } };
        },
      };
    },
    async *entries() {
      if (dir.failWith) throw dir.failWith;
      for (const [n, v] of Object.entries(tree)) yield [n, { kind: typeof v === "string" || v instanceof Error ? "file" : "directory", name: n }];
    },
  };
  return dir;
}

const T1 = '{"seed":78633191,"x":-2869,"y":-7892,"biome":"coalmine","ts":100}';
const T2 = '{"seed":78633191,"x":-2800,"y":-7892,"biome":"coalmine","ts":101}';
const T3 = '{"seed":78633191,"x":-2700,"y":-7800,"biome":"excavationsite","ts":102}';

describe("finding the save folder in a pick", () => {
  const flags = { card_a: "", card_b: "", orb_c: "" };

  test("a pick holding `persistent` is the save; a pick of the Noita folder above the saves resolves to its save00", async () => {
    const save00 = folder("save00", { persistent: { flags }, [TELEMETRY_FILE]: T1 });
    expect(await resolveSaveDirectory(save00)).toBe(save00);
    const noita = folder("Nolla_Games_Noita", { save00, save01: { persistent: { flags: { other: "" } } } });
    expect(await resolveSaveDirectory(noita)).toBe(save00);
    const elsewhere = folder("Documents", { notes: "x" });
    expect(await resolveSaveDirectory(elsewhere)).toBe(elsewhere); // nothing to resolve: the pick stays (the caller finds no flags / no file)
  });

  test("the unlock flags: only file NAMES under persistent/flags, at any level of pick, fed straight to flagsFromPaths", async () => {
    const save00 = folder("save00", { persistent: { flags: { ...flags, subdir: {} } }, [TELEMETRY_FILE]: T1 });
    const paths = await flagPathsFromDirectory(save00);
    expect(paths.sort()).toEqual(["save00/persistent/flags/card_a", "save00/persistent/flags/card_b", "save00/persistent/flags/orb_c"]);
    expect(save00.reads).toEqual([]); // no file was opened — a flag file is empty, its name is the data
    expect(flagsFromPaths(paths)).toEqual({ flags: ["card_a", "card_b", "orb_c"], folder: "save00", others: 0 });

    const persistentPick = folder("persistent", { flags });
    expect(flagsFromPaths(await flagPathsFromDirectory(persistentPick)).flags).toEqual(["card_a", "card_b", "orb_c"]);
    const flagsPick = folder("flags", flags);
    expect(flagsFromPaths(await flagPathsFromDirectory(flagsPick)).flags).toEqual(["card_a", "card_b", "orb_c"]);
    expect(await flagPathsFromDirectory(folder("save00", { [TELEMETRY_FILE]: T1 }))).toEqual([]); // a save with no unlock flags yet
  });

  test("canPickFolder tells a Chromium window from a Firefox / Safari one", () => {
    expect(canPickFolder({ showDirectoryPicker() {} })).toBe(true);
    expect(canPickFolder({})).toBe(false);
    expect(canPickFolder(undefined)).toBe(false);
  });
});

describe("permission and reading", () => {
  test("hasReadPermission: granted; a remembered handle asks only on a click (request); a denial and any error are 'no'", async () => {
    expect(await hasReadPermission(folder("s", {}, { permission: "granted" }))).toBe(true);
    const prompt = folder("s", {}, { permission: "prompt" });
    expect(await hasReadPermission(prompt)).toBe(false); // no click: never asks
    expect(prompt.permission).toBe("prompt");
    expect(await hasReadPermission(prompt, { request: true })).toBe(true); // the button's click
    expect(await hasReadPermission(folder("s", {}, { permission: "prompt", grantOnRequest: false }), { request: true })).toBe(false);
    expect(await hasReadPermission({ queryPermission: async () => { throw domError("InvalidStateError"); } })).toBe(false);
    expect(await hasReadPermission({})).toBe(true); // no permission API: a handle this session's picker gave
    expect(await hasReadPermission(null)).toBe(false);
  });

  test("readTelemetryText: the text; missing (Noita not started); busy (the game has it open); a lost folder throws", async () => {
    expect(await readTelemetryText(folder("s", { [TELEMETRY_FILE]: T1 }))).toEqual({ kind: "text", text: T1 });
    expect(await readTelemetryText(folder("s", {}))).toEqual({ kind: "missing" });
    expect(await readTelemetryText(folder("s", { [TELEMETRY_FILE]: domError("NotReadableError") }))).toEqual({ kind: "busy" });
    const gone = folder("s", { [TELEMETRY_FILE]: T1 });
    gone.failWith = domError("NotAllowedError");
    await expect(readTelemetryText(gone)).rejects.toThrow();
  });

  test("describeFile: a line for every state, none of them about a bridge; the retry line says a click re-allows", () => {
    const states = ["off", "connecting", "waiting", "live", "stale", "retrying"];
    const lines = states.map((state) => describeFile({ state, attempt: 1, now: 7000, lastAt: 1000, retryAt: 9000 }));
    for (const l of lines) { expect(l.text).toBeTruthy(); expect(l.text).not.toMatch(/bridge/i); }
    expect(lines.map((l) => l.tone)).toEqual(["muted", "warn", "warn", "ok", "warn", "error"]);
    expect(lines[4].text).toContain("6s"); // stale: 7000 − 1000 ms
    expect(lines[5].text).toMatch(/click/);
    expect(lines[5].text).toContain("2s"); // retryAt − now
    expect(describeBridge({ state: "retrying", attempt: 0, now: 0, retryAt: 1000 }).text).toMatch(/bridge/i); // the bridge's own wording is unchanged
  });
});

describe("the remembered handle (IndexedDB), with a fake database", () => {
  function fakeIndexedDB() {
    const data = new Map();
    return {
      data,
      open() {
        const req = {};
        queueMicrotask(() => {
          const done = (result) => { const r = { result }; queueMicrotask(() => tx.oncomplete?.()); return r; };
          const tx = {
            objectStore: () => ({
              get: (k) => done(data.get(k)),
              put: (v, k) => { data.set(k, v); return done(undefined); },
              delete: (k) => { data.delete(k); return done(undefined); },
            }),
          };
          req.result = { createObjectStore() {}, close() {}, transaction: () => tx };
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    };
  }

  test("save → load → clear round-trips a handle", async () => {
    const store = openHandleStore({ indexedDB: fakeIndexedDB() });
    expect(await store.load()).toBeNull();
    const handle = folder("save00");
    expect(await store.save(handle)).toBe(true);
    expect(await store.load()).toBe(handle);
    expect(await store.clear()).toBe(true);
    expect(await store.load()).toBeNull();
  });

  test("a browser without IndexedDB (a private window) answers null / false and never throws", async () => {
    const store = openHandleStore({ indexedDB: null });
    expect(await store.load()).toBeNull();
    expect(await store.save(folder("save00"))).toBe(false);
    expect(await store.clear()).toBe(false);
  });
});

// ── the polling link ──
// a clock whose timers fire in order, draining the pending promises (the folder reads) after each one
function harness(dir, { getFolder } = {}) {
  let t = 0;
  let nextId = 1;
  const timers = new Map();
  const add = (fn, ms, every) => { const id = nextId++; timers.set(id, { fn, at: t + ms, every }); return id; };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  async function advance(ms) {
    const end = t + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, x] = due;
      t = x.at;
      if (x.every) x.at += x.every; else timers.delete(id);
      x.fn();
      await settle();
    }
    t = end;
    await settle();
  }
  const states = [];
  const telemetry = [];
  let folderCalls = 0;
  const link = createFileLink({
    getFolder: getFolder ?? (async () => { folderCalls++; return dir; }),
    setTimeoutFn: (fn, ms) => add(fn, ms, 0),
    clearTimeoutFn: (id) => timers.delete(id),
    setIntervalFn: (fn, ms) => add(fn, ms, ms),
    clearIntervalFn: (id) => timers.delete(id),
    now: () => t,
    onChange: (m, prev) => {
      if (m.state !== prev.state) states.push(m.state);
      if (m.telemetry && m.telemetry !== prev.telemetry) telemetry.push(m.telemetry);
    },
  });
  return { link, timers, advance, settle, states, telemetry, folderCalls: () => folderCalls };
}

describe("createFileLink — following the telemetry file of a save folder", () => {
  test("opens the folder, waits while Noita has not written, goes live on the first telemetry, stale when the file stops changing, live again on a new write", async () => {
    const dir = folder("save00", {});
    const h = harness(dir);
    h.link.start();
    expect(h.link.model.state).toBe("connecting");
    await h.settle();
    expect(h.link.model.state).toBe("waiting"); // the folder is readable, the game has not written yet

    dir.tree[TELEMETRY_FILE] = T1;
    await h.advance(POLL_MS);
    expect(h.link.model.state).toBe("live");
    expect(h.link.model.telemetry).toMatchObject({ seed: 78633191, x: -2869, y: -7892, biome: "coalmine" });

    await h.advance(STALE_MS + 1000); // the same text, poll after poll: the game stopped writing (paused / closed); the 1 s clock tick notices
    expect(h.link.model.state).toBe("stale");
    expect(h.link.model.telemetry.x).toBe(-2869); // the marker stays where it was

    dir.tree[TELEMETRY_FILE] = T2;
    await h.advance(POLL_MS);
    expect(h.link.model.state).toBe("live");
    expect(h.link.model.telemetry.x).toBe(-2800);
    expect(h.states).toEqual(["connecting", "waiting", "live", "stale", "live"]);
    h.link.stop();
  });

  test("a file already there is the last known position, shown at once; an unchanged file is not new telemetry", async () => {
    const dir = folder("save00", { [TELEMETRY_FILE]: T1 });
    const h = harness(dir);
    h.link.start();
    await h.settle();
    expect(h.link.model.state).toBe("live");
    expect(h.telemetry).toHaveLength(1);
    await h.advance(POLL_MS * 4); // four more polls of the same text
    expect(h.telemetry).toHaveLength(1);
    dir.tree[TELEMETRY_FILE] = T3;
    await h.advance(POLL_MS);
    expect(h.telemetry.map((t) => t.biome)).toEqual(["coalmine", "excavationsite"]);
    h.link.stop();
  });

  test("a half-written file and a file the game has open are skipped, not errors; the next whole write goes through", async () => {
    const dir = folder("save00", { [TELEMETRY_FILE]: T1 });
    const h = harness(dir);
    h.link.start();
    await h.settle();
    dir.tree[TELEMETRY_FILE] = '{"seed":78633191,"x":-27'; // truncated: the mod rewrites the file ~10×/s
    await h.advance(POLL_MS);
    dir.tree[TELEMETRY_FILE] = domError("NotReadableError"); // locked mid-write
    await h.advance(POLL_MS);
    expect(h.link.model.state).toBe("live");
    expect(h.telemetry).toHaveLength(1);
    expect(h.link.model.telemetry.x).toBe(-2869);
    dir.tree[TELEMETRY_FILE] = T2;
    await h.advance(POLL_MS);
    expect(h.telemetry.map((t) => t.x)).toEqual([-2869, -2800]);
    h.link.stop();
  });

  test("access lost mid-run → retrying with the marker kept; after the backoff it reopens the folder and carries on", async () => {
    const dir = folder("save00", { [TELEMETRY_FILE]: T1 });
    const h = harness(dir);
    h.link.start();
    await h.settle();
    dir.failWith = domError("NotAllowedError"); // permission revoked / folder moved
    await h.advance(POLL_MS);
    expect(h.link.model.state).toBe("retrying");
    expect(h.link.model.telemetry.x).toBe(-2869);
    expect(h.folderCalls()).toBe(1);

    // the retry is due retryDelay(0) after the failed poll (t = POLL_MS)
    await h.advance(retryDelay(0) - 1);
    expect(h.link.model.state).toBe("retrying"); // not yet
    expect(h.folderCalls()).toBe(1);
    await h.advance(1);
    await h.settle();
    expect(h.folderCalls()).toBe(2); // asked for the folder again
    expect(h.link.model.state).toBe("retrying"); // …and it is still gone: a failed attempt (the ladder counts it)
    expect(h.link.model.attempt).toBe(1);

    dir.failWith = null;
    dir.tree[TELEMETRY_FILE] = T2;
    await h.advance(retryDelay(1));
    await h.settle();
    expect(h.link.model.state).toBe("live");
    expect(h.link.model.telemetry.x).toBe(-2800);
    h.link.stop();
  });

  test("no permission yet (a handle from an earlier visit) → retrying, never a silent prompt; once granted the next attempt opens", async () => {
    const dir = folder("save00", { [TELEMETRY_FILE]: T1 }, { permission: "prompt" });
    const h = harness(dir);
    h.link.start();
    await h.settle();
    expect(h.link.model.state).toBe("retrying");
    expect(dir.permission).toBe("prompt"); // the link only queries; asking needs a click
    dir.permission = "granted"; // the visitor clicked the button
    await h.advance(retryDelay(0));
    await h.settle();
    expect(h.link.model.state).toBe("live");
    h.link.stop();
  });

  test("no folder at all (nothing picked yet) is a failed attempt, not a crash", async () => {
    const h = harness(null, { getFolder: async () => null });
    h.link.start();
    await h.settle();
    expect(h.link.model.state).toBe("retrying");
    h.link.stop();
  });

  test("stop() leaves no timer, and a folder that answers after the stop is ignored", async () => {
    const dir = folder("save00", { [TELEMETRY_FILE]: T1 });
    let release;
    const slow = new Promise((resolve) => { release = () => resolve(dir); });
    const h = harness(dir, { getFolder: () => slow });
    h.link.start();
    h.link.stop(); // while getFolder is still pending
    release();
    await h.settle();
    expect(h.link.model.state).toBe("off");
    expect(h.timers.size).toBe(0);

    const h2 = harness(dir);
    h2.link.start();
    await h2.settle();
    expect(h2.link.model.state).toBe("live");
    h2.link.stop();
    expect(h2.link.model.state).toBe("off");
    expect(h2.timers.size).toBe(0);
    await h2.advance(60_000);
    expect(h2.telemetry).toHaveLength(1); // nothing polls after the stop
  });
});
