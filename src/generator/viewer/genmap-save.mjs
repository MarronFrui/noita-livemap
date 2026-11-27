// genmap-save — "my save" in the BROWSER build: the player's spell unlocks, from a save folder they pick.
// Pure logic (the page draws with it; tested in src/research/tests/generator-test/genmap-save.test.mjs). Framework-free ESM; viewer modules import only each other.
//
// What a save is, for the generator: the persistent flags the game keeps as ONE EMPTY FILE PER FLAG in <save>/persistent/flags/<name>
// (lib/actions-table.mjs loadPersistentFlags reads that directory on the server). A flag unlocks the spells that name it (spawn_requires_flag),
// so only the FILE NAMES matter: the page reads no file content, and nothing leaves the browser. The visitor picks a folder with
// <input type="file" webkitdirectory> (every browser) and the paths of its files (File.webkitRelativePath: "save00/persistent/flags/<name>")
// come here. Any level works: the save folder itself (save00), its persistent folder, its flags folder, or the Noita folder above the saves.

export const SAVE_STORAGE_KEY = "noita-livemap:save-flags"; // localStorage: the last loaded save, kept for the next visit
export const MAX_FLAGS = 20000; // a real save holds ~500; anything near this is not a flags folder

const clean = (p) => String(p).split(/[\\/]+/).filter((s) => s && s !== ".");

// -> { flags: string[] (sorted, unique), folder: string | null, others: number }
// A flag file = a file DIRECTLY inside a folder named `flags` that is itself inside `persistent` (save00/persistent/flags/<name>), or the
// picked folder is `persistent` / `flags` itself (paths "persistent/flags/<name>" / "flags/<name>"). A pick that holds several saves
// (the Noita folder: save00, save01, …) reads save00 — the game's own live save — else the save with the most flags; `others` = how many
// other saves were left out.
export function flagsFromPaths(paths) {
  const saves = new Map(); // save folder path -> Set of flag names
  for (const p of paths) {
    const seg = clean(p);
    const i = seg.length - 2; // the file's folder is seg[i], its name seg[i + 1]
    if (i < 0 || seg[i] !== "flags") continue;
    if (i >= 1 && seg[i - 1] !== "persistent") continue; // a `flags` folder somewhere else in a save is not the unlock flags
    const folder = (i >= 2 ? seg.slice(0, i - 1) : []).join("/"); // the save folder: what precedes persistent/flags (nothing when the pick IS persistent / flags)
    if (!saves.has(folder)) saves.set(folder, new Set());
    saves.get(folder).add(seg[i + 1]);
  }
  if (!saves.size) return { flags: [], folder: null, others: 0 };
  const base = (f) => f.split("/").pop();
  const ranked = [...saves].sort((a, b) => (base(b[0]) === "save00") - (base(a[0]) === "save00") || b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1));
  const [folder, set] = ranked[0];
  const flags = [...set].sort();
  if (flags.length > MAX_FLAGS) return { flags: [], folder: null, others: 0 };
  return { flags, folder: base(folder) || null, others: ranked.length - 1 };
}

// a short identity of a flag set (FNV-1a 32 over the sorted names): the key under which the client keeps a report built with it
export function saveId(flags) {
  let h = 0x811c9dc5;
  for (const c of [...flags].sort().join("\n")) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// the stored form of a loaded save, and back (null for anything that is not one: a corrupted or foreign value is no save)
export const serializeSave = ({ flags, folder }, now = Date.now()) => JSON.stringify({ v: 1, flags, folder: folder ?? null, at: now });
export function parseStoredSave(text) {
  try {
    const o = JSON.parse(text ?? "null");
    if (!o || o.v !== 1 || !Array.isArray(o.flags) || !o.flags.length || o.flags.length > MAX_FLAGS || !o.flags.every((f) => typeof f === "string" && f)) return null;
    return { flags: [...new Set(o.flags)].sort(), folder: typeof o.folder === "string" ? o.folder : null };
  } catch { return null; }
}

// the line under the unlocks selector, from the loaded save (null = none)
export function describeSave(save, { picked = false } = {}) {
  if (!save) return "Pick your save folder (Noita's save00) to see the spells your unlocks allow. Only the file names are read, here in your browser.";
  return `${picked ? "Loaded" : "Remembered"}: ${save.flags.length} unlock flags${save.folder ? ` from ${save.folder}` : ""}. Only the file names were read; nothing was uploaded.`;
}

// what the page says when a pick holds no unlock flags
export const NO_FLAGS_TEXT = "no unlock flags in that folder — pick your save00 folder (…/Nolla_Games_Noita/save00)";
// where the save lives on Windows (the file dialog's address bar takes %USERPROFILE%); Proton keeps it under the game's compatdata prefix
export const SAVE_PATH_WINDOWS = "%USERPROFILE%\\AppData\\LocalLow\\Nolla_Games_Noita\\save00";
