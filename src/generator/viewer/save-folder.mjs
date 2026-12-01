// save-folder — the player's Noita save folder (save00) as a LIVE handle of the browser's File System Access API (Chromium).
//
// One folder grant, two uses, no program to run and no port opened:
//   · the unlock flags  = the FILE NAMES in <save00>/persistent/flags      (genmap-save.mjs turns them into a save)
//   · the live position = <save00>/noita-live-map-telemetry.json, which the Noita mod (mods/noita-live-map) rewrites ~10×/s
// The page asks once (showDirectoryPicker, read-only), remembers the handle in IndexedDB, and polls the telemetry file. The grant is read-only
// and lives in the browser: nothing is uploaded, nothing listens. Browsers without the API (Firefox, Safari) keep the old paths: the
// <input webkitdirectory> snapshot for the unlocks, the telemetry bridge (bridge/) for the position.
//
// `createFileLink` is the polling driver. It reuses live-link.mjs's pure state machine (off → connecting → waiting → live → stale, and
// retrying), so the page treats it exactly like the bridge link: same states, same model, same `{ start, stop, model }`.
// src/research/tests/generator-test/save-folder.test.mjs drives it with a fake folder and a fake clock.

import { initialModel, transition, hasSocket, parseTelemetry } from "./live-link.mjs";

export const TELEMETRY_FILE = "noita-live-map-telemetry.json";
export const POLL_MS = 200; // the mod writes ~10×/s; 5 polls a second is plenty for a map marker

/** Does this browser have the folder picker? (Chromium: Chrome, Edge, Opera. Not Firefox / Safari; Brave ships it turned off.) */
export const canPickFolder = (w = globalThis) => typeof w?.showDirectoryPicker === "function";

/** The folder dialog, read-only (the page never writes to the save). `id` reopens it where the last pick was. Rejects with AbortError when cancelled. */
export const pickSaveFolder = (w = globalThis) => w.showDirectoryPicker({ id: "noita-save", mode: "read" });

// a child directory, or null when it does not exist (anything else is a real error)
async function child(dir, name) {
  try {
    return await dir.getDirectoryHandle(name);
  } catch (e) {
    if (e?.name === "NotFoundError" || e?.name === "TypeMismatchError") return null;
    throw e;
  }
}

/** The save folder a pick stands for: the pick itself when it holds `persistent`, else its `save00` (a pick of the Noita folder above the saves). */
export async function resolveSaveDirectory(dir) {
  if (await child(dir, "persistent")) return dir;
  return (await child(dir, "save00")) ?? dir;
}

/**
 * The unlock flags as the relative file paths genmap-save.flagsFromPaths takes — only the NAMES are listed, no file is read.
 * Any level of pick works: save00 (…/persistent/flags), persistent, or flags itself.
 * @returns {Promise<string[]>}
 */
export async function flagPathsFromDirectory(dir) {
  const persistent = await child(dir, "persistent");
  let flags;
  let prefix;
  if (persistent) { flags = await child(persistent, "flags"); prefix = `${dir.name}/persistent/flags`; }
  else if (dir.name === "flags") { flags = dir; prefix = "flags"; }
  else { flags = await child(dir, "flags"); prefix = "persistent/flags"; }
  if (!flags) return [];
  const paths = [];
  for await (const [name, handle] of flags.entries()) if (handle.kind === "file") paths.push(`${prefix}/${name}`);
  return paths;
}

/**
 * May the page read this handle now? `request` asks the user when needed — that needs a user gesture (a click), so only the button passes it.
 * A handle remembered from an earlier visit usually answers "prompt" until the visitor clicks.
 */
export async function hasReadPermission(handle, { request = false } = {}) {
  if (!handle) return false;
  if (typeof handle.queryPermission !== "function") return true; // an implementation without the permission API: the handle is from this session's picker
  const opts = { mode: "read" };
  try {
    if ((await handle.queryPermission(opts)) === "granted") return true;
    return request && typeof handle.requestPermission === "function" ? (await handle.requestPermission(opts)) === "granted" : false;
  } catch {
    return false;
  }
}

/**
 * One look at the telemetry file: { kind: "text", text } | { kind: "missing" } (Noita not started yet / mod off) | { kind: "busy" } (the game
 * has the file open mid-write — try again next poll). Anything else (permission lost, folder gone) throws.
 */
export async function readTelemetryText(dir) {
  let handle;
  try {
    handle = await dir.getFileHandle(TELEMETRY_FILE);
  } catch (e) {
    if (e?.name === "NotFoundError") return { kind: "missing" };
    throw e;
  }
  try {
    const file = await handle.getFile(); // a snapshot of the file as it is now
    return { kind: "text", text: await file.text() };
  } catch (e) {
    if (e?.name === "NotReadableError") return { kind: "busy" };
    if (e?.name === "NotFoundError") return { kind: "missing" };
    throw e;
  }
}

// ---- the remembered handle (IndexedDB can store a directory handle; localStorage cannot) ---------------------------------------
const DB_NAME = "noita-livemap";
const DB_STORE = "handles";
const DB_KEY = "save-folder";

/** @returns {{ load: () => Promise<any>, save: (handle: any) => Promise<boolean>, clear: () => Promise<boolean> }} every call answers (null / false) instead of throwing — private windows have no IndexedDB */
export function openHandleStore({ indexedDB = globalThis.indexedDB } = {}) {
  const open = () =>
    new Promise((resolve, reject) => {
      if (!indexedDB) { reject(new Error("no indexedDB")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  async function run(mode, fn) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, mode);
        const req = fn(tx.objectStore(DB_STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  return {
    load: () => run("readonly", (s) => s.get(DB_KEY)).then((v) => v ?? null, () => null),
    save: (handle) => run("readwrite", (s) => s.put(handle, DB_KEY)).then(() => true, () => false),
    clear: () => run("readwrite", (s) => s.delete(DB_KEY)).then(() => true, () => false),
  };
}

// ---- the polling link -------------------------------------------------------------------------------------------------------------

/** The user-facing line for a link state (the bridge link's twin, live-link.describe). tone: ok | warn | error | muted. */
export function describeFile(m) {
  const secs = (ms) => Math.max(0, Math.ceil(ms / 1000));
  switch (m.state) {
    case "off":
      return { tone: "muted", text: "Live: off" };
    case "connecting":
      return { tone: "warn", text: m.attempt ? `Reopening the save folder (try ${m.attempt + 1})…` : "Opening the save folder…" };
    case "waiting":
      return { tone: "warn", text: "Save folder open — waiting for Noita (game running, mod enabled?)" };
    case "live":
      return { tone: "ok", text: "Live" };
    case "stale":
      return { tone: "warn", text: `No telemetry for ${secs(m.now - m.lastAt)}s — game paused or closed?` };
    case "retrying":
      return { tone: "error", text: `Save folder not readable (access lost, or the folder moved) — click the button to allow it again; retrying in ${secs(m.retryAt - m.now)}s` };
    default:
      return { tone: "error", text: `unknown link state ${m.state}` };
  }
}

/**
 * Follow the telemetry file of a save folder. Same `{ start, stop, model }` as live-link.createLiveLink; deps are injectable for tests.
 *   getFolder()  → the directory handle to follow (already resolved to save00), or null. Called on every (re)connect.
 *   onChange(model, prev) — after every state / telemetry / clock change
 * A poll that reads the SAME text as the last one is not telemetry: the mod only writes while a player exists, so an unchanged file means the
 * game is paused or closed, and the link must go stale (a stale file would otherwise look live forever). A half-written file (it is rewritten
 * ~10×/s) does not parse and is simply read again at the next poll.
 * @param {{ getFolder: () => Promise<any>, onChange?: (model: any, prev: any) => void, pollMs?: number, log?: (message: string) => void }} opts
 */
export function createFileLink({
  getFolder,
  onChange = () => {},
  pollMs = POLL_MS,
  setTimeoutFn = globalThis.setTimeout.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
  setIntervalFn = globalThis.setInterval.bind(globalThis),
  clearIntervalFn = globalThis.clearInterval.bind(globalThis),
  now = () => Date.now(),
  log = () => {},
}) {
  let model = initialModel(now());
  let folder = null, poller = null, retryTimer = null, clock = null;
  let busy = false; // a poll is in flight
  let run = 0; // bumped whenever the link leaves its folder: the answers of an older run are dropped
  let lastText = null;

  function dispatch(ev) {
    const prev = model;
    model = transition(prev, { at: now(), ...ev });
    if (model.state !== prev.state) log(`[save-folder] ${prev.state} → ${model.state}`);
    reconcile(prev);
    if (model !== prev) onChange(model, prev);
  }

  // make the effects match the state
  function reconcile(prev) {
    const s = model.state;
    if (s === "connecting" && prev.state !== "connecting") connect();
    if (!hasSocket(s)) release();
    if ((s === "waiting" || s === "live" || s === "stale") && !poller) poller = setIntervalFn(poll, pollMs);
    if (s === "retrying" && prev.state !== "retrying") {
      retryTimer = setTimeoutFn(() => { retryTimer = null; dispatch({ type: "retry" }); }, Math.max(0, model.retryAt - model.now));
    }
    if (s !== "retrying" && retryTimer) { clearTimeoutFn(retryTimer); retryTimer = null; }
    if (s !== "off" && !clock) clock = setIntervalFn(() => dispatch({ type: "tick" }), 1000);
    if (s === "off" && clock) { clearIntervalFn(clock); clock = null; }
  }

  function release() {
    run++;
    folder = null;
    if (poller) { clearIntervalFn(poller); poller = null; }
  }

  // telemetry text → an event, once per distinct, parseable text
  function accept(text) {
    if (text === lastText) return;
    const telemetry = parseTelemetry(text);
    if (!telemetry) return; // half-written: try again at the next poll
    lastText = text;
    dispatch({ type: "telemetry", telemetry });
  }

  async function connect() {
    const mine = ++run;
    try {
      const dir = await getFolder();
      if (!dir) throw new Error("no folder to follow");
      if (!(await hasReadPermission(dir))) throw new Error("read permission not granted (a click is needed)");
      const first = await readTelemetryText(dir); // throws when the folder is gone; a missing file is fine (Noita not started)
      if (mine !== run) return;
      folder = dir;
      lastText = null;
      dispatch({ type: "open" });
      if (first.kind === "text") accept(first.text); // the last known position shows at once
    } catch (e) {
      if (mine !== run) return;
      log(`[save-folder] cannot open the folder: ${e?.message ?? e}`);
      dispatch({ type: "close" });
    }
  }

  async function poll() {
    if (busy || !folder) return;
    busy = true;
    const mine = run;
    try {
      const got = await readTelemetryText(folder);
      if (mine === run && got.kind === "text") accept(got.text);
    } catch (e) {
      if (mine !== run) return;
      log(`[save-folder] lost the folder: ${e?.message ?? e}`);
      dispatch({ type: "close" });
    } finally {
      busy = false;
    }
  }

  return {
    start: () => dispatch({ type: "start" }),
    stop: () => dispatch({ type: "stop" }),
    get model() { return model; },
  };
}
